import { REPORT_CHART_COLORS, type ReportChart } from './report-data'
import { webChartSvg } from './web-charts'

/**
 * 分析图 SVG 生成器（纯函数）。
 *
 * Word 里的原生 DrawingML 图表在 Word/WPS 下标签重叠、坐标轴倾斜、外框难看，
 * 因此改为「SVG → PNG（sharp）→ 嵌入 docx」的稳定管线：同一张图在任何阅读器里
 * 都显示一致。画布固定 1200×620（2x），白底、无外框，按 1200:620 比例嵌入。
 */

export const CHART_WIDTH = 1200
export const CHART_HEIGHT = 620

/** Word/WPS 主要在 Windows 下打开，中文字体族按 Windows → macOS → Linux 顺序回退。 */
const FONT_FAMILY = 'Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif'

const MARGIN = 48
const RIGHT = CHART_WIDTH - MARGIN
const COLOR_TEXT = '#1F3A57'
const COLOR_MUTED = '#7F8C99'
const COLOR_RULE = '#B8CCE0'
const COLOR_GRID = '#E6EDF4'
const COLOR_EMPTY = '#E3EAF1'
const COLOR_POSITIVE = REPORT_CHART_COLORS.positive
const COLOR_NEGATIVE = REPORT_CHART_COLORS.negative
const COLOR_EXCLUDED = REPORT_CHART_COLORS.excluded

/** 负值条形/柱子至少要画出来的像素长度，避免量级悬殊时小值完全消失（数值标签另行标注真实值）。 */
const MIN_BAR_PX = 6

export interface DoughnutChartSvgOptions {
  /** 图题，如「排放构成」。 */
  title: string
  /** 数值单位，如 tCO₂e / 万元（环形图用于图例表头，不重复画在标题旁）。 */
  unit: string
  labels: string[]
  values: number[]
  /** 环心文案：数值（已格式化）与说明。 */
  centerValue: string
  centerLabel: string
  /** 图下注释；Word 报告中该注释单独成段，这里只写入 SVG 的 <desc> 便于无障碍读取。 */
  note?: string
  /** 扇区配色（与 labels 等长）；缺省用报告三色。 */
  colors?: readonly string[]
  /** 各扇区占比（0–100）；缺省按正值合计现算。 */
  shares?: readonly number[]
  /** 数值精度（图例数值的小数位）。 */
  decimals?: number
  /** 不计入占比的单独项（回收减碳 / 回收残值），图例灰显。 */
  excluded?: { label: string; value: number; note: string }
  /** 图例第一列表头（默认「阶段」，回收图用「回收材料」）。 */
  labelHeader?: string
}

export interface BarChartSvgOptions {
  /** 图题，如「各阶段排放与回收减碳」。 */
  title: string
  /** 数值单位（画在右上角）。 */
  unit: string
  labels: string[]
  values: number[]
  /** 数值精度。 */
  decimals?: number
  /** 图下注释；仅写入 <desc>，正文注释由 Word 段落输出。 */
  note?: string
  /** 按柱指定颜色（如项目碳排放总览的四阶段配色）；缺省按正负自动取色。 */
  barColors?: readonly string[]
  /** 图内角标（如「净排放 569.906 tCO₂e」），画在绘图区左上方。 */
  annotation?: string
}

export type HorizontalBarChartSvgOptions = BarChartSvgOptions
export type ColumnChartSvgOptions = BarChartSvgOptions

/* ---------------- 通用小工具 ---------------- */

const round = (value: number): number => Math.round(value * 10) / 10

function finite(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}

/** 固定小数位并去掉「-0」，保证图表里不出现 NaN / 浮点长尾。 */
function formatValue(value: number, decimals: number): string {
  const numeric = finite(value)
  if (!Number.isFinite(numeric)) return '—'
  const text = numeric.toFixed(decimals)
  return /^-0(?:\.0+)?$/.test(text) ? text.slice(1) : text
}

function xml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * 粗略估算文字像素宽度：CJK/全角按 1em，数字/拉丁按 0.58em，占位小的标点更窄。
 * 只用于截断与自适应字号，宁可略保守，保证文字不溢出画布。
 */
function estimateTextWidth(content: string, fontSize: number): number {
  let width = 0
  for (const char of content) {
    const code = char.codePointAt(0) ?? 0
    if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef)) width += fontSize
    else if (code >= 0x2080 && code <= 0x2089) width += fontSize * 0.45
    else if (char === ' ') width += fontSize * 0.3
    else if ('.,:;%'.includes(char)) width += fontSize * 0.36
    else if (char === '-' || char === '−') width += fontSize * 0.42
    else if (char === '/' || char === '(' || char === ')' || char === '（' || char === '）') width += fontSize * 0.42
    else width += fontSize * 0.58
  }
  return width
}

function ellipsize(content: string, maxWidth: number, fontSize: number): string {
  if (estimateTextWidth(`${content}…`, fontSize) <= maxWidth) return `${content}…`
  let result = ''
  for (const char of content) {
    if (estimateTextWidth(`${result}${char}…`, fontSize) > maxWidth) break
    result += char
  }
  return `${result}…`
}

function truncateToWidth(content: string, maxWidth: number, fontSize: number): string {
  if (estimateTextWidth(content, fontSize) <= maxWidth) return content
  return ellipsize(content, maxWidth, fontSize)
}

