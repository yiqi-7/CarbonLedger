import ExcelJS from 'exceljs'
import type { ReportSnapshot } from '@carbonledger/shared'
import { CELL_PADDING, fitColumnWidths, wrappedLineCount } from './column-fit'
import {
  buildReportData,
  formatNumber,
  PROJECT_TABLE_HEADERS,
  SECTION_TITLES,
  type ReportChart,
  type ReportMetadata,
  type ReportTable,
} from './report-data'
import { reportImagePng } from './report-image'

const HEADER_FILL = 'FFE8F1F8'
const SUMMARY_FILL = 'FFF4F8FC'
const BORDER_COLOR = 'FFB8CCE0'
const TITLE_FONT: Partial<ExcelJS.Font> = { name: '微软雅黑', size: 14, bold: true, color: { argb: 'FF1F3A57' } }
const HEADER_FONT: Partial<ExcelJS.Font> = { name: '微软雅黑', size: 10, bold: true, color: { argb: 'FF1F3A57' } }
const BODY_FONT: Partial<ExcelJS.Font> = { name: '微软雅黑', size: 10, color: { argb: 'FF33475B' } }

/** 标题行（1）+ 表头行（1）：冻结这两行，纵向滚动时表头始终可见。 */
const FROZEN_ROWS = 2
/** 单行正文高度、换行后每行增量与行内边距（单位：pt）。 */
const MIN_ROW_HEIGHT = 20
const LINE_HEIGHT = 15
const ROW_PADDING = 5
const HEADER_ROW_HEIGHT = 32
const NOTE_ROW_HEIGHT = 28
/** 没有数值列的表（如项目概况）估算行高时使用。 */
const NO_NUMERIC: ReadonlySet<number> = new Set<number>()
/** ExcelJS 的内部默认列宽；显式声明工作表默认列宽后，估算值恰好为 9 的列也能按 9 渲染。 */
const DEFAULT_COLUMN_WIDTH = 9

function thinBorder(): Partial<ExcelJS.Borders> {
  const side: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: BORDER_COLOR } }
  return { top: side, left: side, bottom: side, right: side }
}

/** 模板小节标题转工作表名：去掉结尾冒号与首尾空白（Excel 工作表名不允许 [: \ / ? * []]）。 */
function sheetNameOf(heading: string): string {
  return heading.replace(/[：:]+$/, '').replace(/[\\/?*[\]]/g, '').trim()
}

/**
 * Excel 导出与 Word/PDF 使用同一套报告数据，工作表名与表头沿用模板写法：
 * 封面 → 1. 项目概况 → 2.1~2.4 四个阶段 → 3.分阶段汇总 → 4.指标，每个阶段一张工作表；
 * 末尾追加 3.1~3.4 四张图表数据表（ExcelJS 不支持原生图表部件，用数据表 + 图注说明代替）。
 */
export class ExcelReportRenderer {
  async render(snapshot: ReportSnapshot, metadata: ReportMetadata = {}): Promise<Buffer> {
    const data = buildReportData(snapshot, metadata)
    const workbook = new ExcelJS.Workbook()
    workbook.creator = '碳建智算平台'
    workbook.created = new Date()

    const imagePng = await reportImagePng(snapshot.project.modelImage)
    const cover = workbook.addWorksheet('封面')
    await this.fillCover(cover, data)
    /* 模板 12.10 版：项目图片放在「声明与签署」页的方框里，不放在封面。 */
    const declaration = workbook.addWorksheet(SECTION_TITLES.declaration)
    this.fillDeclaration(workbook, declaration, data, imagePng)

    const overview = workbook.addWorksheet(SECTION_TITLES.overview)
    this.writeKeyValueSheet(overview, SECTION_TITLES.overview, data.projectRows)

    /* 工作表名与标题行 = 模板小节标题去掉结尾冒号（Excel 工作表名不允许冒号）。 */
    data.stages.forEach(stage => {
      const title = sheetNameOf(stage.heading)
      const sheet = workbook.addWorksheet(title)
      this.writeTableSheet(sheet, title, stage.table)
    })

    const summary = workbook.addWorksheet(SECTION_TITLES.summary)
    this.writeTableSheet(summary, SECTION_TITLES.summary, data.summary)

    const indicators = workbook.addWorksheet(SECTION_TITLES.indicators)
    this.writeTableSheet(indicators, SECTION_TITLES.indicators, data.indicators)

    /*
     * 分析页图表：ExcelJS 不支持原生图表部件，按「5.1~5.2 / 6.1~6.2」独立工作表写入图表数据 +
     * 图注说明（含图表类型与单位），工作表顺序与报告章节（5. 碳排放分析图、6. 成本分析图）一致。
     */
    const chartSheets = [
      ...data.charts.emission.map((chart, index) => ({ name: `5.${index + 1} ${chart.title}`, chart })),
      ...data.charts.cost.map((chart, index) => ({ name: `6.${index + 1} ${chart.title}`, chart })),
    ]
    for (const { name, chart } of chartSheets) {
      const sheet = workbook.addWorksheet(name)
      this.writeChartSheet(sheet, name, chart)
    }

    this.applyPrintSetup(workbook)

    const buffer = await workbook.xlsx.writeBuffer()
    return Buffer.from(buffer as ArrayBuffer)
  }

