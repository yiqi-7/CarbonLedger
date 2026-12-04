#!/usr/bin/env node
/**
 * 前端冒烟测试（无第三方依赖）：
 * 用本机 Chrome 的 CDP 打开 design-preview，登录后逐页检查
 *   1) 没有未捕获的 JS 异常
 *   2) 桌面与手机两种宽度下没有横向溢出
 *   3) 已下线功能确实不存在（提交核算 / 版本管理 / 版本指标）
 *   4) 关键页面结构与按钮仍在
 *
 * 前置：后端与前端已在运行。默认 http://127.0.0.1:4180 与 admin/admin。
 * 可用环境变量覆盖：UI_BASE_URL、UI_USERNAME、UI_PASSWORD、UI_CHROME_PATH、UI_TIMEOUT_MS。
 */
import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = process.env.UI_BASE_URL || 'http://127.0.0.1:4180'
const USERNAME = process.env.UI_USERNAME || 'admin'
const PASSWORD = process.env.UI_PASSWORD || 'admin'
const TIMEOUT = Number(process.env.UI_TIMEOUT_MS || 30000)
const CHROME_CANDIDATES = [
  process.env.UI_CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean)

const PAGES = ['项目概览', '项目信息', '建材碳排放', '运输碳排放', '施工碳排放', '回收减碳', '排放分析', '成本分析', '导出报告']
const failures = []

function fail(message) {
  failures.push(message)
}

function chromePath() {
  const found = CHROME_CANDIDATES.find(candidate => existsSync(candidate))
  if (!found) throw new Error(`找不到 Chrome，可通过 UI_CHROME_PATH 指定：${CHROME_CANDIDATES.join(', ')}`)
  return found
}

async function launch() {
  const port = 9300 + Math.floor(Math.random() * 300)
  const profile = join(tmpdir(), `carbonledger-smoke-${Date.now().toString(36)}`)
  const child = spawn(chromePath(), [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-proxy-server',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: 'ignore' })

  for (let i = 0; i < 60; i += 1) {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json())
      const page = pages.find(item => item.type === 'page')
      if (page) return { child, profile, wsUrl: page.webSocketDebuggerUrl }
    } catch {
      // Chrome 还没起来，继续等
    }
    await sleep(250)
  }
  child.kill()
  throw new Error('Chrome 调试端口没有就绪')
}

function connect(wsUrl) {
  const socket = new WebSocket(wsUrl)
  const pending = new Map()
  const exceptions = []
  let nextId = 0

  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id) {
      const resolver = pending.get(message.id)
      pending.delete(message.id)
      resolver?.(message.result ?? message)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') {
      exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text)
    }
  })

  const send = (method, params = {}) => new Promise(resolve => {
    const id = ++nextId
    pending.set(id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })

  return { socket, send, exceptions }
}