/** 分类名换行：最多两行，仍放不下时最后一行用省略号收尾。 */
function wrapToLines(content: string, maxWidth: number, fontSize: number, maxLines = 2): string[] {
  if (!content) return ['']
  if (estimateTextWidth(content, fontSize) <= maxWidth) return [content]
  const lines: string[] = []
  let current = ''
  for (const char of content) {
    const next = current + char
    if (current && estimateTextWidth(next, fontSize) > maxWidth) {
      lines.push(current)
      current = char
    } else {
      current = next
    }
  }
  if (current) lines.push(current)
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  kept[maxLines - 1] = ellipsize(kept[maxLines - 1], maxWidth, fontSize)
  return kept
}

function fitFontSize(content: string, maxWidth: number, baseSize: number, minSize = 14): number {
  const measured = estimateTextWidth(content, baseSize)
  if (measured <= maxWidth) return baseSize
  return Math.max(minSize, Math.floor(baseSize * maxWidth / measured))
}

interface TextOptions {
  size: number
  fill?: string
  anchor?: 'start' | 'middle' | 'end'
  bold?: boolean
}

function textElement(x: number, y: number, content: string, options: TextOptions): string {
  const anchor = options.anchor ?? 'start'
  const anchorAttr = anchor === 'start' ? '' : ` text-anchor="${anchor}"`
  const boldAttr = options.bold ? ' font-weight="bold"' : ''
  return `<text x="${round(x)}" y="${round(y)}" font-size="${options.size}"${boldAttr} fill="${options.fill ?? COLOR_TEXT}"${anchorAttr}>${xml(content)}</text>`
}