  /**
   * 图表数据工作表：阶段 / 数值 / 占比（环形图才有占比），末行是灰色标注的「不计入」回收项说明。
   * 列宽、表头样式、冻结窗格沿用阶段表的写法，保证导出文件风格一致。
   */

  /**
   * 打印/导出 PDF 的页面设置：所有工作表统一缩放到一页宽，宽表横向。
   * 不加这段时，封面标题、项目概况的长文本、10 列的阶段表在打印时会被切成多页。
   */
  private applyPrintSetup(workbook: ExcelJS.Workbook): void {
    for (const sheet of workbook.worksheets) {
      const columns = sheet.columnCount || sheet.columns?.length || 1
      sheet.pageSetup = {
        ...sheet.pageSetup,
        orientation: columns > 7 ? 'landscape' : 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
      }
    }
  }

  private writeChartSheet(sheet: ExcelJS.Worksheet, title: string, chart: ReportChart): void {
    const isCombo = chart.kind === 'combo'
    if (isCombo) {
      this.writeComboChartSheet(sheet, title, chart)
      return
    }
    const isDoughnut = chart.kind === 'doughnut'
    const isLine = chart.kind === 'line'
    const series = isLine
      ? (chart.series ?? [{ label: chart.title, values: chart.values }])
      : []
    const headers = isDoughnut
      ? ['分类', `数值（${chart.unit}）`, '占比（%）']
      : isLine
        ? ['分类', ...series.map(item => `${item.label}（${chart.unit}）`)]
        : ['分类', `数值（${chart.unit}）`]
    const rows: string[][] = chart.labels.map((label, index) => {
      if (isLine) return [label, ...series.map(item => formatNumber(item.values[index], chart.decimals))]
      const row = [label, formatNumber(chart.values[index], chart.decimals)]
      if (isDoughnut) row.push(formatNumber(chart.shares?.[index], 1))
      return row
    })
    if (chart.excluded) {
      const excludedRow = [`${chart.excluded.label}（${chart.excluded.note}）`, formatNumber(chart.excluded.value, chart.decimals)]
      if (isDoughnut) excludedRow.push('不计入')
      rows.push(excludedRow)
    }
    const valueFormat = chart.decimals > 0 ? `0.${'0'.repeat(chart.decimals)}` : '0'
    const columns = headers.length
    const numeric = Array.from({ length: columns - 1 }, (_, index) => index + 1)
    const formats = ['@', ...Array.from({ length: columns - 1 }, () => valueFormat)]
    if (isDoughnut) formats[columns - 1] = '0.0'
    const table: ReportTable = {
      headers,
      rows,
      widths: [2600, ...Array.from({ length: columns - 1 }, () => 2200)],
      numeric,
      formats,
    }
    const chartKindLabel = isDoughnut ? '环形图' : isLine ? '折线图' : chart.direction === 'vertical' ? '柱状图' : '条形图'
    this.writeTableSheet(sheet, title, table, `图注：${chart.caption}（${chartKindLabel}）；${chart.note ?? ''}`)
  }

