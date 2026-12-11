import type { ReportChart } from './report-data'
import { REPORT_CHART_COLORS } from './report-data'

/**
 * 报告分析图：直接从网站「项目概览」页（OverviewView.vue）的 sc-* 小图迁移版式——
 * 面板头（方块 + 标题 + 分隔线）、居中图例、左侧刻度 + 网格线、柱状/折线/环形、图例列表。
 * 只把深蓝底换成白底、文字改深色，配色沿用网页原色。
 *
 * 版式统一：画布 1200×620，正文区固定为 y=56（头部分隔线）到 y=604（底部内边距），
 * 每张图按内容在该区域内居中铺满，避免出现大块空白的"缩在角落"效果。
 */
const W = 1200
const H = 620
const BODY_TOP = 56
const BODY_BOTTOM = 604

const COLOR_TEXT = '#1F3A57'
const COLOR_MUTED = '#5A7189'
const COLOR_RULE = '#D9E6F2'
const COLOR_GRID = '#EDF3F9'
const COLOR_PANEL = '#C8D9EA'
const COLOR_ZERO = '#B8CCE0'
const FONT = "Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif"

function xml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function fmt(value: number, decimals = 1): string {
  const n = Math.round(num(value) * 10 ** decimals) / 10 ** decimals
  const zero = Math.abs(n) < 10 ** -(decimals + 1) ? 0 : n
  return zero.toFixed(decimals)
}

interface TextOpts {
  size?: number
  fill?: string
  bold?: boolean
  anchor?: 'start' | 'middle' | 'end'
}

function text(x: number, y: number, value: string, opts: TextOpts = {}): string {
  const { size = 16, fill = COLOR_TEXT, bold = false, anchor = 'start' } = opts
  return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-family="${FONT}" font-size="${size}"`
    + ` fill="${fill}"${bold ? ' font-weight="700"' : ''}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}`
    + `>${xml(value)}</text>`
}

/** 估算文本宽度（px），用于折行与标签避让。 */
function textWidth(value: string, size: number): number {
  let width = 0
  for (const ch of String(value ?? '')) {
    if (/[\u4e00-\u9fff\uff00-\uffef]/.test(ch)) width += size
    else if (/[A-Z0-9]/.test(ch)) width += size * 0.62
    else width += size * 0.5
  }
  return width
}

/** 按像素宽度折行，最多 maxLines 行。 */
function wrap(value: string, maxWidth: number, size: number, maxLines = 2): string[] {
  const chars = [...String(value ?? '')]
  const lines: string[] = []
  let current = ''
  for (const ch of chars) {
    if (textWidth(current + ch, size) > maxWidth && current) {
      lines.push(current)
      current = ch
      if (lines.length >= maxLines) break
    } else {
      current += ch
    }
  }
  if (lines.length < maxLines && current) lines.push(current)
  if (!lines.length) lines.push('')
  if (lines.length === maxLines && chars.join('').length > lines.join('').length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…'
  }
  return lines
}

/** 刻度步长（1/2/2.5/5×10^n），返回 [top, …, step]，长度 = divisions+1。 */
function ticksOf(max: number, divisions = 4): number[] {
  const safe = Math.max(num(max), 0)
  if (!(safe > 0)) return Array.from({ length: divisions + 1 }, () => 0)
  const rough = safe / divisions
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map(k => k * magnitude).find(k => k >= rough) ?? 10 * magnitude
  return Array.from({ length: divisions + 1 }, (_, index) => (divisions - index) * step)
}

function tickLabel(value: number): string {
  if (Math.abs(value) < 0.05) return '0'
  if (Math.abs(value) >= 1000) return fmt(value, 0)
  if (Math.abs(value) >= 100) return fmt(value, 0)
  return fmt(value, 1)
}

function svgDoc(title: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${xml(title)}">`
    + `<rect x="0" y="0" width="${W}" height="${H}" fill="#FFFFFF"/>`
    + `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="8" fill="none" stroke="${COLOR_PANEL}" stroke-width="1"/>`
    + body
    + '</svg>'
}

/** 面板头：小方块 + 标题 + 下边框（网站 .sc-head / .sc-dot）。 */
function head(title: string): string {
  return `<rect x="24" y="20" width="14" height="14" rx="3" fill="#4E89E7"/>`
    + text(48, 34, title, { size: 22, bold: true })
    + `<line x1="0" y1="56" x2="${W}" y2="56" stroke="${COLOR_RULE}" stroke-width="1"/>`
}