async function main() {
  const { child, profile, wsUrl } = await launch()
  try {
    const { socket, send, exceptions } = connect(wsUrl)
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }))
    const evaluate = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value
    const waitFor = async (expression, label) => {
      const deadline = Date.now() + TIMEOUT
      while (Date.now() < deadline) {
        if (await evaluate(expression)) return
        await sleep(250)
      }
      throw new Error(`等待超时：${label}`)
    }
    const clickText = text => evaluate(`(() => {
      const target = ${JSON.stringify(text.replace(/\s/g, ''))}
      const button = [...document.querySelectorAll('button')].find(item => item.textContent.replace(/\\s+/g, '').includes(target))
      if (!button) return false
      button.click()
      return true
    })()`)
    const setViewport = (width, height, mobile) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })

    await send('Page.enable')
    await send('Runtime.enable')

    // ---------- 登录 ----------
    await setViewport(1440, 900, false)
    await send('Page.navigate', { url: BASE })
    await waitFor(`!!document.querySelector('input[type=password]')`, '登录表单')
    await evaluate(`(() => {
      const inputs = [...document.querySelectorAll('input')]
      const user = inputs.find(item => item.type !== 'password')
      const pass = document.querySelector('input[type=password]')
      user.value = ${JSON.stringify(USERNAME)}
      pass.value = ${JSON.stringify(PASSWORD)}
      user.dispatchEvent(new Event('input', { bubbles: true }))
      pass.dispatchEvent(new Event('input', { bubbles: true }))
      pass.closest('form').querySelector('button[type=submit]').click()
    })()`)
    await waitFor(`!!document.querySelector('.pcard-stats')`, '项目目录')

    // ---------- 项目目录 ----------
    const directory = await evaluate(`(() => {
      const stats = [...document.querySelectorAll('.pcard-stats small')].map(node => node.textContent.trim())
      const text = document.body.innerText
      return JSON.stringify({
        cards: document.querySelectorAll('article').length,
        stats,
        hasVersionMetric: stats.some(item => item.includes('版本')),
        hasVersionPage: text.includes('版本与报告'),
      })
    })()`)
    const catalog = JSON.parse(directory)
    if (catalog.stats.some(item => item.includes('版本'))) fail('项目卡仍然显示「版本」指标')
    if (catalog.hasVersionPage) fail('项目目录仍出现「版本与报告」入口')

    // ---------- 工作区九个页面 ----------
    // 取第一张有「进入工作区」的项目卡，避免把演示数据写死在脚本里
    const opened = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('article')]
      for (const card of cards) {
        const button = [...card.querySelectorAll('button')].find(item => item.textContent.includes('进入工作区'))
        if (button) { button.click(); return true }
      }
      return false
    })()`)
    if (!opened) fail('无法进入项目工作区')
    await waitFor(`document.body.innerText.includes('项目导航')`, '工作区侧栏')

    for (const page of PAGES) {
      const clicked = await clickText(page)
      if (!clicked) {
        fail(`侧栏找不到入口：${page}`)
        continue
      }
      await sleep(700)
      const desktop = await evaluate(`JSON.stringify({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        hasSubmit: document.body.innerText.includes('提交核算'),
        hasVersionManage: document.body.innerText.includes('版本管理'),
      })`)
      const state = JSON.parse(desktop)
      if (state.overflow > 0) fail(`${page}：桌面宽度出现横向溢出 ${state.overflow}px`)
      if (state.hasSubmit) fail(`${page}：仍存在「提交核算」`)
      if (state.hasVersionManage) fail(`${page}：仍存在「版本管理」`)

      await setViewport(390, 844, true)
      await sleep(450)
      const mobileOverflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
      if (mobileOverflow > 0) fail(`${page}：390px 宽度出现横向溢出 ${mobileOverflow}px`)
      await setViewport(1440, 900, false)
      await sleep(250)
    }

    // ---------- 导出报告按钮 ----------
    await clickText('导出报告')
    await sleep(900)
    const report = JSON.parse(await evaluate(`JSON.stringify([...document.querySelectorAll('.title-actions button')].map(item => item.textContent.trim()))`))
    for (const label of ['Excel 明细', 'PDF 报告', '导出报告']) {
      if (!report.some(item => item.includes(label))) fail(`导出报告页缺少按钮：${label}`)
    }
    if (report.some(item => item.includes('版本管理'))) fail('导出报告页仍有「版本管理」按钮')

    // ---------- 阶段页导出/导入入口 ----------
    await clickText('建材碳排放')
    await sleep(700)
    const stageButtons = JSON.parse(await evaluate(`JSON.stringify([...document.querySelectorAll('button')].map(item => item.textContent.replace(/\\s+/g, '')).filter(Boolean))`))
    for (const label of ['导出清单', '导入清单']) {
      if (!stageButtons.some(item => item.includes(label))) fail(`建材碳排放页缺少按钮：${label}`)
    }

    // ---------- JS 异常 ----------
    for (const exception of exceptions) fail(`未捕获的 JS 异常：${exception.split('\n')[0]}`)

    socket.close()
  } finally {
    child.kill()
    await sleep(300)
    try {
      rmSync(profile, { recursive: true, force: true })
    } catch {
      // 临时目录清理失败不影响结论
    }
  }

  if (failures.length) {
    console.error(`✗ 前端冒烟失败（${failures.length} 项）`)
    for (const item of failures) console.error(`  - ${item}`)
    process.exit(1)
  }
  console.log(`✓ 前端冒烟通过：${PAGES.length} 个页面、桌面与 390px 两种宽度、${BASE}`)
}

main().catch(error => {
  console.error(`✗ 前端冒烟无法执行：${error.message}`)
  process.exit(1)
})