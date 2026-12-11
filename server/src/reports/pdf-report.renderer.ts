import PDFDocument from 'pdfkit'
import { Logger } from '@nestjs/common'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ReportSnapshot } from '@carbonledger/shared'
import {
  buildReportData,
  formatNumber,
  percentText,
  PROJECT_TABLE_HEADERS,
  REPORT_CHART_COLORS,
  SECTION_TITLES,
  type ReportChart,
  type ReportMetadata,
  type ReportTable,
} from './report-data'
import sharp from 'sharp'
import { reportImagePng } from './report-image'
import { chartSvg } from './chart-svg'

const COLOR_TEXT = '#1F3A57'
const COLOR_MUTED = '#5A7189'
const COLOR_LINE = '#B8CCE0'
const COLOR_HEADER_FILL = '#E8F1F8'
const COLOR_SUMMARY_FILL = '#F4F8FC'
const COLOR_BAR = REPORT_CHART_COLORS.positive
const COLOR_BAR_NEGATIVE = REPORT_CHART_COLORS.negative
const COLOR_BAR_TRACK = '#EDF3FA'

/**
 * PDF 报告与 Word/Excel 共用同一套报告数据，章节标题与模板逐字一致：
 * 封面 → 声明与签署 → 1. 项目概况 → 2.建筑碳排放与成本计算（2.1~2.4）→
 * 3.数据汇总 → 碳排放分析图（环形 + 条形）→ 成本分析图（柱状 + 环形）。
 * 图表用 PDFKit 矢量绘制：环形图用外弧/内弧扇区拼环，柱状/条形图以零线为基准区分正负。
 */
export class PdfReportRenderer {
  private readonly logger = new Logger(PdfReportRenderer.name)
  private pdfFontPath = ''

  async render(snapshot: ReportSnapshot, metadata: ReportMetadata = {}): Promise<Buffer> {
    const data = this.normalizeGlyphs(buildReportData(snapshot, metadata))
    const document = new PDFDocument({
      size: 'A4',
      margins: { top: 56, bottom: 60, left: 48, right: 48 },
      bufferPages: true,
      info: { Title: data.cover.title, Author: data.cover.compilingOrganization },
    })
    /* 手动排版：关闭 PDFKit 的自动分页，分页完全由页高判断控制。 */
    this.manualLayout(document)
    if (this.applyCjkFont(document)) {
      this.logger.log(`PDF 中文字体：${this.pdfFontPath}`)
    } else {
      this.logger.warn('未找到可用的中文字体，PDF 中的中文可能无法正确显示')
    }

    const chunks: Buffer[] = []
    document.on('data', chunk => chunks.push(Buffer.from(chunk)))
    const completed = new Promise<Buffer>((resolve, reject) => {
      document.on('end', () => resolve(Buffer.concat(chunks)))
      document.on('error', reject)
    })

    const imagePng = await reportImagePng(snapshot.project.modelImage)

    this.cover(document, data)
    document.addPage()
    this.declaration(document, data, imagePng)
    document.addPage()

    this.sectionTitle(document, SECTION_TITLES.overview)
    this.keyValueTable(document, data.projectRows)

    this.sectionTitle(document, SECTION_TITLES.calculation)
    for (const stage of data.stages) {
      /* 标题至少和表头、两行数据同页，避免出现“2.4 回收利用”孤零零落在页尾 */
      this.ensureSpace(document, 90)
      this.subTitle(document, stage.heading)
      this.table(document, stage.table, stage.table.headers.length > 8 ? 7.2 : 8)
    }

    this.sectionTitle(document, SECTION_TITLES.summary)
    this.table(document, data.summary, 8)

    this.sectionTitle(document, SECTION_TITLES.indicators)
    this.table(document, data.indicators, 6.5)

    /* 分析页四张图：排放构成（环形）→ 各阶段排放与回收减碳（条形）→ 阶段成本对比（柱状）→ 成本构成（环形）。 */
    await this.chartSection(document, SECTION_TITLES.emissionChart, data.charts.emission)
    await this.chartSection(document, SECTION_TITLES.costChart, data.charts.cost)

    this.decoratePages(document, data.cover.title)
    document.end()
    return completed
  }