  /** 组合图数据表：柱状值 + 折线系列 / 环形构成，分别成列。 */
  private writeComboChartSheet(sheet: ExcelJS.Worksheet, title: string, chart: ReportChart): void {
    const isBarLine = chart.combo === 'bar-line'
    const series = chart.series ?? []
    const headers = isBarLine
      ? ['分类', `数值（${chart.unit}）`, ...series.map(item => `${item.label}（${chart.lineUnit ?? chart.unit}）`)]
      : ['分类', `数值（${chart.unit}）`, `${chart.doughnut?.title ?? '构成'}（${chart.doughnut?.unit ?? chart.unit}）`]
    const rows: string[][] = chart.labels.map((label, index) => {
      const base = [label, formatNumber(chart.values[index], chart.decimals)]
      if (isBarLine) return [...base, ...series.map(item => formatNumber(item.values[index], 2))]
      return [...base, formatNumber(chart.doughnut?.values[index], 2)]
    })
    const valueFormat = chart.decimals > 0 ? `0.${'0'.repeat(chart.decimals)}` : '0'
    const table: ReportTable = {
      headers,
      rows,
      widths: headers.map((_, index) => (index === 0 ? 3000 : 2200)),
      numeric: headers.map((_, index) => index).slice(1),
      formats: ['@', ...headers.slice(1).map(() => valueFormat)],
    }
    const kindLabel = isBarLine ? '柱状+折线组合图' : '柱状+环形组合图'
    this.writeTableSheet(sheet, title, table, `图注：${chart.caption}（${kindLabel}）；${chart.note ?? ''}`)
  }

  private fillCover(
    sheet: ExcelJS.Worksheet,
    data: ReturnType<typeof buildReportData>,
  ): void {
    /* 封面是版面网格：标题合并 A1:H1、元数据合并 B:F、项目图片按单元格锚定，
       列宽只用于定位，不按内容自适应。 */
    /* 首列要放下「编制人 / 审核人 / 批准人」这类长标签，过窄时右侧对齐会把最左边的字裁掉。 */
    sheet.columns = [
      { width: 26 }, { width: 16 }, { width: 16 }, { width: 16 },
      { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 },
    ]
    sheet.getCell('A1').value = data.cover.title
    sheet.mergeCells('A1:H1')
    sheet.getCell('A1').font = { name: '微软雅黑', size: 18, bold: true, color: { argb: 'FF1F3A57' } }
    sheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
    sheet.getRow(1).height = 40

    /* 封面字段与模板一致：报告编号、编制单位、委托单位、核算基准期、签发日期 + 签署人 + 编制依据。 */
    const rows: Array<[string, string]> = [
      ['报告编号', data.cover.reportNumber],
      ['编制单位', data.cover.compilingOrganization],
      ['委托单位', data.cover.commissioningOrganization],
      ['核算基准期', data.cover.baselinePeriod],
      ['签发日期', data.cover.issueDate],
    ]
    rows.forEach((row, index) => {
      const line = index + 3
      sheet.getCell(`A${line}`).value = row[0]
      sheet.getCell(`A${line}`).font = { name: '微软雅黑', size: 10, bold: true, color: { argb: 'FF5A7189' } }
      sheet.getCell(`A${line}`).alignment = { horizontal: 'right', vertical: 'middle' }
      sheet.getCell(`B${line}`).value = row[1]
      sheet.mergeCells(`B${line}:H${line}`)
      sheet.getCell(`B${line}`).font = { name: '微软雅黑', size: 10, color: { argb: 'FF33475B' } }
      sheet.getCell(`B${line}`).alignment = { vertical: 'middle', wrapText: true }
      /* 编制依据一行含两本标准全称，按合并后的总宽估算折行高度，避免文字被裁切。 */
      const mergedWidth = 16 * 7
      sheet.getRow(line).height = Math.max(20, wrappedLineCount(row[1] || '', mergedWidth) * 15 + 6)
    })

  }

