import type { ReportChart } from './report-data'
import { REPORT_CHART_COLORS } from './report-data'

/**
 * 报告分析图：直接从网站「项目概览」页（OverviewView.vue）的 sc-* 小图迁移版式——
 * 面板头（方块 + 标题 + 分隔线）、居中图例、左侧 5 档刻度 + 网格线、柱状/折线/环形、
 * 图例列表，全部按网页原结构复刻，只把深蓝底换成白底、文字改深色；配色沿用网页原色。
 * 画布统一 1200×620，Word/PDF 以同一尺寸嵌入。
 */
const W = 1200
const H = 620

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

/** 5 档刻度：返回 [top, 3/4, 1/2, 1/4]（底边 0 不标，与网站 .sc-yaxis 一致）。 */
function ticksOf(max: number, divisions = 4): number[] {
  const safe = Math.max(num(max), 0)
  if (!(safe > 0)) return [0, 0, 0, 0, 0]
  const rough = safe / divisions
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map(k => k * magnitude).find(k => k >= rough) ?? 10 * magnitude
  const top = step * divisions
  return Array.from({ length: divisions + 1 }, (_, index) => top - step * index)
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

/** 左侧 5 档刻度 + 网格线。 */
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
  /** 数值标在柱内（运输图）还是柱顶。 */
  valueInside?: boolean
  decimals?: number
  /** 柱顶编号之外的分类名，最多两行。 */
  nameLines?: (label: string) => string[]
  /** 名称区的起始 y（默认 bottom + 26）。 */
  nameTop?: number
  /** 需要返回柱中心坐标。 */
  withCenters?: boolean
}

