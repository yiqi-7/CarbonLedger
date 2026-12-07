import PDFDocument from 'pdfkit'
import { Logger } from '@nestjs/common'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ReportSnapshot } from '@carbonledger/shared'
import { buildReportData, PROJECT_TABLE_HEADERS, SECTION_TITLES, type ReportMetadata, type ReportTable } from './report-data'
import { reportImagePng } from './report-image'

const COLOR_TEXT = '#1F3A57'
const COLOR_MUTED = '#5A7189'
const COLOR_LINE = '#B8CCE0'
const COLOR_HEADER_FILL = '#E8F1F8'
const COLOR_SUMMARY_FILL = '#F4F8FC'
const COLOR_BAR = '#4A90D9'
const COLOR_BAR_NEGATIVE = '#2F9B80'

/**
 * PDF 报告与 Word/Excel 共用同一套报告数据，章节标题与模板逐字一致：
 * 封面 → 声明与签署 → 1. 项目概况 → 2.建筑碳排放与成本计算（2.1~2.4）→
 * 3.数据汇总 → 碳排放分析图 / 成本分析图。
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

    this.cover(document, data, imagePng)
    document.addPage()
    this.declaration(document, data)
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
    this.table(document, data.summary, 7.6)

    this.chart(document, SECTION_TITLES.emissionChart, data.chartLabels, data.chartEmission)
    this.chart(document, SECTION_TITLES.costChart, data.chartLabels, data.chartCost)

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
    imagePng: Buffer | null,
  ): void {
    const width = this.contentWidth(document)
    const left = document.page.margins.left
    /* 封面字段与模板一致：标题 + 报告编号、编制单位、委托单位、核算基准期、签发日期。 */
    document.fillColor(COLOR_TEXT).fontSize(22).text(data.cover.title, left, 150, { width, align: 'center' })

    if (imagePng) {
      const top = document.y + 36
      const imageWidth = Math.min(width * 0.62, 320)
      const height = Math.min(200, imageWidth * 0.62)
      document.image(imagePng, left + (width - imageWidth) / 2, top, { fit: [imageWidth, height] })
      document.y = top + height + 16
    } else {
      document.moveDown(3)
    }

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

  private declaration(document: PDFKit.PDFDocument, data: ReturnType<typeof buildReportData>): void {
    this.sectionTitle(document, SECTION_TITLES.declaration)
    for (const line of data.declaration) this.bulletParagraph(document, line)
    document.moveDown(0.8)
    document.fontSize(10.5).fillColor(COLOR_TEXT).text(
      `编制人：${data.cover.compiler}          审核人：${data.cover.reviewer}          批准人：${data.cover.approver}`,
      { width: this.contentWidth(document) },
    )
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
    document.text(text, left + indent, top, { width: width - indent, lineGap: 4, align: 'justify' })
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

  /** 横向条形图：正值蓝色、负值（回收减碳）绿色。 */
  private chart(document: PDFKit.PDFDocument, title: string, labels: string[], values: number[]): void {
    this.drawChart(document, title, labels, values)
  }

  private drawChart(document: PDFKit.PDFDocument, title: string, labels: string[], values: number[]): void {
    const left = document.page.margins.left
    const available = this.contentWidth(document)
    const bottom = this.printableBottom(document)
    const rowHeight = 20
    const labelWidth = 86
    const valueWidth = 66
    const barWidth = available - labelWidth - valueWidth - 12
    const maxValue = Math.max(...values.map(value => Math.abs(value)), 1)

    document.moveDown(0.6)
    if (document.y + 24 + values.length * rowHeight > bottom) this.newPage(document)
    document.fontSize(11.5).fillColor(COLOR_TEXT).text(title, { width: available })
    document.moveDown(0.35)

    const baseY = document.y
    values.forEach((value, index) => {
      const y = baseY + index * rowHeight
      if (y + rowHeight > bottom) return
      const ratio = Math.min(Math.abs(value) / maxValue, 1)
      const width = Math.max(2, barWidth * ratio)
      document.fontSize(8.5).fillColor(COLOR_TEXT).text(labels[index] ?? '', left, y + 4, { width: labelWidth - 6 })
      document.rect(left + labelWidth, y + 5, barWidth, 9).fill('#EDF3FA')
      document.rect(left + labelWidth, y + 5, width, 9).fill(value < 0 ? COLOR_BAR_NEGATIVE : COLOR_BAR)
      document.fillColor(COLOR_TEXT).fontSize(8.5).text(
        value.toFixed(3),
        left + labelWidth + barWidth + 6,
        y + 4,
        { width: valueWidth, align: 'right' },
      )
    })
    document.x = left
    document.y = baseY + values.length * rowHeight + 4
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