  /**
   * 「声明与签署」工作表：声明条目 + 签署人 + 带细边框方框的项目图片。
   * 与 Word/PDF 导出保持一致：图片在声明之后、框内居中，没有图片时留空框。
   */
  private fillDeclaration(
    workbook: ExcelJS.Workbook,
    sheet: ExcelJS.Worksheet,
    data: ReturnType<typeof buildReportData>,
    imagePng: Buffer | null,
  ): void {
    sheet.columns = Array.from({ length: 8 }, () => ({ width: 18 }))
    sheet.getCell('A1').value = SECTION_TITLES.declaration
    sheet.mergeCells('A1:H1')
    sheet.getCell('A1').font = { name: '微软雅黑', size: 16, bold: true, color: { argb: 'FF1F3A57' } }
    sheet.getCell('A1').alignment = { horizontal: 'left', vertical: 'middle' }
    sheet.getRow(1).height = 32

    let line = 3
    for (const item of data.declaration) {
      sheet.getCell(`A${line}`).value = `• ${item}`
      sheet.mergeCells(`A${line}:H${line}`)
      sheet.getCell(`A${line}`).font = { name: '微软雅黑', size: 10.5, bold: true, color: { argb: 'FF33475B' } }
      sheet.getCell(`A${line}`).alignment = { horizontal: 'left', vertical: 'top', wrapText: true }
      sheet.getRow(line).height = Math.max(24, wrappedLineCount(item, 8 * 17) * 16 + 8)
      line += 1
    }

    line += 1
    sheet.getCell(`A${line}`).value = `编制人：${data.cover.compiler}          审核人：${data.cover.reviewer}          批准人：${data.cover.approver}`
    sheet.mergeCells(`A${line}:H${line}`)
    sheet.getCell(`A${line}`).font = { name: '微软雅黑', size: 10.5, color: { argb: 'FF33475B' } }
    sheet.getCell(`A${line}`).alignment = { horizontal: 'left', vertical: 'middle' }
    sheet.getRow(line).height = 22

    /* 方框：A~H 列 × 14 行，四周细黑边框，图片按比例装进框内。 */
    const boxTop = line + 2
    const boxRows = 14
    for (let row = boxTop; row < boxTop + boxRows; row += 1) {
      sheet.getRow(row).height = 18
      for (let col = 1; col <= 8; col += 1) {
        const cell = sheet.getCell(row, col)
        cell.border = {
          top: { style: 'thin', color: { argb: 'FF000000' } },
          left: { style: 'thin', color: { argb: 'FF000000' } },
          bottom: { style: 'thin', color: { argb: 'FF000000' } },
          right: { style: 'thin', color: { argb: 'FF000000' } },
        } as never
      }
    }
    if (imagePng) {
      const imageId = workbook.addImage({ buffer: imagePng as never, extension: 'png' })
      const boxWidth = 8 * 131 - 24
      const boxHeight = boxRows * 24 - 24
      const png = imagePng
      const width = png.readUInt32BE(16)
      const height = png.readUInt32BE(20)
      const scale = Math.min(boxWidth / width, boxHeight / height)
      const ext = { width: Math.max(80, Math.round(width * scale)), height: Math.max(60, Math.round(height * scale)) }
      sheet.addImage(imageId, {
        tl: { col: 0.2, row: boxTop - 1 + 0.2 },
        ext,
      } as never)
    }
  }

  private writeKeyValueSheet(sheet: ExcelJS.Worksheet, title: string, rows: Array<[string, string]>): void {
    const headers = [...PROJECT_TABLE_HEADERS]
    const widths = fitColumnWidths(headers, rows)
    this.applyColumnWidths(sheet, widths)
    this.writeSheetTitle(sheet, title, headers.length)
    this.writeHeaderRow(sheet, 2, headers, widths)
    rows.forEach((row, index) => {
      const line = index + 3
      const field = sheet.getCell(`A${line}`)
      const value = sheet.getCell(`B${line}`)
      field.value = row[0]
      value.value = row[1]
      for (const cell of [field, value]) {
        cell.font = BODY_FONT
        cell.border = thinBorder()
        cell.alignment = { horizontal: 'left', vertical: 'top', wrapText: true }
      }
      field.font = { ...BODY_FONT, bold: true, color: { argb: 'FF5A7189' } }
      field.alignment = { horizontal: 'right', vertical: 'top', wrapText: true }
      sheet.getRow(line).height = this.rowHeight(row, widths)
    })
    sheet.views = [{ state: 'frozen', ySplit: FROZEN_ROWS, showGridLines: false }]
  }