function svgDocument(title: string, description: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CHART_WIDTH}" height="${CHART_HEIGHT}" viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}" font-family="${FONT_FAMILY}">`
    + `<title>${xml(title)}</title><desc>${xml(description)}</desc>`
    + `<rect width="${CHART_WIDTH}" height="${CHART_HEIGHT}" fill="#FFFFFF"/>`
    + `${body}</svg>`
}

/** 图题（左上、粗体）+ 单位（右上、灰色小字），单位可以省略（环形图把单位放进图例表头）。 */
function chartHeader(title: string, unit?: string): string {
  const unitText = unit ? `单位：${unit}` : ''
  const unitWidth = unitText ? estimateTextWidth(unitText, 20) + 32 : 0
  /* 图题留空时不画标题：报告里图下方已有「图 3-x xxx」图注，避免重复。 */
  const titleText = title.trim() ? truncateToWidth(title, RIGHT - MARGIN - unitWidth, 30) : ''
  return (titleText ? textElement(MARGIN, 64, titleText, { size: 30, bold: true }) : '')
    + (unitText ? textElement(RIGHT, 64, truncateToWidth(unitText, 300, 20), { size: 20, fill: COLOR_MUTED, anchor: 'end' }) : '')
}

/* ---------------- 环形图 ---------------- */

function ringShape(cx: number, cy: number, outer: number, inner: number, color: string): string {
  const middle = (outer + inner) / 2
  return `<circle cx="${cx}" cy="${cy}" r="${middle}" fill="none" stroke="${color}" stroke-width="${outer - inner}"/>`
}

function annularSector(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  startDeg: number,
  endDeg: number,
  color: string,
): string {
  const point = (radius: number, degree: number): [number, number] => {
    const radians = degree * Math.PI / 180
    return [round(cx + radius * Math.cos(radians)), round(cy + radius * Math.sin(radians))]
  }
  const [ox1, oy1] = point(outer, startDeg)
  const [ox2, oy2] = point(outer, endDeg)
  const [ix2, iy2] = point(inner, endDeg)
  const [ix1, iy1] = point(inner, startDeg)
  const largeArc = endDeg - startDeg > 180 ? 1 : 0
  const d = `M ${ox1} ${oy1} A ${outer} ${outer} 0 ${largeArc} 1 ${ox2} ${oy2} L ${ix2} ${iy2} A ${inner} ${inner} 0 ${largeArc} 0 ${ix1} ${iy1} Z`
  return `<path d="${d}" fill="${color}" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>`
}

interface ExternalLabel {
  angle: number
  x: number
  y: number
  anchor: 'start' | 'end'
  text: string
  color: string
}

/** 同侧标签按 y 排序后强制最小间距，避免小扇区的百分比标签互相压住。 */
function spreadLabels(labels: ExternalLabel[], minGap: number): void {
  if (!labels.length) return
  const minY = 112
  const maxY = CHART_HEIGHT - 46
  labels.sort((a, b) => a.y - b.y)
  labels[0].y = Math.max(labels[0].y, minY)
  for (let index = 1; index < labels.length; index += 1) {
    labels[index].y = Math.max(labels[index].y, labels[index - 1].y + minGap)
  }
  const overflow = labels[labels.length - 1].y - maxY
  if (overflow > 0) for (const label of labels) label.y -= overflow
  const underflow = minY - labels[0].y
  if (underflow > 0) for (const label of labels) label.y += underflow
}

function doughnutLegend(
  options: DoughnutChartSvgOptions,
  shares: readonly number[],
  colors: readonly string[],
  decimals: number,
): string {
  /* 图例：色块 + 阶段名 + 数值 + 占比；不计入占比的回收项灰显。 */
  const swatchX = 584
  const labelX = swatchX + 32
  const valueRight = 1024
  const shareRight = RIGHT
  const rowGap = 52
  const headerY = 218
  const firstRowY = 280
  const labelWidth = valueRight - 220 - labelX
  const parts: string[] = [
    textElement(labelX, headerY, options.labelHeader ?? '阶段', { size: 16, fill: COLOR_MUTED }),
    textElement(valueRight, headerY, `数值（${options.unit}）`, { size: 16, fill: COLOR_MUTED, anchor: 'end' }),
    textElement(shareRight, headerY, '占比', { size: 16, fill: COLOR_MUTED, anchor: 'end' }),
    `<line x1="${swatchX}" y1="${headerY + 13}" x2="${shareRight}" y2="${headerY + 13}" stroke="${COLOR_GRID}" stroke-width="1.5"/>`,
  ]
  options.labels.forEach((label, index) => {
    const rowY = firstRowY + index * rowGap
    const color = colors[index % colors.length] ?? COLOR_POSITIVE
    const valueText = `${formatValue(finite(options.values[index]), decimals)} ${options.unit}`
    parts.push(`<rect x="${swatchX}" y="${round(rowY - 15)}" width="18" height="18" rx="4" fill="${color}"/>`)
    parts.push(textElement(labelX, rowY, truncateToWidth(label, labelWidth, 22), { size: 22 }))
    parts.push(textElement(valueRight, rowY, truncateToWidth(valueText, 200, 21), { size: 21, anchor: 'end' }))
    parts.push(textElement(shareRight, rowY, `${formatValue(finite(shares[index]), 1)}%`, { size: 21, fill: COLOR_MUTED, anchor: 'end' }))
  })
  if (options.excluded) {
    const rowY = firstRowY + options.labels.length * rowGap
    parts.push(`<rect x="${swatchX}" y="${round(rowY - 15)}" width="18" height="18" rx="4" fill="${COLOR_EXCLUDED}"/>`)
    parts.push(textElement(labelX, rowY, truncateToWidth(options.excluded.label, labelWidth, 22), { size: 22, fill: COLOR_MUTED }))
    const valueText = `${formatValue(options.excluded.value, decimals)} ${options.unit}`
    parts.push(textElement(valueRight, rowY, truncateToWidth(valueText, 200, 21), { size: 21, fill: COLOR_MUTED, anchor: 'end' }))
    parts.push(textElement(shareRight, rowY, options.excluded.note, { size: 18, fill: COLOR_MUTED, anchor: 'end' }))
  }
  return parts.join('')
}

export function doughnutChartSvg(options: DoughnutChartSvgOptions): string {
  const decimals = options.decimals ?? 2
  const values = options.labels.map((_, index) => Math.max(0, finite(options.values[index])))
  const total = values.reduce((sum, value) => sum + value, 0)
  const shares = options.shares && options.shares.length === options.labels.length
    ? options.shares.map(share => finite(share))
    : values.map(value => total > 0 ? value / total * 100 : 0)
  const colors = options.colors && options.colors.length > 0 ? options.colors : REPORT_CHART_COLORS.slices
  const cx = 340
  const cy = 340
  const outer = 160
  const inner = 88

  const slices: string[] = []
  const external: ExternalLabel[] = []
  let angle = -90
  if (total > 0) {
    values.forEach((value, index) => {
      const sweep = value / total * 360
      if (sweep <= 0) return
      const color = colors[index % colors.length] ?? COLOR_POSITIVE
      slices.push(sweep >= 359.99
        ? ringShape(cx, cy, outer, inner, color)
        : annularSector(cx, cy, outer, inner, angle, angle + sweep, color))
      const share = shares[index] ?? 0
      if (share >= 3) {
        const radians = (angle + sweep / 2) * Math.PI / 180
        const cos = Math.cos(radians)
        const sin = Math.sin(radians)
        const text = `${formatValue(share, 1)}%`
        const width = estimateTextWidth(text, 22)
        const anchor: 'start' | 'end' = cos >= 0 ? 'start' : 'end'
        const x = anchor === 'start'
          ? Math.min(cx + cos * (outer + 50), RIGHT - width)
          : Math.max(cx + cos * (outer + 50), MARGIN + width)
        external.push({ angle: angle + sweep / 2, x, y: cy + sin * (outer + 50) + 8, anchor, text, color })
      }
      angle += sweep
    })
  } else {
    slices.push(ringShape(cx, cy, outer, inner, COLOR_EMPTY))
  }

  /* 先做同侧避让，再按最终坐标画引线与文字，引线不会和文字错位。 */
  spreadLabels(external.filter(label => label.anchor === 'start'), 34)
  spreadLabels(external.filter(label => label.anchor === 'end'), 34)
  const leaders: string[] = []
  for (const label of external) {
    const radians = label.angle * Math.PI / 180
    const cos = Math.cos(radians)
    const sin = Math.sin(radians)
    const startX = cx + cos * (outer + 6)
    const startY = cy + sin * (outer + 6)
    const elbowX = cx + cos * (outer + 24)
    const elbowY = cy + sin * (outer + 24)
    const endX = label.anchor === 'start' ? label.x - 10 : label.x + 10
    const endY = label.y - 8
    leaders.push(`<polyline points="${round(startX)},${round(startY)} ${round(elbowX)},${round(elbowY)} ${round(endX)},${round(endY)}" fill="none" stroke="${label.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`)
    leaders.push(`<circle cx="${round(startX)}" cy="${round(startY)}" r="3" fill="${label.color}"/>`)
    leaders.push(textElement(label.x, label.y, label.text, { size: 22, bold: true }))
  }

  const centerSize = fitFontSize(options.centerValue, inner * 2 - 16, 40, 15)
  const centerText = truncateToWidth(options.centerValue, inner * 2 - 16, centerSize)
  const centerLabel = truncateToWidth(options.centerLabel, inner * 2 - 6, 17)
  const center = textElement(cx, cy + Math.round(centerSize * 0.18), centerText, { size: centerSize, bold: true, anchor: 'middle' })
    + textElement(cx, cy + 40, centerLabel, { size: 17, fill: COLOR_MUTED, anchor: 'middle' })

  const description = [
    `环形图：${options.title}`,
    options.excluded ? `${options.excluded.label}（${options.excluded.note}）` : '',
    options.note ?? '',
  ].filter(Boolean).join('；')
  return svgDocument(options.title, description, [
    chartHeader(options.title),
    ...slices,
    ...leaders,
    center,
    doughnutLegend(options, shares, colors, decimals),
  ].join(''))
}