  /**
   * Noto Sans CJK 不含拉丁下标数字（U+2080–2089），直接输出会变成方框。
   * PDF 里统一下标降级为普通数字：tCO2e。
   */
  private normalizeGlyphs<T>(value: T): T {
    if (typeof value === 'string') {
      return value.replace(/[\u2080-\u2089]/g, char => String(char.charCodeAt(0) - 0x2080)) as unknown as T
    }
    if (Array.isArray(value)) return value.map(item => this.normalizeGlyphs(item)) as unknown as T
    if (value && typeof value === 'object') {
      const result: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) result[key] = this.normalizeGlyphs(item)
      return result as T
    }
    return value
  }

  private cover(
    document: PDFKit.PDFDocument,
    data: ReturnType<typeof buildReportData>,
  ): void {
    const width = this.contentWidth(document)
    const left = document.page.margins.left
    /* 封面字段与模板一致：标题 + 报告编号、编制单位、委托单位、核算基准期、签发日期。 */
    document.fillColor(COLOR_TEXT).fontSize(22).text(data.cover.title, left, 150, { width, align: 'center' })
    document.moveDown(3)

    const coverRows: Array<[string, string]> = [
      ['报告编号', data.cover.reportNumber],
      ['编制单位', data.cover.compilingOrganization],
      ['委托单位', data.cover.commissioningOrganization],
      ['核算基准期', data.cover.baselinePeriod],
      ['签发日期', data.cover.issueDate],
    ]
    document.moveDown(1.2)
    for (const [label, value] of coverRows) {
      document.fontSize(11).fillColor(COLOR_MUTED).text(`${label}：${value}`, { width, align: 'center' })
      document.moveDown(0.25)
    }
  }

  private declaration(document: PDFKit.PDFDocument, data: ReturnType<typeof buildReportData>, imagePng: Buffer | null): void {
    this.sectionTitle(document, SECTION_TITLES.declaration)
    for (const line of data.declaration) this.bulletParagraph(document, line)
    document.moveDown(0.8)
    document.fontSize(10.5).fillColor(COLOR_TEXT).text(
      `编制人：${data.cover.compiler}          审核人：${data.cover.reviewer}          批准人：${data.cover.approver}`,
      { width: this.contentWidth(document) },
    )
    this.projectImageBox(document, imagePng)
  }

  /**
   * 项目图片框：细黑边框的方框（模板 12.10 版：图片放在「声明与签署」之后）；
   * 没有图片时在框内居中显示「项目图片位置」。
   */
  private projectImageBox(document: PDFKit.PDFDocument, imagePng: Buffer | null): void {
    const left = document.page.margins.left
    const width = this.contentWidth(document)
    const top = document.y + 16
    const bottomLimit = this.printableBottom(document) - 10
    const height = Math.min(300, bottomLimit - top)
    if (height < 120) {
      document.addPage()
      this.sectionTitle(document, SECTION_TITLES.declaration)
      this.projectImageBox(document, imagePng)
      return
    }
    document.lineWidth(0.8).strokeColor('#000000').rect(left, top, width, height).stroke()
    if (imagePng) {
      const maxWidth = width - 24
      const maxHeight = height - 24
      let imageWidth = maxWidth
      let imageHeight = imageWidth * 0.66
      if (imageHeight > maxHeight) {
        imageHeight = maxHeight
        imageWidth = imageHeight / 0.66
      }
      document.image(imagePng, left + (width - imageWidth) / 2, top + (height - imageHeight) / 2, {
        fit: [imageWidth, imageHeight],
      })
    } else {
      document.fillColor('#B07A00').fontSize(12)
        .text('项目图片位置', left, top + height / 2 - 8, { width, align: 'center' })
    }
    document.y = top + height
  }

  /**
   * 项目符号条目：PDFKit 把「• 一整句」当两个词，长句的首词放不下时会把「•」单独留在上一行。
   * 这里把符号与正文分开排版——符号固定悬挂在实际缩进位，正文单独成段两端对齐。
   */
  private bulletParagraph(document: PDFKit.PDFDocument, text: string): void {
    const left = document.page.margins.left
    const width = this.contentWidth(document)
    const indent = 14
    const top = document.y
    document.fontSize(10.5).fillColor(COLOR_TEXT)
    document.text('•', left, top, { width: indent, lineBreak: false })
    /* 不用两端对齐：声明里含「GB/T 51366-2019」这类含半角空格的编号，PDFKit 的 justify 会把该空格拉成一个大洞。 */
    document.text(text, left + indent, top, { width: width - indent, lineGap: 4, align: 'left' })
    document.moveDown(0.35)
  }

  private sectionTitle(document: PDFKit.PDFDocument, text: string): void {
    document.moveDown(0.9)
    document.fontSize(15).fillColor(COLOR_TEXT).text(text, { width: this.contentWidth(document) })
    document.moveDown(0.4)
  }

  private subTitle(document: PDFKit.PDFDocument, text: string): void {
    document.moveDown(0.6)
    document.fontSize(11.5).fillColor(COLOR_TEXT).text(text, { width: this.contentWidth(document) })
    document.moveDown(0.3)
  }

  private keyValueTable(document: PDFKit.PDFDocument, rows: Array<[string, string]>): void {
    const table: ReportTable = {
      headers: [...PROJECT_TABLE_HEADERS],
      rows: rows.map(row => [row[0], row[1]]),
      widths: [2400, 7238],
      numeric: [],
      formats: ['@', '@'],
    }
    this.table(document, table, 9)
  }

  /** 关闭 PDFKit 的自动分页：所有分页由本渲染器按行高判断。 */
  private manualLayout(document: PDFKit.PDFDocument): void {
    document.page.margins.bottom = 0
  }

  /** 新增一页并恢复手动排版状态。 */
  private newPage(document: PDFKit.PDFDocument): void {
    document.addPage()
    this.manualLayout(document)
    document.y = document.page.margins.top
  }

  /** 剩余空间不足时换页（用于标题与表格的粘连控制）。 */
  private ensureSpace(document: PDFKit.PDFDocument, needed: number): void {
    if (document.y + needed > this.printableBottom(document)) this.newPage(document)
  }

  /** 正文可绘制下边界（页高 - 下边距 60）。 */
  private printableBottom(document: PDFKit.PDFDocument): number {
    return document.page.height - 60
  }

  /** 绘制表格：表头重复、自动换行、跨页拆行。 */
  private table(document: PDFKit.PDFDocument, table: ReportTable, fontSize: number): void {
    this.drawTable(document, table, fontSize)
  }

  private drawTable(document: PDFKit.PDFDocument, table: ReportTable, fontSize: number): void {
    const left = document.page.margins.left
    const available = this.contentWidth(document)
    const columns = table.headers.length
    const ratios = table.widths.slice(0, columns)
    const ratioSum = ratios.reduce((sum, value) => sum + value, 0) || 1
    const widths = ratios.map(value => available * value / ratioSum)
    const padding = 3
    const bottom = this.printableBottom(document)

    document.fontSize(fontSize)
    const rowHeight = (cells: string[]): number => {
      const heights = cells.map((cell, index) => document.heightOfString(String(cell ?? ''), {
        width: Math.max(12, widths[index] - padding * 2),
      }) + padding * 2)
      return Math.max(15, ...heights)
    }

    const drawRow = (cells: string[], height: number, style: 'header' | 'body' | 'summary', y: number): void => {
      let x = left
      const fill = style === 'header' ? COLOR_HEADER_FILL : style === 'summary' ? COLOR_SUMMARY_FILL : '#FFFFFF'
      for (let index = 0; index < columns; index += 1) {
        document.rect(x, y, widths[index], height).fillAndStroke(fill, COLOR_LINE)
        const align = style === 'header' ? 'center' : table.numeric.includes(index) ? 'right' : 'left'
        document.fillColor(COLOR_TEXT).fontSize(fontSize).text(
          String(cells[index] ?? ''),
          x + padding,
          y + padding,
          { width: Math.max(10, widths[index] - padding * 2), align },
        )
        x += widths[index]
      }
      document.y = y + height
    }

    let y = document.y
    const headerHeight = rowHeight(table.headers)
    if (y + headerHeight > bottom) {
      this.newPage(document)
      y = document.y
    }
    drawRow(table.headers, headerHeight, 'header', y)

    table.rows.forEach((row, rowIndex) => {
      const isSummary = Boolean(table.summaryRow) && rowIndex === table.rows.length - 1
      const height = rowHeight(row)
      y = document.y
      if (y + height > bottom) {
        this.newPage(document)
        y = document.y
        drawRow(table.headers, rowHeight(table.headers), 'header', y)
        y = document.y
      }
      drawRow(row, height, isSummary ? 'summary' : 'body', y)
    })
    document.x = left
    document.y += 6
  }

  /* ---------------- 分析页图表 ---------------- */

  /** 图表小节：小节标题 + 依次绘制各图；整图不跨页，换页后重复小节标题。 */
  private async chartSection(document: PDFKit.PDFDocument, title: string, charts: ReportChart[]): Promise<void> {
    if (charts.length === 0) return
    /* 小节标题必须与第一张图同页：剩余空间不足时先换页，避免标题孤零零留在页尾。 */
    const titleHeight = 34
    if (document.y + titleHeight + this.chartHeight(charts[0]) > this.printableBottom(document)) {
      this.newPage(document)
    }
    this.sectionTitle(document, title)
    for (const chart of charts) {
      this.ensureChartSpace(document, this.chartHeight(chart), title)
      if (chart.kind === 'combo') await this.drawComboChart(document, chart)
      else if (chart.kind === 'doughnut') this.drawDoughnut(document, chart)
      else if (chart.kind === 'line') this.drawLineChart(document, chart)
      else this.drawBarChart(document, chart)
      this.drawChartCaption(document, chart)
    }
  }

  /**
   * 组合图（柱状+折线 / 柱状+环形）：与 Word 用同一张 SVG 栅格化成 PNG 再嵌入，
   * 避免 PDF 端再维护一套组合布局；白底、网页配色。
   */
  private async drawComboChart(document: PDFKit.PDFDocument, chart: ReportChart): Promise<void> {
    const left = document.page.margins.left
    const width = this.contentWidth(document)
    const png = await sharp(Buffer.from(chartSvg(chart, { hideTitle: true }), 'utf8'))
      .flatten({ background: '#FFFFFF' })
      .png()
      .toBuffer()
    const height = width * (620 / 1200)
    document.image(png, left, document.y + 4, { fit: [width, height] })
    document.y += height + 8
  }

  /** 图表块高度估算（含图注与注释）：放不下时整块换页，避免图形被页边界截断。 */
  private chartHeight(chart: ReportChart): number {
    if (chart.kind === 'combo') return 280
    if (chart.kind === 'doughnut') return 172
    /* 折线图带图例、网格与两行分类名，高度与横向条形图接近但略高。 */
    if (chart.kind === 'line') return 186
    return chart.direction === 'vertical' ? 200 : 142
  }

  private ensureChartSpace(document: PDFKit.PDFDocument, height: number, sectionTitle: string): void {
    if (document.y + height <= this.printableBottom(document)) return
    this.newPage(document)
    /* 续页重复小节标题：读者不翻回上一页也知道当前图属于哪一节。 */
    this.sectionTitle(document, sectionTitle)
  }

  private drawChartCaption(document: PDFKit.PDFDocument, chart: ReportChart): void {
    const left = document.page.margins.left
    const width = this.contentWidth(document)
    /* 图题在图下，注释在图题下（与 Word 报告一致）。 */
    document.fontSize(9).fillColor(COLOR_MUTED).text(chart.caption, left, document.y, { width, align: 'center' })
    document.moveDown(0.2)
    if (chart.note) {
      document.fontSize(7.5).fillColor(COLOR_MUTED).text(`注：${chart.note}`, left, document.y, { width })
      document.moveDown(0.45)
    } else {
      document.moveDown(0.3)
    }
  }

  /** 环形图：三阶段同色系扇区 + 中心汇总 + 右侧图例（回收项灰显并标注「不计入」）。 */
  private drawDoughnut(document: PDFKit.PDFDocument, chart: ReportChart): void {
    const left = document.page.margins.left
    const available = this.contentWidth(document)
    const top = document.y + 4
    const outer = 54
    const inner = 31
    const cx = left + outer + 10
    const cy = top + outer
    const total = chart.values.reduce((sum, value) => sum + Math.max(0, value), 0) || 1

    let angle = -90
    chart.values.forEach((value, index) => {
      const sweep = Math.max(0, value) / total * 360
      const color = chart.colors?.[index] ?? REPORT_CHART_COLORS.slices[index % REPORT_CHART_COLORS.slices.length]
      if (sweep > 0) this.ringSector(document, cx, cy, outer, inner, angle, angle + sweep, color)
      angle += sweep
    })

    /* 中心文案：三阶段合计值与单位。 */
    if (chart.center) {
      document.fillColor(COLOR_TEXT).fontSize(11)
        .text(chart.center.value, cx - inner, cy - 12, { width: inner * 2, align: 'center', lineBreak: false })
      document.fontSize(6.5).fillColor(COLOR_MUTED)
        .text(chart.center.label, cx - inner, cy + 2, { width: inner * 2, align: 'center', lineBreak: false })
    }

    /* 右侧图例：阶段 / 数值 / 占比；回收项用灰色并标注「不计入」。 */
    const legendX = left + outer * 2 + 46
    const right = left + available
    const rowHeight = 19
    let lineY = top + 2
    const legendRow = (label: string, value: string, note: string, color: string): void => {
      document.rect(legendX, lineY + 4, 8, 8).fill(color)
      document.fillColor(COLOR_TEXT).fontSize(8).text(label, legendX + 13, lineY, { width: 100, lineBreak: false })
      document.fillColor(COLOR_TEXT).fontSize(8).text(value, legendX + 116, lineY, { width: 145, align: 'right', lineBreak: false })
      document.fillColor(COLOR_MUTED).fontSize(8).text(note, right - 46, lineY, { width: 46, align: 'right', lineBreak: false })
      lineY += rowHeight
    }
    chart.labels.forEach((label, index) => {
      const color = chart.colors?.[index] ?? REPORT_CHART_COLORS.slices[index % REPORT_CHART_COLORS.slices.length]
      const share = chart.shares ? `${percentText(chart.shares[index])}%` : ''
      legendRow(label, `${formatNumber(chart.values[index], chart.decimals)} ${chart.unit}`, share, color)
    })
    if (chart.excluded) {
      legendRow(
        chart.excluded.label,
        `${formatNumber(chart.excluded.value, chart.decimals)} ${chart.unit}`,
        chart.excluded.note,
        REPORT_CHART_COLORS.excluded,
      )
    }

    document.x = left
    document.y = Math.max(cy + outer + 6, lineY) + 2
  }

  /**
   * 环形扇区：外弧 → 内弧回扫 → 闭合填充（PDF 坐标 y 向下，角度 0 为 3 点方向、顺时针递增）。
   * PDFKit 没有现成的圆环原语，用折线近似圆弧拼出扇区，中心留白形成环形。
   */
  private ringSector(
    document: PDFKit.PDFDocument,
    cx: number,
    cy: number,
    outer: number,
    inner: number,
    startDeg: number,
    endDeg: number,
    color: string,
  ): void {
    const steps = Math.max(2, Math.ceil((endDeg - startDeg) / 2))
    const radians = (deg: number) => (deg * Math.PI) / 180
    const point = (radius: number, deg: number) =>
      `${(cx + radius * Math.cos(radians(deg))).toFixed(2)} ${(cy + radius * Math.sin(radians(deg))).toFixed(2)}`
    const path = [`M ${point(outer, startDeg)}`]
    for (let step = 1; step <= steps; step += 1) {
      path.push(`L ${point(outer, startDeg + (endDeg - startDeg) * step / steps)}`)
    }
    path.push(`L ${point(inner, endDeg)}`)
    for (let step = steps - 1; step >= 0; step -= 1) {
      path.push(`L ${point(inner, startDeg + (endDeg - startDeg) * step / steps)}`)
    }
    path.push('Z')
    document.path(path.join(' ')).fill(color)
  }

  /** 柱状/条形图：横向用于阶段排放（含负的回收减碳），纵向用于阶段成本（零线上下）。 */
  /**
   * 折线图：多系列（如市场价 / 成交价），白底、横向网格、图例在左上，
   * 只给第一条系列标数值，避免两条线的标签互相压住。
   */
  private drawLineChart(document: PDFKit.PDFDocument, chart: ReportChart): void {
    const left = document.page.margins.left
    const available = this.contentWidth(document)
    const height = 104
    const top = document.y + 6
    const plotLeft = left + 46
    const plotRight = left + available - 8
    /* 图例占顶部一行，绘图区从图例下方开始，避免首点数值标签压住图例。 */
    const plotTop = top + 36
    const plotBottom = plotTop + height
    /* 没有数据点时只画一行占位说明，避免坐标计算出 NaN。 */
    if (chart.labels.length === 0) {
      document.fillColor(COLOR_MUTED).fontSize(8.5).text('暂无数据', left, top + 40, { width: available, align: 'center' })
      document.y = top + 60
      return
    }
    const series = (chart.series ?? [{ label: chart.title, values: chart.values }]).map((item, index) => ({
      ...item,
      color: item.color ?? REPORT_CHART_COLORS.series[index % REPORT_CHART_COLORS.series.length],
      values: chart.labels.map((_, point) => Number(item.values[point]) || 0),
    }))
    const allValues = series.flatMap(item => item.values)
    const maxValue = Math.max(...allValues, 0)
    const minValue = Math.min(...allValues, 0)
    const span = maxValue - minValue || 1
    const count = Math.max(1, chart.labels.length)
    const step = chart.labels.length > 1 ? (plotRight - plotLeft) / (chart.labels.length - 1) : 0
    const xOf = (index: number) => plotLeft + step * index
    const yOf = (value: number) => plotTop + (1 - (value - minValue) / span) * height

    /* 横向网格：4 条刻度线。 */
    const ticks = 4
    for (let index = 0; index <= ticks; index += 1) {
      const tickValue = maxValue - span * (index / ticks)
      const y = yOf(tickValue)
      document.moveTo(plotLeft, y).lineTo(plotRight, y).lineWidth(0.5).strokeColor(COLOR_LINE).stroke()
      document.fillColor(COLOR_MUTED).fontSize(6.5)
        .text(this.formatAxisValue(tickValue, chart.decimals), left, y - 4, { width: 40, align: 'right', lineBreak: false })
    }

    /* 图例：左上角一行小方块 + 系列名。 */
    let legendX = left
    for (const item of series) {
      document.rect(legendX, top, 7, 7).fill(item.color)
      document.fillColor(COLOR_MUTED).fontSize(7.5).text(`${item.label}（${chart.unit}）`, legendX + 11, top - 1, { lineBreak: false })
      legendX += 11 + `${item.label}（${chart.unit}）`.length * 7.6 + 14
    }

    for (const item of series) {
      document.moveTo(xOf(0), yOf(item.values[0]))
      item.values.forEach((value, index) => {
        if (index > 0) document.lineTo(xOf(index), yOf(value))
      })
      document.lineWidth(1.4).strokeColor(item.color).stroke()
      item.values.forEach((value, index) => {
        document.circle(xOf(index), yOf(value), 2.2).fill(item.color)
      })
    }

    /* 数值标签只标第一条系列；首末点贴边对齐，避免超出绘图区或压住端点。 */
    const primary = series[0]
    if (primary) {
      primary.values.forEach((value, index) => {
        const last = primary.values.length - 1
        /* 首点向右、末点向左偏出 8pt，避免压住纵轴刻度与画布边缘。 */
        const start = index === 0 ? xOf(index) + 8 : index === last ? xOf(index) - 40 : xOf(index) - 16
        const align = index === 0 ? 'left' : index === last ? 'right' : 'center'
        document.fillColor(COLOR_TEXT).fontSize(7.5).text(this.formatAxisValue(value, chart.decimals), start, yOf(value) - 13, { width: 32, align, lineBreak: false })
      })
    }

    /* 分类名：等距排布，超宽截断。 */
    const slot = Math.max(60, (plotRight - plotLeft) / count)
    chart.labels.forEach((label, index) => {
      document.fillColor(COLOR_MUTED).fontSize(7).text(label, xOf(index) - slot / 2, plotBottom + 6, { width: slot, align: 'center', lineBreak: false })
    })

    document.y = plotBottom + 20
  }

  /** 轴/数值标签统一格式：整数不带小数尾巴，小数保留指定位数。 */
  private formatAxisValue(value: number, decimals: number): string {
    const digits = Number.isInteger(value) ? 0 : Math.min(decimals, 2)
    return value.toFixed(digits)
  }

  private drawBarChart(document: PDFKit.PDFDocument, chart: ReportChart): void {
    if (chart.direction === 'vertical') this.drawColumnChart(document, chart)
    else this.drawHorizontalBarChart(document, chart)
  }

  /** 横向条形图：以零线为基准，正值向右、负值（回收减碳）向左。 */
  private drawHorizontalBarChart(document: PDFKit.PDFDocument, chart: ReportChart): void {
    const left = document.page.margins.left
    const available = this.contentWidth(document)
    const rowHeight = 22
    const labelWidth = 96
    const valueWidth = 82
    const gap = 14
    const barArea = available - labelWidth - valueWidth - gap
    const maxPositive = Math.max(0, ...chart.values)
    const maxNegative = Math.max(0, ...chart.values.map(value => Math.max(0, -value)))
    const span = maxPositive + maxNegative || 1
    const scale = barArea / span
    /* 零线位置：负值区（回收减碳）占条形区左侧 maxNegative 比例，正值从零线向右生长。 */
    const zeroX = left + labelWidth + maxNegative * scale
    const top = document.y + 4

    chart.values.forEach((value, index) => {
      const y = top + index * rowHeight
      document.fontSize(8.5).fillColor(COLOR_TEXT)
        .text(chart.labels[index] ?? '', left, y + 4, { width: labelWidth - 8, lineBreak: false })
      document.rect(left + labelWidth, y + 6, barArea, 9).fill(COLOR_BAR_TRACK)
      const bar = Math.abs(value) * scale
      if (bar > 0.5) {
        document.rect(value >= 0 ? zeroX : zeroX - bar, y + 6, bar, 9).fill(value < 0 ? COLOR_BAR_NEGATIVE : COLOR_BAR)
      }
      document.fillColor(COLOR_TEXT).fontSize(8.5).text(
        formatNumber(value, chart.decimals),
        left + labelWidth + barArea + 4,
        y + 4,
        { width: valueWidth, align: 'right', lineBreak: false },
      )
    })
    /* 零线：正负值都从这里起算，回收减碳在左侧。 */
    document.moveTo(zeroX, top + 2).lineTo(zeroX, top + chart.values.length * rowHeight + 2)
      .lineWidth(0.6).strokeColor(COLOR_LINE).stroke()
    document.x = left
    document.y = top + chart.values.length * rowHeight + 4
  }

  /** 纵向柱状图（阶段成本）：零线以上为正成本，以下为回收残值抵扣。 */
  private drawColumnChart(document: PDFKit.PDFDocument, chart: ReportChart): void {
    const left = document.page.margins.left
    const available = this.contentWidth(document)
    const top = document.y + 18
    const plotHeight = 104
    const bottom = top + plotHeight
    const step = available / chart.values.length
    const maxPositive = Math.max(0, ...chart.values)
    const maxNegative = Math.max(0, ...chart.values.map(value => Math.max(0, -value)))
    const span = maxPositive + maxNegative || 1
    const zeroY = top + plotHeight * maxPositive / span
    const barWidth = Math.min(54, step * 0.42)

    chart.values.forEach((value, index) => {
      const centerX = left + step * (index + 0.5)
      const bar = Math.abs(value) / span * plotHeight
      if (bar > 0.5) {
        /* 支持按柱指定颜色（项目碳排放总览沿用网页四阶段配色）。 */
        const color = value < 0 ? COLOR_BAR_NEGATIVE : (chart.barColors?.[index] ?? COLOR_BAR)
        document.rect(centerX - barWidth / 2, value >= 0 ? zeroY - bar : zeroY, barWidth, bar).fill(color)
      }
      document.fillColor(COLOR_TEXT).fontSize(8).text(
        formatNumber(value, chart.decimals),
        centerX - step / 2,
        value >= 0 ? zeroY - bar - 12 : zeroY + bar + 3,
        { width: step, align: 'center', lineBreak: false },
      )
      document.fillColor(COLOR_TEXT).fontSize(8)
        .text(chart.labels[index] ?? '', centerX - step / 2, bottom + 16, { width: step, align: 'center', lineBreak: false })
    })

    /* 零线是正负成本的分界：回收残值在零线下方，与前端分析页一致。 */
    document.moveTo(left, zeroY).lineTo(left + available, zeroY).lineWidth(0.6).strokeColor(COLOR_LINE).stroke()
    document.x = left
    document.y = bottom + 30
  }

  /** 页眉（第 2 页起）与页脚页码。 */
  private decoratePages(document: PDFKit.PDFDocument, title: string): void {
    const range = document.bufferedPageRange()
    for (let index = 0; index < range.count; index += 1) {
      document.switchToPage(range.start + index)
      const pageWidth = document.page.width
      const left = document.page.margins.left
      const width = pageWidth - left - document.page.margins.right
      if (index > 0) {
        document.fontSize(8).fillColor(COLOR_MUTED)
          .text(title, left, document.page.margins.top - 26, { width, align: 'right', lineBreak: false })
        document.moveTo(left, document.page.margins.top - 14).lineTo(left + width, document.page.margins.top - 14)
          .lineWidth(0.5).strokeColor(COLOR_LINE).stroke()
      }
      document.fontSize(8).fillColor(COLOR_MUTED).text(
        `第 ${index + 1} 页 / 共 ${range.count} 页`,
        left,
        document.page.height - 60 + 18,
        { width, align: 'center', lineBreak: false },
      )
    }
  }

  private contentWidth(document: PDFKit.PDFDocument): number {
    return document.page.width - document.page.margins.left - document.page.margins.right
  }

  private applyCjkFont(document: PDFKit.PDFDocument): boolean {
    /* PDFKit 的第二个参数是字体在字体集合里的 PostScript 名，不是显示用的家族名。
       之前传 "Noto Sans CJK SC" 这类家族名，fontkit 查不到就直接回退 Helvetica，中文全部丢失。 */
    const candidates: Array<{ path: string; postscript?: string }> = [
      { path: join(process.cwd(), 'assets', 'fonts', 'NotoSansSC-Regular.otf') },
      { path: '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', postscript: 'NotoSansCJKsc-Regular' },
      { path: '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc', postscript: 'NotoSansCJKsc-Regular' },
      { path: '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', postscript: 'WenQuanYiZenHei' },
      { path: '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', postscript: 'WenQuanYiMicroHei' },
      { path: '/usr/share/fonts/truetype/arphic/uming.ttc', postscript: 'ARPLUMingCN' },
      { path: 'C:\\Windows\\Fonts\\msyh.ttc', postscript: 'MicrosoftYaHei' },
      { path: 'C:\\Windows\\Fonts\\simhei.ttf' },
      { path: 'C:\\Windows\\Fonts\\simsun.ttc', postscript: 'SimSun' },
    ]
    const override = process.env.PDF_CJK_FONT
    if (override) candidates.unshift({ path: override, postscript: process.env.PDF_CJK_FONT_NAME || undefined })

    for (const candidate of candidates) {
      if (!existsSync(candidate.path)) continue
      try {
        if (candidate.postscript) document.font(candidate.path, candidate.postscript)
        else document.font(candidate.path)
        this.pdfFontPath = candidate.path
        return true
      } catch {
        // 尝试下一个候选字体
      }
    }
    return false
  }
}