function bars(options: BarsOptions): { parts: string; centers: number[]; slot: number } {
  const { labels, values } = options
  const left = 96
  const right = W - 32
  const count = Math.max(1, labels.length)
  const slot = (right - left) / count
  const barWidth = Math.min(64, slot * 0.42)
  const height = options.bottom - options.top
  const max = Math.max(0, ...values.map(value => Math.abs(num(value))))
  const span = max || 1
  const decimals = options.decimals ?? 1
  const parts: string[] = []
  const centers: number[] = []
  const nameTop = options.nameTop ?? options.bottom + 26
  labels.forEach((label, index) => {
    const centerX = left + slot * (index + 0.5)
    centers.push(centerX)
    const value = num(values[index])
    const barHeight = Math.max((Math.abs(value) / span) * height, 2)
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

/** 价格折线（多系列共用同一比例尺），带数值小胶囊，避免压在柱子上看不清。 */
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
      const width = textWidth(valueText, 14) + 10
      /* 多系列时第二条画在点下方；单系列时贴近顶部则翻到点下方，避免压住柱顶数值。 */
      const below = seriesIndex > 0 || point.y - top < 46
      const labelY = below ? point.y + 28 : point.y - 12
      parts.push(`<rect x="${(point.x - width / 2).toFixed(1)}" y="${(labelY - 14).toFixed(1)}" width="${width.toFixed(1)}" height="19" rx="4" fill="#FFFFFF" fill-opacity="0.92"/>`)
      parts.push(text(point.x, labelY, valueText, { size: 14, fill: item.color, anchor: 'middle' }))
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

/** 环形图（网站 .sc-donut + .sc-legend-list）。 */
function donutRow(options: {
  cx: number
  cy: number
  outer: number
  inner: number
  centerValue: string
  centerUnit: string
  rows: Array<{ label: string; value: number; color: string }>
  listLeft: number
  listTop: number
  rowGap?: number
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
      parts.push(annularSector(options.cx, options.cy, options.outer, options.inner, angle, angle + Math.min(sweep, 359.9), row.color))
      angle += sweep
    })
  } else {
    parts.push(annularSector(options.cx, options.cy, options.outer, options.inner, 0, 359.9, '#E9F0F7'))
  }
  parts.push(text(options.cx, options.cy + 6, options.centerValue, { size: 32, bold: true, anchor: 'middle' }))
  parts.push(text(options.cx, options.cy + 34, options.centerUnit, { size: 16, fill: COLOR_MUTED, anchor: 'middle' }))
  const rowGap = options.rowGap ?? 44
  options.rows.forEach((row, index) => {
    const y = options.listTop + index * rowGap
    parts.push(`<rect x="${options.listLeft}" y="${(y - 12).toFixed(1)}" width="12" height="12" rx="2" fill="${row.color}"/>`)
    const name = wrap(row.label, 300, 18, 1)[0]
    parts.push(text(options.listLeft + 22, y, name, { size: 18 }))
    const valueText = fmt(row.value, options.decimals ?? 1)
    parts.push(text(W - 30, y, options.unitSuffix ? `${valueText} ${options.unitSuffix}` : valueText, { size: 18, bold: true, anchor: 'end' }))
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
  const plotTop = 140
  const plotBottom = 520
  const height = plotBottom - plotTop
  const maxUp = Math.max(0, ...values)
  const maxDown = Math.max(0, ...values.map(value => Math.max(0, -value)))
  const zeroY = plotTop + (maxUp / (maxUp + maxDown || 1)) * height
  const left = 96
  const right = W - 32
  const count = Math.max(1, values.length)
  const slot = (right - left) / count
  const barWidth = Math.min(64, slot * 0.34)
  const parts: string[] = [
    head(chart.title),
    text(W / 2, 96, `碳排放量 ${fmt(total, 1)} tCO₂e`, { size: 22, bold: true, anchor: 'middle' }),
  ]
  /* 4 条网格线 + 零轴。 */
  for (let index = 0; index < 4; index += 1) {
    const y = plotTop + (height / 4) * index
    parts.push(`<line x1="${left}" y1="${y.toFixed(1)}" x2="${right}" y2="${y.toFixed(1)}" stroke="${COLOR_GRID}" stroke-width="1"/>`)
  }
  parts.push(`<line x1="${left}" y1="${zeroY.toFixed(1)}" x2="${right}" y2="${zeroY.toFixed(1)}" stroke="${COLOR_ZERO}" stroke-width="1.2"/>`)
  /* 刻度：上=正最大，下=负最大。 */
  const upSpan = zeroY - plotTop
  const downSpan = plotBottom - zeroY
  for (let index = 0; index <= 2; index += 1) {
    const value = (maxUp / 2) * (2 - index)
    const y = plotTop + (upSpan / 2) * index
    parts.push(text(left - 12, y + 5, tickLabel(value), { size: 15, fill: COLOR_MUTED, anchor: 'end' }))
  }
  for (let index = 1; index <= 2; index += 1) {
    const value = -(maxDown / 2) * index
    const y = zeroY + (downSpan / 2) * index
    parts.push(text(left - 12, y + 5, tickLabel(value), { size: 15, fill: COLOR_MUTED, anchor: 'end' }))
  }
  midAxis(parts, labels, values, colors, { left, slot, barWidth, zeroY, plotTop, plotBottom, maxUp, maxDown })
  return svgDoc(chart.title, parts.join(''))
}

function midAxis(
  parts: string[],
  labels: string[],
  values: number[],
  colors: string[],
  layout: { left: number; slot: number; barWidth: number; zeroY: number; plotTop: number; plotBottom: number; maxUp: number; maxDown: number },
): void {
  values.forEach((value, index) => {
    const centerX = layout.left + layout.slot * (index + 0.5)
    const sideSpan = value >= 0 ? layout.zeroY - layout.plotTop : layout.plotBottom - layout.zeroY
    const sideMax = value >= 0 ? layout.maxUp || 1 : layout.maxDown || 1
    const barHeight = Math.max((Math.abs(value) / sideMax) * sideSpan, 2)
    const barY = value >= 0 ? layout.zeroY - barHeight : layout.zeroY
    parts.push(`<rect x="${(centerX - layout.barWidth / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${layout.barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" fill="${colors[index] ?? COLOR_TEXT}"/>`)
    /* 负值柱的数值画在柱内底部，避免压住下方分类名。 */
    if (value >= 0) {
      parts.push(text(centerX, barY - 10, fmt(value, 1), { size: 16, bold: true, anchor: 'middle' }))
    } else {
      parts.push(text(centerX, barY + barHeight - 12, fmt(value, 1), { size: 16, bold: true, fill: '#FFFFFF', anchor: 'middle' }))
    }
    parts.push(text(centerX, layout.plotBottom + 32, labels[index] ?? '', { size: 16, fill: COLOR_MUTED, anchor: 'middle' }))
  })
}

/* ---------------- 2. 建材生产碳排放 ---------------- */

function buildChart(chart: ReportChart): string {
  const series = chart.series ?? []
  const market = series[0]?.values.map(value => num(value)) ?? []
  const deal = series[1]?.values.map(value => num(value)) ?? []
  const barPlot = bars({
    labels: chart.labels,
    values: chart.values,
    colors: '#449CC5',
    top: 112,
    bottom: 352,
    decimals: 1,
  })
  const parts: string[] = [
    head(chart.title),
    legend(84, [{ color: '#4E89E7', label: '碳排放量（tCO₂e）' }]),
    axis(96, W - 32, 112, 352, Math.max(0, ...chart.values.map(value => num(value)))).parts,
    barPlot.parts,
    `<line x1="24" y1="404" x2="${W - 24}" y2="404" stroke="${COLOR_RULE}" stroke-width="1"/>`,
    legend(432, [
      { color: '#4E89E7', label: '市场价（元）' },
      { color: '#4ad6b0', label: '成交价（元）' },
    ]),
  ]
  if (series.length) {
    parts.push(priceLines(barPlot.centers, [
      { color: '#67b7e8', points: market, decimals: 0 },
      { color: '#4ad6b0', points: deal, decimals: 0 },
    ], 456, 566))
  }
  chart.labels.forEach((label, index) => {
    const lines = wrap(label, barPlot.slot - 8, 14, 1)
    parts.push(text(barPlot.centers[index], 590, lines[0], { size: 14, fill: COLOR_MUTED, anchor: 'middle' }))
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
    bottom: 500,
    decimals: 2,
    valueInside: true,
    nameLines: label => {
      const [vehicle, material] = String(label).split(' · ')
      return [wrap(vehicle ?? label, 190, 14, 1)[0], wrap(material ?? '', 190, 13, 1)[0]].filter(Boolean)
    },
  })
  const parts: string[] = [
    head(chart.title),
    legend(84, [
      { color: '#69C4C7', label: '碳排放量（tCO₂e）' },
      ...(hasLine ? [{ color: '#4ad6b0', label: '运输总价（元）' }] : []),
    ]),
    axis(96, W - 32, 150, 500, Math.max(0, ...chart.values.map(value => num(value)))).parts,
    plot.parts,
  ]
  if (hasLine) {
    parts.push(priceLines(plot.centers, [{ color: '#4ad6b0', points: prices, decimals: 0 }], 170, 486))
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
    top: 150,
    bottom: 300,
    decimals: 1,
  })
  const parts: string[] = [
    head(chart.title),
    legend(84, [{ color: '#69C4C7', label: '碳排放量（tCO₂e）' }]),
    axis(96, W - 32, 150, 300, Math.max(0, ...chart.values.map(value => num(value)))).parts,
    plot.parts,
    `<line x1="24" y1="360" x2="${W - 24}" y2="360" stroke="${COLOR_RULE}" stroke-width="1"/>`,
    legend(388, [{ color: '#f5a623', label: `${donut?.title ?? '台班总价'}（${donut?.unit ?? '万元'}）` }]),
  ]
  if (rows.length) {
    parts.push(donutRow({
      cx: 260,
      cy: 470,
      outer: 96,
      inner: 56,
      centerValue: fmt(total, 1),
      centerUnit: donut?.unit ?? '万元',
      rows: rows.slice(0, 6),
      listLeft: 470,
      listTop: 424,
      rowGap: 30,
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
    donutRow({
      cx: 260,
      cy: 330,
      outer: 128,
      inner: 76,
      centerValue: fmt(total, 2),
      centerUnit: 'tCO₂e',
      rows: rows.slice(0, 5),
      listLeft: 540,
      listTop: 170,
      rowGap: 48,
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
  const plotTop = 140
  const plotBottom = 470
  const height = plotBottom - plotTop
  const maxUp = Math.max(0, ...values)
  const maxDown = Math.max(0, ...values.map(value => Math.max(0, -value)))
  const zeroY = plotTop + (maxUp / (maxUp + maxDown || 1)) * height
  const left = 96
  const right = W - 32
  const count = Math.max(1, values.length)
  const slot = (right - left) / count
  const barWidth = Math.min(64, slot * 0.34)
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
      parts.push(text(centerX, barY - 10, fmt(value, 2), { size: 17, bold: true, anchor: 'middle' }))
    } else {
      parts.push(text(centerX, barY + barHeight - 12, fmt(value, 2), { size: 17, bold: true, fill: '#FFFFFF', anchor: 'middle' }))
    }
    wrap(labels[index] ?? '', slot - 10, 16, 2).forEach((line, lineIndex) => {
      parts.push(text(centerX, plotBottom + 34 + lineIndex * 20, line, { size: 16, fill: COLOR_MUTED, anchor: 'middle' }))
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