/* ---------------- 水平条形图（含负值） ---------------- */

export function horizontalBarChartSvg(options: HorizontalBarChartSvgOptions): string {
  const decimals = options.decimals ?? 2
  const items = options.labels.map((label, index) => ({ label, value: finite(options.values[index]) }))
  const maxPositive = Math.max(0, ...items.map(item => Math.max(0, item.value)))
  const maxNegative = Math.max(0, ...items.map(item => Math.max(0, -item.value)))
  const span = maxPositive + maxNegative || 1
  const fontValue = 21
  /* 分类名区放宽到 340px 并允许两行：运输/施工的名称较长，直接截断会丢掉货物或机械名。 */
  const categoryRight = MARGIN + 340
  const maxNegativeText = formatValue(-maxNegative, decimals)
  const maxPositiveText = formatValue(maxPositive, decimals)
  const leftReserve = maxNegative > 0 ? estimateTextWidth(maxNegativeText, fontValue) + 20 : 12
  const rightReserve = maxPositive > 0 ? estimateTextWidth(maxPositiveText, fontValue) + 22 : 80
  const barsLeft = categoryRight + 12 + leftReserve
  const barsRight = RIGHT - rightReserve
  const scale = (barsRight - barsLeft) / span
  const zeroX = barsLeft + maxNegative * scale
  const rowTop = 158
  const rowHeight = 96
  const barHeight = 30
  const plotTop = rowTop - 16
  const plotBottom = rowTop + rowHeight * Math.max(1, items.length) + 8
  const parts: string[] = [chartHeader(options.title, options.unit)]

  items.forEach((item, index) => {
    const centerY = rowTop + rowHeight * (index + 0.5)
    /* 「车辆 · 货物」这类标签按分隔符拆两行，比按字符折行更可读（不会把 HRB400 拆开）。 */
    const split = item.label.split(' · ')
    const labelLines = split.length === 2
      ? [truncateToWidth(split[0], 332, 20), truncateToWidth(split[1], 332, 20)]
      : wrapToLines(item.label, 332, 20, 2)
    labelLines.forEach((line, lineIndex) => {
      parts.push(textElement(MARGIN, centerY - 2 + (labelLines.length === 1 ? 6 : 0) + lineIndex * 22, line, { size: 20 }))
    })
    const length = Math.abs(item.value) * scale
    const drawn = item.value === 0 ? 0 : Math.max(length, MIN_BAR_PX)
    if (drawn > 0) {
      const x = item.value >= 0 ? zeroX : zeroX - drawn
      const color = item.value < 0 ? COLOR_NEGATIVE : COLOR_POSITIVE
      parts.push(`<rect x="${round(x)}" y="${round(centerY - barHeight / 2)}" width="${round(drawn)}" height="${barHeight}" rx="4" fill="${color}"/>`)
    }
    /* 数值标签放在条形外侧：正值向右、负值向左，不压住条形本身。 */
    const valueText = formatValue(item.value, decimals)
    if (item.value >= 0) {
      parts.push(textElement(zeroX + drawn + 10, centerY + 8, valueText, { size: fontValue }))
    } else {
      parts.push(textElement(zeroX - drawn - 10, centerY + 8, valueText, { size: fontValue, anchor: 'end' }))
    }
  })

  parts.push(`<line x1="${round(zeroX)}" y1="${plotTop}" x2="${round(zeroX)}" y2="${plotBottom}" stroke="${COLOR_RULE}" stroke-width="1.5"/>`)
  parts.push(textElement(zeroX, plotBottom + 26, '0', { size: 17, fill: COLOR_MUTED, anchor: 'middle' }))

  const description = [`水平条形图：${options.title}`, `单位：${options.unit}`, options.note ?? ''].filter(Boolean).join('；')
  return svgDocument(options.title, description, parts.join(''))
}

/* ---------------- 纵向柱状图（零线上下） ---------------- */