/** 居中图例行：色块 + 文本（网站 .sc-legend）。 */
function legend(y: number, items: Array<{ color: string; label: string }>): string {
  const gap = 34
  const total = items.reduce((sum, item) => sum + 18 + 8 + textWidth(item.label, 18), 0) + gap * Math.max(items.length - 1, 0)
  let x = (W - total) / 2
  const parts: string[] = []
  for (const item of items) {
    parts.push(`<rect x="${x.toFixed(1)}" y="${(y - 13).toFixed(1)}" width="14" height="14" rx="3" fill="${item.color}"/>`)
    parts.push(text(x + 22, y, item.label, { size: 18, fill: COLOR_MUTED }))
    x += 22 + textWidth(item.label, 18) + gap
  }
  return parts.join('')
}

/** 左侧刻度 + 网格线；返回刻度值。 */
function axis(plotLeft: number, plotRight: number, top: number, bottom: number, max: number): { parts: string; ticks: number[] } {
  const ticks = ticksOf(max)
  const height = bottom - top
  const parts: string[] = []
  ticks.forEach((tick, index) => {
    const y = top + (height / (ticks.length - 1)) * index
    parts.push(`<line x1="${plotLeft}" y1="${y.toFixed(1)}" x2="${plotRight}" y2="${y.toFixed(1)}" stroke="${COLOR_GRID}" stroke-width="1"/>`)
    parts.push(text(plotLeft - 12, y + 5, tickLabel(tick), { size: 15, fill: COLOR_MUTED, anchor: 'end' }))
  })
  return { parts: parts.join(''), ticks }
}

interface BarsOptions {
  labels: string[]
  values: number[]
  colors: string | string[]
  top: number
  bottom: number
  valueInside?: boolean
  decimals?: number
  nameLines?: (label: string) => string[]
  nameTop?: number
  /** 柱宽上限，默认 64。 */
  maxBarWidth?: number
}

function bars(options: BarsOptions): { parts: string; centers: number[]; slot: number } {
  const { labels, values } = options
  const left = 96
  const right = W - 32
  const count = Math.max(1, labels.length)
  const slot = (right - left) / count
  const barWidth = Math.min(options.maxBarWidth ?? 64, slot * 0.42)
  const height = options.bottom - options.top
  const max = Math.max(0, ...values.map(value => Math.abs(num(value)))) || 1
  const decimals = options.decimals ?? 1
  const parts: string[] = []
  const centers: number[] = []
  const nameTop = options.nameTop ?? options.bottom + 28
  labels.forEach((label, index) => {
    const centerX = left + slot * (index + 0.5)
    centers.push(centerX)
    const value = num(values[index])
    const barHeight = Math.max((Math.abs(value) / max) * height, 2)
    const color = Array.isArray(options.colors) ? (options.colors[index] ?? COLOR_TEXT) : options.colors
    parts.push(`<rect x="${(centerX - barWidth / 2).toFixed(1)}" y="${(options.bottom - barHeight).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="1" fill="${color}"/>`)
    const valueText = fmt(value, decimals)
    if (options.valueInside) {
      parts.push(text(centerX, Math.min(options.bottom - 8, options.bottom - barHeight + 20), valueText, { size: 15, fill: '#FFFFFF', bold: true, anchor: 'middle' }))
    } else {
      parts.push(text(centerX, options.bottom - barHeight - 10, valueText, { size: 16, bold: true, anchor: 'middle' }))
    }
    const lines = options.nameLines ? options.nameLines(label) : wrap(label, slot - 8, 15, 2)
    lines.forEach((line, lineIndex) => {
      parts.push(text(centerX, nameTop + lineIndex * 20, line, { size: 15, fill: COLOR_MUTED, anchor: 'middle' }))
    })
  })
  return { parts: parts.join(''), centers, slot }
}