  private writeTableSheet(sheet: ExcelJS.Worksheet, title: string, table: ReportTable, note?: string): void {
    const columns = table.headers.length
    const numeric = new Set(table.numeric)
    /* 列宽按「表头 + 全部数据」的最大显示宽度估算，长内容靠折行而不是加宽列。 */
    /* 数字列按 number format 格式化后再量宽度：汇总行的 1441100 用 0.000 显示成 1441100.000，
       直接按原始值量宽度会窄一格，Excel 里会变成 ###。 */
    const displayRows = table.rows.map(row => row.map((text, col) => {
      if (!numeric.has(col)) return text
      const parsed = text === '' ? Number.NaN : Number(text)
      if (!Number.isFinite(parsed)) return text
      const fmt = table.formats[col] ?? 'General'
      const decimals = /0\.(0+)/.exec(fmt)?.[1]?.length ?? 0
      const fixed = parsed.toFixed(decimals)
      return fmt.includes('#,##0') ? `${fixed.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}` : fixed
    }))
    const widths = fitColumnWidths(table.headers, displayRows, { padding: 2 })
    this.applyColumnWidths(sheet, widths)
    this.writeSheetTitle(sheet, title, columns)
    this.writeHeaderRow(sheet, 2, table.headers, widths)

    table.rows.forEach((row, rowIndex) => {
      const line = rowIndex + 3
      const isSummary = table.summaryRow && rowIndex === table.rows.length - 1
      for (let col = 0; col < columns; col += 1) {
        const cell = sheet.getCell(line, col + 1)
        const text = row[col] ?? ''
        const isNumeric = numeric.has(col)
        const parsed = isNumeric && text !== '' ? Number(text) : Number.NaN
        cell.value = Number.isFinite(parsed) ? parsed : text
        cell.font = isSummary ? { ...BODY_FONT, bold: true } : BODY_FONT
        cell.border = thinBorder()
        /* 文本列折行并顶端对齐（长名称不再撑爆列宽），数字列保持右对齐、不折行。 */
        cell.alignment = isNumeric
          ? { horizontal: 'right', vertical: 'middle', wrapText: false }
          : { horizontal: 'left', vertical: 'top', wrapText: true }
        if (Number.isFinite(parsed)) cell.numFmt = table.formats[col] ?? 'General'
        if (isSummary) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUMMARY_FILL } }
      }
      sheet.getRow(line).height = this.rowHeight(row, widths, numeric)
    })

    let next = table.rows.length + 4
    if (note) {
      sheet.getCell(next, 1).value = note
      sheet.mergeCells(next, 1, next, columns)
      sheet.getCell(next, 1).font = { name: '微软雅黑', size: 9, italic: true, color: { argb: 'FF7B8FA6' } }
      sheet.getCell(next, 1).alignment = { vertical: 'middle', wrapText: true }
      /* 合并单元格不会自动撑高，按合并后的总宽估算折行数。 */
      sheet.getRow(next).height = Math.max(
        NOTE_ROW_HEIGHT,
        wrappedLineCount(note, this.mergedWidth(widths)) * LINE_HEIGHT + ROW_PADDING,
      )
      next += 2
    }

    sheet.views = [{ state: 'frozen', ySplit: FROZEN_ROWS, showGridLines: false }]
    sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: columns } }
  }

  /** 写入按内容估算的列宽；同时声明默认列宽，避免等于默认值的列被 Excel 按其他宽度渲染。 */
  private applyColumnWidths(sheet: ExcelJS.Worksheet, widths: readonly number[]): void {
    sheet.columns = widths.map(width => ({ width }))
    sheet.properties.defaultColWidth = DEFAULT_COLUMN_WIDTH
  }

  /** 合并单元格的可用字符宽度：跨列宽度之和扣除内边距。 */
  private mergedWidth(widths: readonly number[]): number {
    return Math.max(1, widths.reduce((sum, width) => sum + width, 0) - CELL_PADDING)
  }

  /**
   * 估算行高：文本列按列宽折行、数字列固定单行，取该行最多的折行数换算成 pt。
   * 固定 20pt 会让折行后的文本被裁切，折行也就白设了。
   */
  private rowHeight(cells: readonly unknown[], widths: readonly number[], numeric: ReadonlySet<number> = NO_NUMERIC): number {
    let lines = 1
    widths.forEach((width, column) => {
      if (numeric.has(column)) return
      const text = cells[column] == null ? '' : String(cells[column])
      lines = Math.max(lines, wrappedLineCount(text, width - CELL_PADDING))
    })
    return Math.max(MIN_ROW_HEIGHT, lines * LINE_HEIGHT + ROW_PADDING)
  }

  private writeSheetTitle(sheet: ExcelJS.Worksheet, title: string, columns: number): void {
    sheet.getCell(1, 1).value = title
    sheet.mergeCells(1, 1, 1, columns)
    sheet.getCell(1, 1).font = TITLE_FONT
    sheet.getCell(1, 1).alignment = { horizontal: 'left', vertical: 'middle' }
    sheet.getRow(1).height = 26
  }

  /** 表头居中加粗、允许折行；行高随折行数增长，避免长表头被裁切成省略号。 */
  private writeHeaderRow(sheet: ExcelJS.Worksheet, row: number, headers: string[], widths: readonly number[] = []): void {
    let lines = 1
    headers.forEach((header, index) => {
      const cell = sheet.getCell(row, index + 1)
      cell.value = header
      cell.font = HEADER_FONT
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
      cell.border = thinBorder()
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      const width = widths[index]
      if (width !== undefined) lines = Math.max(lines, wrappedLineCount(header, width - CELL_PADDING))
    })
    sheet.getRow(row).height = Math.max(HEADER_ROW_HEIGHT, lines * LINE_HEIGHT + 12)
  }
}