export function columnChartSvg(options: ColumnChartSvgOptions): string {
  const decimals = options.decimals ?? 2
  const items = options.labels.map((label, index) => ({ label, value: finite(options.values[index]) }))
  const maxPositive = Math.max(0, ...items.map(item => Math.max(0, item.value)))
  const maxNegative = Math.max(0, ...items.map(item => Math.max(0, -item.value)))
  const span = maxPositive + maxNegative || 1
  const plotLeft = 104
  const plotRight = RIGHT
  const plotTop = 150
  const plotBottom = 468
  const plotHeight = plotBottom - plotTop
  const zeroY = plotTop + plotHeight * (maxPositive / span)
  const slot = (plotRight - plotLeft) / Math.max(1, items.length)
  const barWidth = Math.min(110, slot * 0.42)
  const fontValue = 21
  const parts: string[] = [chartHeader(options.title, options.unit)]
  if (options.annotation) {
    /* 放在图题与绘图区之间，避免和第一根柱子的数值标签重叠。 */
    parts.push(textElement(plotLeft, plotTop - 40, options.annotation, { size: 20, bold: true }))
  }

  let negativeLabelBottom = plotBottom
  items.forEach((item, index) => {
    const centerX = plotLeft + slot * (index + 0.5)
    const magnitude = Math.abs(item.value)
    const height = magnitude > 0 ? Math.max(magnitude / span * plotHeight, MIN_BAR_PX) : 0
    if (height > 0) {
      const y = item.value >= 0 ? zeroY - height : zeroY
      const color = item.value < 0
        ? COLOR_NEGATIVE
        : (options.barColors?.[index] ?? COLOR_POSITIVE)
      parts.push(`<rect x="${round(centerX - barWidth / 2)}" y="${round(y)}" width="${round(barWidth)}" height="${round(height)}" rx="3" fill="${color}"/>`)
    }
    /* 柱顶（正值）/ 柱底（负值）标注真实值：量级悬殊时小柱子也读得出数值。 */
    const valueText = formatValue(item.value, decimals)
    const valueY = item.value >= 0 ? zeroY - height - 12 : zeroY + height + 28
    parts.push(textElement(centerX, valueY, valueText, { size: fontValue, anchor: 'middle' }))
    if (item.value < 0) negativeLabelBottom = Math.max(negativeLabelBottom, valueY + 9)
  })

  /* 分类名最多两行；存在负值时给柱底的数值标签让出空间。 */
  const categoryFirstY = Math.max(plotBottom + 38, negativeLabelBottom + 32)
  items.forEach((item, index) => {
    const centerX = plotLeft + slot * (index + 0.5)
    const lines = wrapToLines(item.label, slot - 16, 22, 2)
    lines.forEach((line, lineIndex) => {
      parts.push(textElement(centerX, categoryFirstY + lineIndex * 28, line, { size: 22, anchor: 'middle' }))
    })
  })

  parts.push(`<line x1="${plotLeft - 16}" y1="${round(zeroY)}" x2="${plotRight}" y2="${round(zeroY)}" stroke="${COLOR_RULE}" stroke-width="1.5"/>`)
  parts.push(textElement(plotLeft - 26, round(zeroY) + 6, '0', { size: 17, fill: COLOR_MUTED, anchor: 'end' }))

  const description = [`柱状图：${options.title}`, `单位：${options.unit}`, options.note ?? ''].filter(Boolean).join('；')
  return svgDocument(options.title, description, parts.join(''))
}

/* ---------------- 折线图（多系列，价格类） ---------------- */

export interface LineChartSvgOptions {
  title: string
  unit: string
  labels: string[]
  series: Array<{ label: string; values: number[]; color?: string }>
  decimals?: number
  note?: string
}

/** 折线配色：沿用报告主色系，两条线一蓝一绿，与图例小方块一致。 */
const LINE_COLORS = ['#4A90D9', '#2F9B80', '#E0A33E'] as const

export function lineChartSvg(options: LineChartSvgOptions): string {
  const decimals = options.decimals ?? 2
  const series = options.series.map((item, index) => ({
    ...item,
    color: item.color ?? LINE_COLORS[index % LINE_COLORS.length],
    values: options.labels.map((_, point) => finite(item.values[point])),
  }))
  const allValues = series.flatMap(item => item.values)
  const maxValue = Math.max(...allValues, 0)
  const minValue = Math.min(...allValues, 0)
  const span = maxValue - minValue || 1
  const plotLeft = MARGIN + 56
  const plotRight = RIGHT - 24
  const plotTop = 190
  const plotBottom = 486
  const plotHeight = plotBottom - plotTop
  const count = Math.max(1, options.labels.length)
  const step = options.labels.length > 1 ? (plotRight - plotLeft) / (options.labels.length - 1) : 0
  const xOf = (index: number) => plotLeft + step * index
  const yOf = (value: number) => plotTop + (1 - (value - minValue) / span) * plotHeight
  const parts: string[] = [chartHeader(options.title, options.unit)]

  /* 图例：图题下方一行，小方块 + 系列名。 */
  let legendX = MARGIN
  for (const item of series) {
    parts.push(`<rect x="${round(legendX)}" y="112" width="22" height="22" rx="4" fill="${item.color}"/>`)
    parts.push(textElement(legendX + 30, 130, `${item.label}（${options.unit}）`, { size: 20, fill: COLOR_MUTED }))
    legendX += 30 + estimateTextWidth(`${item.label}（${options.unit}）`, 20) + 40
  }

  /* 横向网格与纵轴刻度：5 条刻度线，数值取曲线范围。 */
  const ticks = 4
  for (let index = 0; index <= ticks; index += 1) {
    const rate = index / ticks
    const value = maxValue - span * rate
    const y = yOf(value)
    parts.push(`<line x1="${round(plotLeft)}" y1="${round(y)}" x2="${round(plotRight)}" y2="${round(y)}" stroke="${COLOR_GRID}" stroke-width="1"/>`)
    parts.push(textElement(plotLeft - 14, round(y) + 6, formatValue(value, decimals > 0 ? Math.min(decimals, 2) : 0), { size: 17, fill: COLOR_MUTED, anchor: 'end' }))
  }

  /* 折线与数据点：每条线单独一条 polyline，点上叠一个 4px 圆点。 */
  for (const item of series) {
    const points = item.values.map((value, index) => `${round(xOf(index))},${round(yOf(value))}`).join(' ')
    parts.push(`<polyline points="${points}" fill="none" stroke="${item.color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`)
    item.values.forEach((value, index) => {
      parts.push(`<circle cx="${round(xOf(index))}" cy="${round(yOf(value))}" r="5" fill="#FFFFFF" stroke="${item.color}" stroke-width="3"/>`)
    })
  }

  /* 数值标签：只标第一条系列，避免两条线标签互相压住。 */
  const primary = series[0]
  if (primary) {
    primary.values.forEach((value, index) => {
      const anchor: 'start' | 'middle' | 'end' = index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'
      parts.push(textElement(xOf(index), yOf(value) - 14, formatValue(value, decimals), { size: 19, anchor }))
    })
  }

  /* 横轴分类名：等距排布，首点左对齐、末点右对齐，避免文字越过画布边缘。 */
  const slotWidth = Math.max(80, (plotRight - plotLeft) / count)
  options.labels.forEach((label, index) => {
    const anchor: 'start' | 'middle' | 'end' = index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'
    const lines = wrapToLines(label, slotWidth - 8, 17, 2)
    lines.forEach((line, lineIndex) => {
      parts.push(textElement(xOf(index), plotBottom + 32 + lineIndex * 22, line, { size: 17, anchor }))
    })
  })

  const description = [`折线图：${options.title}`, `单位：${options.unit}`, options.note ?? ''].filter(Boolean).join('；')
  return svgDocument(options.title, description, parts.join(''))
}