/** 价格折线（多系列共用比例尺），数值用白色小胶囊避让柱子。 */
function priceLines(
  centers: number[],
  series: Array<{ color: string; points: number[]; decimals?: number }>,
  top: number,
  bottom: number,
): string {
  if (!centers.length || !series.length) return ''
  const all = series.flatMap(item => item.points.map(value => Math.abs(num(value))))
  const max = Math.max(...all, 0.0001)
  const height = bottom - top
  const yOf = (value: number) => bottom - (Math.abs(num(value)) / max) * height
  const parts: string[] = []
  series.forEach((item, seriesIndex) => {
    const coords = item.points.map((value, index) => ({ x: centers[index] ?? centers[centers.length - 1], y: yOf(value) }))
    if (coords.length > 1) {
      parts.push(`<polyline points="${coords.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')}" fill="none" stroke="${item.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`)
    }
    coords.forEach((point, index) => {
      parts.push(`<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="4.5" fill="#FFFFFF" stroke="${item.color}" stroke-width="2.5"/>`)
      const value = num(item.points[index])
      if (!(value > 0)) return
      const valueText = fmt(value, item.decimals ?? 0)
      const width = textWidth(valueText, 15) + 12
      /* 多系列时第一条标在点上方、第二条标在点下方；单系列靠近顶部时翻到下方。 */
      const below = series.length > 1 ? seriesIndex > 0 : point.y - top < 46
      const labelY = below ? point.y + 28 : point.y - 12
      parts.push(`<rect x="${(point.x - width / 2).toFixed(1)}" y="${(labelY - 14).toFixed(1)}" width="${width.toFixed(1)}" height="19" rx="4" fill="#FFFFFF" fill-opacity="0.92"/>`)
      parts.push(text(point.x, labelY, valueText, { size: 15, fill: item.color, anchor: 'middle' }))
    })
  })
  return parts.join('')
}

/** 环形扇区（等价于网站 conic-gradient）。 */
function annularSector(cx: number, cy: number, outer: number, inner: number, from: number, to: number, fill: string): string {
  const rad = (deg: number) => (deg * Math.PI) / 180
  const point = (radius: number, deg: number) => `${(cx + radius * Math.cos(rad(deg))).toFixed(2)},${(cy + radius * Math.sin(rad(deg))).toFixed(2)}`
  const large = to - from > 180 ? 1 : 0
  return `<path d="M ${point(outer, from)} A ${outer} ${outer} 0 ${large} 1 ${point(outer, to)} L ${point(inner, to)} A ${inner} ${inner} 0 ${large} 0 ${point(inner, from)} Z" fill="${fill}"/>`
}

interface DonutListRow {
  label: string
  value: number
  color: string
}

/** 环形 + 右侧图例列表（网站 .sc-donut-row / .sc-legend-list）；整体在正文区垂直居中。 */
function donutBlock(options: {
  centerX: number
  centerY: number
  outer: number
  inner: number
  centerValue: string
  centerUnit: string
  rows: DonutListRow[]
  listLeft: number
  listRight: number
  rowGap: number
  decimals?: number
  unitSuffix?: string
}): string {
  const total = options.rows.reduce((sum, row) => sum + Math.abs(num(row.value)), 0)
  const parts: string[] = []
  let angle = -92
  if (total > 0) {
    options.rows.forEach(row => {
      const sweep = (Math.abs(num(row.value)) / total) * 360
      if (sweep <= 0) return
      parts.push(annularSector(options.centerX, options.centerY, options.outer, options.inner, angle, angle + Math.min(sweep, 359.9), row.color))
      angle += sweep
    })
  } else {
    parts.push(annularSector(options.centerX, options.centerY, options.outer, options.inner, 0, 359.9, '#E9F0F7'))
  }
  parts.push(text(options.centerX, options.centerY + 4, options.centerValue, { size: 34, bold: true, anchor: 'middle' }))
  parts.push(text(options.centerX, options.centerY + 34, options.centerUnit, { size: 16, fill: COLOR_MUTED, anchor: 'middle' }))

  const rowGap = options.rowGap
  const rowsHeight = (options.rows.length - 1) * rowGap
  const listTop = options.centerY - rowsHeight / 2 + 6
  options.rows.forEach((row, index) => {
    const y = listTop + index * rowGap
    parts.push(`<rect x="${options.listLeft}" y="${(y - 13).toFixed(1)}" width="12" height="12" rx="2" fill="${row.color}"/>`)
    const nameWidth = Math.max(120, options.listRight - options.listLeft - 200)
    parts.push(text(options.listLeft + 22, y, wrap(row.label, nameWidth, 18, 1)[0], { size: 18 }))
    const valueText = fmt(row.value, options.decimals ?? 1)
    parts.push(text(options.listRight, y, options.unitSuffix ? `${valueText} ${options.unitSuffix}` : valueText, { size: 18, bold: true, anchor: 'end' }))
  })
  return parts.join('')
}