/* ---------------- 组合图：柱状 + 折线（白底、网页配色） ---------------- */

export interface ComboBarLineSvgOptions {
  title: string
  /** 柱状数值单位（如 tCO₂e）。 */
  unit: string
  /** 折线数值单位（如 元）。 */
  lineUnit: string
  labels: string[]
  values: number[]
  barColor?: string
  series: Array<{ label: string; values: number[]; color: string }>
  decimals?: number
  note?: string
}

/**
 * 柱状 + 折线组合图（对应模板「建材生产碳排放」「运输碳排放」两张截图）：
 * 上半区画柱、下半区画价格折线，共用横轴分类；白底、网页原配色。
 */
export function comboBarLineSvg(options: ComboBarLineSvgOptions): string {
  const decimals = options.decimals ?? 2
  const labels = options.labels
  const count = Math.max(1, labels.length)
  const plotLeft = MARGIN + 56
  const plotRight = RIGHT - 20
  const slot = (plotRight - plotLeft) / count
  const barTop = 118
  const barBottom = 330
  const legendY = 360
  const lineTop = 400
  const lineBottom = 520
  const fontValue = 18
  const parts: string[] = [chartHeader(options.title, options.unit)]
  const barColor = options.barColor ?? '#449CC5'

  if (labels.length === 0) {
    parts.push(textElement(CHART_WIDTH / 2, CHART_HEIGHT / 2, '暂无数据', { size: 26, fill: COLOR_MUTED, anchor: 'middle' }))
    return svgDocument(options.title, `柱状+折线组合图：${options.title}`, parts.join(''))
  }

  /* ---- 上半区：柱状 ---- */
  const maxBar = Math.max(0, ...options.values)
  const barSpan = maxBar || 1
  const barHeight = barBottom - barTop
  const barWidth = Math.min(90, slot * 0.42)
  options.values.forEach((value, index) => {
    const centerX = plotLeft + slot * (index + 0.5)
    const height = value > 0 ? Math.max(value / barSpan * barHeight, MIN_BAR_PX) : 0
    if (height > 0) {
      parts.push(`<rect x="${round(centerX - barWidth / 2)}" y="${round(barBottom - height)}" width="${round(barWidth)}" height="${round(height)}" fill="${barColor}"/>`)
    }
    parts.push(textElement(centerX, barBottom - height - 10, formatValue(value, decimals), { size: fontValue, anchor: 'middle' }))
  })
  /* 零轴最后画：轴线连续可见，柱底不会被遮挡。 */
  parts.push(`<line x1="${round(plotLeft)}" y1="${barBottom}" x2="${round(plotRight)}" y2="${barBottom}" stroke="${COLOR_RULE}" stroke-width="1.5"/>`)

  /* 上半区标注：说明这一段是碳排放量；放在最高柱数值标签之上，避免压字。 */
  parts.push(textElement(plotLeft, barTop - 46, `碳排放量（${options.unit}）`, { size: 17, fill: COLOR_MUTED }))

  /* ---- 下半区：折线（价格） ---- */
  const allLineValues = options.series.flatMap(item => item.values.map(value => finite(value)))
  const maxLine = Math.max(0, ...allLineValues)
  const minLine = Math.min(0, ...allLineValues)
  const lineSpan = maxLine - minLine || 1
  const step = labels.length > 1 ? (plotRight - plotLeft) / (labels.length - 1) : 0
  const xOf = (index: number) => plotLeft + step * index
  const yOf = (value: number) => lineTop + (1 - (value - minLine) / lineSpan) * (lineBottom - lineTop)
  for (let index = 0; index <= 3; index += 1) {
    const tickValue = maxLine - lineSpan * (index / 3)
    const y = lineTop + (lineBottom - lineTop) * (index / 3)
    parts.push(`<line x1="${round(plotLeft)}" y1="${round(y)}" x2="${round(plotRight)}" y2="${round(y)}" stroke="${COLOR_GRID}" stroke-width="1"/>`)
    /* 折线区纵轴刻度（价格等），小一号灰字。 */
    parts.push(textElement(plotLeft - 10, round(y) + 5, formatValue(tickValue, 0), { size: 14, fill: COLOR_MUTED, anchor: 'end' }))
  }
  /* 折线区左侧标注：说明这一段是价格。 */
  parts.push(textElement(plotLeft, legendY + 13, `价格（${options.lineUnit}）`, { size: 16, fill: COLOR_MUTED }))

  /* 折线图例右对齐放在折线区上方，左端留给第一个数据点的数值标签。 */
  const legendItems = options.series.map(item => ({ ...item, text: `${item.label}（${options.lineUnit}）` }))
  const legendWidth = legendItems.reduce((sum, item) => sum + 22 + estimateTextWidth(item.text, 16) + 24, 0)
  let legendX = plotRight - legendWidth
  for (const item of legendItems) {
    parts.push(`<rect x="${round(legendX)}" y="${legendY}" width="16" height="16" rx="3" fill="${item.color}"/>`)
    parts.push(textElement(legendX + 22, legendY + 13, item.text, { size: 16, fill: COLOR_MUTED }))
    legendX += 22 + estimateTextWidth(item.text, 16) + 24
  }
  options.series.forEach((item, seriesIndex) => {
    const points = item.values.map((value, index) => `${round(xOf(index))},${round(yOf(finite(value)))}`).join(' ')
    parts.push(`<polyline points="${points}" fill="none" stroke="${item.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`)
    item.values.forEach((value, index) => {
      const cx2 = round(xOf(index))
      const cy2 = round(yOf(finite(value)))
      parts.push(`<circle cx="${cx2}" cy="${cy2}" r="4" fill="#FFFFFF" stroke="${item.color}" stroke-width="2.5"/>`)
      /* 两条系列的数值上下错开：第一条标在点上方、第二条标在下方，避免重叠。 */
      const above = seriesIndex === 0
      const isFirst = index === 0
      const isLast = index === item.values.length - 1
      const anchor: 'start' | 'middle' | 'end' = isFirst ? 'start' : isLast ? 'end' : 'middle'
      const labelX = isFirst ? cx2 + 6 : isLast ? cx2 - 6 : cx2
      parts.push(textElement(labelX, cy2 + (above ? -11 : 20), formatValue(finite(value), 0), { size: 14, fill: item.color, anchor }))
    })
  })

  /* ---- 横轴分类名（两区共用，画在最下方） ---- */
  labels.forEach((label, index) => {
    const lines = wrapToLines(label, slot - 8, 17, 2)
    lines.forEach((line, lineIndex) => {
      parts.push(textElement(plotLeft + slot * (index + 0.5), lineBottom + 26 + lineIndex * 20, line, { size: 17, anchor: 'middle' }))
    })
  })

  const description = [`柱状+折线组合图：${options.title}`, options.note ?? ''].filter(Boolean).join('；')
  return svgDocument(options.title, description, parts.join(''))
}