/* ---------------- 1. 项目碳排放总览 ---------------- */

function overviewChart(chart: ReportChart): string {
  const values = chart.values.map(value => num(value))
  const total = values.reduce((sum, value) => sum + value, 0)
  const colors = [
    REPORT_CHART_COLORS.stageBars[0],
    REPORT_CHART_COLORS.stageBars[1],
    REPORT_CHART_COLORS.stageBars[2],
    REPORT_CHART_COLORS.stageBars[3],
  ]
  const labels = ['建材生产', '运输', '施工', '回收']
  const plotTop = 160
  const plotBottom = BODY_BOTTOM - 68
  const height = plotBottom - plotTop
  const maxUp = Math.max(0, ...values)
  const maxDown = Math.max(0, ...values.map(value => Math.max(0, -value)))
  const zeroY = plotTop + (maxUp / (maxUp + maxDown || 1)) * height
  const left = 96
  const right = W - 32
  const count = Math.max(1, values.length)
  const slot = (right - left) / count
  const barWidth = Math.min(76, slot * 0.34)
  const parts: string[] = [
    head(chart.title),
    text(W / 2, 108, `碳排放量 ${fmt(total, 1)} tCO₂e`, { size: 24, bold: true, anchor: 'middle' }),
  ]
  for (let index = 0; index < 4; index += 1) {
    const y = plotTop + (height / 4) * index
    parts.push(`<line x1="${left}" y1="${y.toFixed(1)}" x2="${right}" y2="${y.toFixed(1)}" stroke="${COLOR_GRID}" stroke-width="1"/>`)
  }
  parts.push(`<line x1="${left}" y1="${zeroY.toFixed(1)}" x2="${right}" y2="${zeroY.toFixed(1)}" stroke="${COLOR_ZERO}" stroke-width="1.2"/>`)
  const upSpan = zeroY - plotTop
  const downSpan = plotBottom - zeroY
  for (let index = 0; index <= 2; index += 1) {
    const y = plotTop + (upSpan / 2) * index
    parts.push(text(left - 12, y + 5, tickLabel((maxUp / 2) * (2 - index)), { size: 15, fill: COLOR_MUTED, anchor: 'end' }))
  }
  for (let index = 1; index <= 2; index += 1) {
    const y = zeroY + (downSpan / 2) * index
    parts.push(text(left - 12, y + 5, tickLabel(-(maxDown / 2) * index), { size: 15, fill: COLOR_MUTED, anchor: 'end' }))
  }
  values.forEach((value, index) => {
    const centerX = left + slot * (index + 0.5)
    const sideSpan = value >= 0 ? upSpan : downSpan
    const sideMax = value >= 0 ? (maxUp || 1) : (maxDown || 1)
    const barHeight = Math.max((Math.abs(value) / sideMax) * sideSpan, 2)
    const barY = value >= 0 ? zeroY - barHeight : zeroY
    parts.push(`<rect x="${(centerX - barWidth / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" fill="${colors[index] ?? COLOR_TEXT}"/>`)
    if (value >= 0) {
      parts.push(text(centerX, barY - 12, fmt(value, 1), { size: 17, bold: true, anchor: 'middle' }))
    } else {
      parts.push(text(centerX, barY + barHeight - 14, fmt(value, 1), { size: 17, bold: true, fill: '#FFFFFF', anchor: 'middle' }))
    }
    parts.push(text(centerX, plotBottom + 34, labels[index] ?? '', { size: 17, fill: COLOR_MUTED, anchor: 'middle' }))
  })
  return svgDoc(chart.title, parts.join(''))
}

/* ---------------- 2. 建材生产碳排放 ---------------- */

function buildChart(chart: ReportChart): string {
  const series = chart.series ?? []
  const market = series[0]?.values.map(value => num(value)) ?? []
  const deal = series[1]?.values.map(value => num(value)) ?? []
  const plot = bars({
    labels: chart.labels,
    values: chart.values,
    colors: '#449CC5',
    top: 118,
    bottom: 330,
    decimals: 1,
    nameTop: 356,
    maxBarWidth: 70,
  })
  const parts: string[] = [
    head(chart.title),
    legend(88, [{ color: '#4E89E7', label: '碳排放量（tCO₂e）' }]),
    axis(96, W - 32, 118, 330, Math.max(0, ...chart.values.map(value => num(value)))).parts,
    plot.parts,
    `<line x1="24" y1="392" x2="${W - 24}" y2="392" stroke="${COLOR_RULE}" stroke-width="1"/>`,
    legend(422, [
      { color: '#4E89E7', label: '市场价（元）' },
      { color: '#4ad6b0', label: '成交价（元）' },
    ]),
  ]
  if (series.length) {
    parts.push(priceLines(plot.centers, [
      { color: '#67b7e8', points: market, decimals: 0 },
      { color: '#4ad6b0', points: deal, decimals: 0 },
    ], 448, 566))
  }
  chart.labels.forEach((label, index) => {
    parts.push(text(plot.centers[index], 592, wrap(label, plot.slot - 8, 14, 1)[0], { size: 14, fill: COLOR_MUTED, anchor: 'middle' }))
  })
  return svgDoc(chart.title, parts.join(''))
}