/* ---------------- 组合图：柱状 + 环形 ---------------- */

export interface ComboBarDoughnutSvgOptions {
  title: string
  unit: string
  labels: string[]
  values: number[]
  barColor?: string
  decimals?: number
  doughnutTitle: string
  doughnutUnit: string
  doughnutLabels: string[]
  doughnutValues: number[]
  colors?: readonly string[]
  note?: string
}

/**
 * 柱状 + 环形组合图（对应模板「施工碳排放」截图）：
 * 上半区画机械排放柱状，下半区左侧画台班总价环形 + 右侧图例；白底、网页原配色。
 */
export function comboBarDoughnutSvg(options: ComboBarDoughnutSvgOptions): string {
  const decimals = options.decimals ?? 2
  const labels = options.labels
  const count = Math.max(1, labels.length)
  const plotLeft = MARGIN + 40
  const plotRight = RIGHT - 20
  const slot = (plotRight - plotLeft) / count
  const barTop = 128
  const barBottom = 336
  const fontValue = 18
  const barColor = options.barColor ?? '#DF795D'
  const parts: string[] = [chartHeader(options.title, options.unit)]

  if (labels.length === 0) {
    parts.push(textElement(CHART_WIDTH / 2, CHART_HEIGHT / 2, '暂无数据', { size: 26, fill: COLOR_MUTED, anchor: 'middle' }))
    return svgDocument(options.title, `柱状+环形组合图：${options.title}`, parts.join(''))
  }

  const maxBar = Math.max(0, ...options.values)
  const barSpan = maxBar || 1
  const barHeight = barBottom - barTop
  const barWidth = Math.min(80, slot * 0.42)
  /* 上半区标注：说明这一段是碳排放量。 */
  parts.push(textElement(plotLeft, barTop - 46, `碳排放量（${options.unit}）`, { size: 17, fill: COLOR_MUTED }))
  options.values.forEach((value, index) => {
    const centerX = plotLeft + slot * (index + 0.5)
    const height = value > 0 ? Math.max(value / barSpan * barHeight, MIN_BAR_PX) : 0
    if (height > 0) {
      parts.push(`<rect x="${round(centerX - barWidth / 2)}" y="${round(barBottom - height)}" width="${round(barWidth)}" height="${round(height)}" fill="${barColor}"/>`)
    }
    parts.push(textElement(centerX, barBottom - height - 10, formatValue(value, decimals), { size: fontValue, anchor: 'middle' }))
    const lines = wrapToLines(labels[index], slot - 6, 16, 2)
    lines.forEach((line, lineIndex) => {
      parts.push(textElement(centerX, barBottom + 24 + lineIndex * 19, line, { size: 16, anchor: 'middle' }))
    })
  })
  /* 零轴最后画：轴线连续可见。 */
  parts.push(`<line x1="${round(plotLeft)}" y1="${barBottom}" x2="${round(plotRight)}" y2="${barBottom}" stroke="${COLOR_RULE}" stroke-width="1.5"/>`)

  /* ---- 下半区：环形 + 图例 ---- */
  const colors = options.colors ?? REPORT_CHART_COLORS.slices
  const total = options.doughnutValues.reduce((sum, value) => sum + Math.abs(finite(value)), 0)
  const cx = MARGIN + 140
  const cy = 500
  const outer = 96
  const inner = 56
  parts.push(textElement(MARGIN, 396, `${options.doughnutTitle}（${options.doughnutUnit}）`, { size: 18, bold: true }))
  let angle = -90
  if (total > 0) {
    options.doughnutValues.forEach((value, index) => {
      const sweep = Math.abs(finite(value)) / total * 360
      if (sweep <= 0) return
      const color = colors[index % colors.length] ?? COLOR_POSITIVE
      parts.push(sweep >= 359.99
        ? ringShape(cx, cy, outer, inner, color)
        : annularSector(cx, cy, outer, inner, angle, angle + sweep, color))
      angle += sweep
    })
  } else {
    parts.push(ringShape(cx, cy, outer, inner, COLOR_EMPTY))
  }
  parts.push(textElement(cx, cy + 8, truncateToWidth(formatValue(total, 2), inner * 2 - 12, 24), { size: fitFontSize(formatValue(total, 2), inner * 2 - 12, 24, 14), bold: true, anchor: 'middle' }))
  const legendLeft = MARGIN + 290
  options.doughnutLabels.forEach((label, index) => {
    const y = 432 + index * 32
    const color = colors[index % colors.length] ?? COLOR_POSITIVE
    parts.push(`<rect x="${round(legendLeft)}" y="${round(y - 16)}" width="16" height="16" rx="3" fill="${color}"/>`)
    const text = truncateToWidth(label, 360, 18)
    parts.push(textElement(legendLeft + 24, round(y - 1), text, { size: 18 }))
    parts.push(textElement(RIGHT, round(y - 1), formatValue(finite(options.doughnutValues[index]), 2), { size: 18, anchor: 'end' }))
  })

  const description = [`柱状+环形组合图：${options.title}`, options.note ?? ''].filter(Boolean).join('；')
  return svgDocument(options.title, description, parts.join(''))
}

/* ---------------- 报告图表 → SVG ---------------- */

/** 按 ReportChart 的类型/方向分派到对应生成器，保持报告数据口径不变。 */
export function chartSvg(chart: ReportChart, renderOptions: { hideTitle?: boolean } = {}): string {
  /* 报告图表直接迁移自网站「项目概览」页的小图（白底版），见 web-charts.ts；
     其它图表（如测试用的通用图）仍走旧版生成器。 */
  const webChart = webChartSvg(chart, renderOptions)
  if (webChart) return webChart
  return legacyChartSvg(chart, renderOptions)
}

/** 旧版通用图表生成入口（保留给单元测试与特殊场景）。 */
export function legacyChartSvg(chart: ReportChart, renderOptions: { hideTitle?: boolean } = {}): string {
  const title = renderOptions.hideTitle ? '' : chart.title
  if (chart.kind === 'doughnut') {
    return doughnutChartSvg({
      title,
      unit: chart.unit,
      labels: chart.labels,
      values: chart.values,
      centerValue: chart.center?.value ?? '',
      centerLabel: chart.center?.label ?? '',
      note: chart.note,
      colors: chart.colors,
      shares: chart.shares,
      decimals: chart.decimals,
      excluded: chart.excluded,
      labelHeader: chart.labelHeader,
    })
  }
  if (chart.kind === 'combo' && chart.combo === 'bar-line') {
    return comboBarLineSvg({
      title,
      unit: chart.unit,
      lineUnit: chart.lineUnit ?? chart.unit,
      labels: chart.labels,
      values: chart.values,
      barColor: chart.barColor,
      series: (chart.series ?? []).map(item => ({ label: item.label, values: item.values, color: item.color ?? '#4ad6b0' })),
      decimals: chart.decimals,
      note: chart.note,
    })
  }
  if (chart.kind === 'combo' && chart.combo === 'bar-doughnut') {
    return comboBarDoughnutSvg({
      title,
      unit: chart.unit,
      labels: chart.labels,
      values: chart.values,
      barColor: chart.barColor,
      decimals: chart.decimals,
      doughnutTitle: chart.doughnut?.title ?? '',
      doughnutUnit: chart.doughnut?.unit ?? '',
      doughnutLabels: chart.doughnut?.labels ?? [],
      doughnutValues: chart.doughnut?.values ?? [],
      colors: chart.doughnut?.colors,
      note: chart.note,
    })
  }
  if (chart.kind === 'line') {
    return lineChartSvg({
      title,
      unit: chart.unit,
      labels: chart.labels,
      series: chart.series ?? [{ label: chart.title, values: chart.values }],
      decimals: chart.decimals,
      note: chart.note,
    })
  }
  const barOptions: BarChartSvgOptions = {
    title,
    unit: chart.unit,
    labels: chart.labels,
    values: chart.values,
    decimals: chart.decimals,
    note: chart.note,
    barColors: chart.barColors,
    annotation: chart.annotation,
  }
  return chart.direction === 'vertical' ? columnChartSvg(barOptions) : horizontalBarChartSvg(barOptions)
}