/* ---------------- 3. 运输碳排放 ---------------- */

function transportChart(chart: ReportChart): string {
  const series = chart.series ?? []
  const prices = series[0]?.values.map(value => num(value)) ?? []
  const hasLine = prices.some(value => value > 0)
  const plot = bars({
    labels: chart.labels,
    values: chart.values,
    colors: '#4E89E7',
    top: 150,
    bottom: BODY_BOTTOM - 104,
    decimals: 2,
    valueInside: true,
    nameTop: BODY_BOTTOM - 70,
    maxBarWidth: 84,
    nameLines: label => {
      const [vehicle, material] = String(label).split(' · ')
      return [wrap(vehicle ?? label, 220, 15, 1)[0], wrap(material ?? '', 220, 14, 1)[0]].filter(Boolean)
    },
  })
  const parts: string[] = [
    head(chart.title),
    legend(88, [
      { color: '#69C4C7', label: '碳排放量（tCO₂e）' },
      ...(hasLine ? [{ color: '#4ad6b0', label: '运输总价（元）' }] : []),
    ]),
    axis(96, W - 32, 150, BODY_BOTTOM - 104, Math.max(0, ...chart.values.map(value => num(value)))).parts,
    plot.parts,
  ]
  if (hasLine) {
    parts.push(priceLines(plot.centers, [{ color: '#4ad6b0', points: prices, decimals: 0 }], 168, BODY_BOTTOM - 118))
  }
  return svgDoc(chart.title, parts.join(''))
}

/* ---------------- 4. 施工碳排放 ---------------- */

function constructionChart(chart: ReportChart): string {
  const donut = chart.doughnut
  const rows = (donut?.labels ?? []).map((label, index) => ({
    label,
    value: num(donut?.values[index]),
    color: REPORT_CHART_COLORS.slices[index % REPORT_CHART_COLORS.slices.length],
  }))
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  const plot = bars({
    labels: chart.labels,
    values: chart.values,
    colors: '#DF795D',
    top: 140,
    bottom: 300,
    decimals: 1,
    nameTop: 326,
    maxBarWidth: 70,
  })
  const parts: string[] = [
    head(chart.title),
    legend(88, [{ color: '#69C4C7', label: '碳排放量（tCO₂e）' }]),
    axis(96, W - 32, 140, 300, Math.max(0, ...chart.values.map(value => num(value)))).parts,
    plot.parts,
    `<line x1="24" y1="352" x2="${W - 24}" y2="352" stroke="${COLOR_RULE}" stroke-width="1"/>`,
    legend(382, [{ color: '#f5a623', label: `${donut?.title ?? '台班总价'}（${donut?.unit ?? '万元'}）` }]),
  ]
  if (rows.length) {
    parts.push(donutBlock({
      centerX: 300,
      centerY: 500,
      outer: 110,
      inner: 64,
      centerValue: fmt(total, 1),
      centerUnit: donut?.unit ?? '万元',
      rows: rows.slice(0, 6),
      listLeft: 600,
      listRight: W - 40,
      rowGap: 34,
      decimals: 1,
    }))
  }
  return svgDoc(chart.title, parts.join(''))
}

/* ---------------- 5. 回收减碳 ---------------- */

function recyclingChart(chart: ReportChart): string {
  const rows = chart.labels.map((label, index) => ({
    label,
    value: num(chart.values[index]),
    color: REPORT_CHART_COLORS.slices[index % REPORT_CHART_COLORS.slices.length],
  }))
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  const parts: string[] = [
    head(chart.title),
    donutBlock({
      centerX: 340,
      centerY: (BODY_TOP + BODY_BOTTOM) / 2,
      outer: 148,
      inner: 88,
      centerValue: fmt(total, 2),
      centerUnit: 'tCO₂e',
      rows: rows.slice(0, 5),
      listLeft: 620,
      listRight: W - 60,
      rowGap: 56,
      decimals: 2,
      unitSuffix: 'tCO₂e',
    }),
  ]
  return svgDoc(chart.title, parts.join(''))
}

/* ---------------- 6. 阶段成本对比 ---------------- */

function costChart(chart: ReportChart): string {
  const values = chart.values.map(value => num(value))
  const labels = ['建材生产阶段', '建材运输阶段', '建造阶段', '回收阶段']
  const plotTop = 150
  const plotBottom = BODY_BOTTOM - 70
  const height = plotBottom - plotTop
  const maxUp = Math.max(0, ...values)
  const maxDown = Math.max(0, ...values.map(value => Math.max(0, -value)))
  const zeroY = plotTop + (maxUp / (maxUp + maxDown || 1)) * height
  const left = 96
  const right = W - 32
  const count = Math.max(1, values.length)
  const slot = (right - left) / count
  const barWidth = Math.min(76, slot * 0.34)
  const parts: string[] = [
    head(chart.title),
    text(W - 30, 34, `单位：${chart.unit}`, { size: 16, fill: COLOR_MUTED, anchor: 'end' }),
  ]
  for (let index = 0; index < 4; index += 1) {
    const y = plotTop + (height / 4) * index
    parts.push(`<line x1="${left}" y1="${y.toFixed(1)}" x2="${right}" y2="${y.toFixed(1)}" stroke="${COLOR_GRID}" stroke-width="1"/>`)
  }
  parts.push(`<line x1="${left}" y1="${zeroY.toFixed(1)}" x2="${right}" y2="${zeroY.toFixed(1)}" stroke="${COLOR_ZERO}" stroke-width="1.2"/>`)
  const upSpan = zeroY - plotTop
  const downSpan = plotBottom - zeroY
  for (let index = 0; index <= 2; index += 1) {
    const y = plotTop + (upSpan / 2) * index
    parts.push(text(left - 12, y + 5, tickLabel((maxUp / 2) * (2 - index)), { size: 15, fill: COLOR_MUTED, anchor: 'end' }))
  }
  for (let index = 1; index <= 2; index += 1) {
    const y = zeroY + (downSpan / 2) * index
    parts.push(text(left - 12, y + 5, tickLabel(-(maxDown / 2) * index), { size: 15, fill: COLOR_MUTED, anchor: 'end' }))
  }
  values.forEach((value, index) => {
    const centerX = left + slot * (index + 0.5)
    const sideSpan = value >= 0 ? upSpan : downSpan
    const sideMax = value >= 0 ? (maxUp || 1) : (maxDown || 1)
    const barHeight = Math.max((Math.abs(value) / sideMax) * sideSpan, 2)
    const barY = value >= 0 ? zeroY - barHeight : zeroY
    parts.push(`<rect x="${(centerX - barWidth / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" fill="${value >= 0 ? '#4E89E7' : '#63B36C'}"/>`)
    if (value >= 0) {
      parts.push(text(centerX, barY - 12, fmt(value, 2), { size: 17, bold: true, anchor: 'middle' }))
    } else {
      parts.push(text(centerX, barY + barHeight - 14, fmt(value, 2), { size: 17, bold: true, fill: '#FFFFFF', anchor: 'middle' }))
    }
    wrap(labels[index] ?? '', slot - 10, 16, 2).forEach((line, lineIndex) => {
      parts.push(text(centerX, plotBottom + 36 + lineIndex * 20, line, { size: 16, fill: COLOR_MUTED, anchor: 'middle' }))
    })
  })
  return svgDoc(chart.title, parts.join(''))
}

/** 网站小图 → SVG 分派：按图表 key 选择对应面板版式；未知 key 交给旧版生成器。 */
export function webChartSvg(chart: ReportChart, options: { hideTitle?: boolean } = {}): string | null {
  void options
  switch (chart.key) {
    case 'emission-overview':
      return overviewChart(chart)
    case 'emission-build':
      return buildChart(chart)
    case 'emission-transport':
      return transportChart(chart)
    case 'emission-construction':
      return constructionChart(chart)
    case 'recycling-composition':
      return recyclingChart(chart)
    case 'cost-stages':
      return costChart(chart)
    default:
      return null
  }
}