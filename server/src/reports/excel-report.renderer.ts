import ExcelJS from 'exceljs'
import type { ReportSnapshot } from '@carbonledger/shared'
import { buildReportData, type ReportMetadata, type ReportTable } from './report-data'
import { reportImagePng } from './report-image'

const HEADER_FILL = 'FFE8F1F8'
const SUMMARY_FILL = 'FFF4F8FC'
const BORDER_COLOR = 'FFB8CCE0'
const TITLE_FONT: Partial<ExcelJS.Font> = { name: '微软雅黑', size: 14, bold: true, color: { argb: 'FF1F3A57' } }
const HEADER_FONT: Partial<ExcelJS.Font> = { name: '微软雅黑', size: 10, bold: true, color: { argb: 'FF1F3A57' } }
const BODY_FONT: Partial<ExcelJS.Font> = { name: '微软雅黑', size: 10, color: { argb: 'FF33475B' } }

function thinBorder(): Partial<ExcelJS.Borders> {
  const side: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: BORDER_COLOR } }
  return { top: side, left: side, bottom: side, right: side }
}

/**
 * Excel 导出与 Word/PDF 使用同一套报告数据：
 * 封面 → 项目概况 → 2.1~2.4 四个阶段 → 数据汇总，每个阶段一张工作表。
 */
export class ExcelReportRenderer {
  async render(snapshot: ReportSnapshot, metadata: ReportMetadata = {}): Promise<Buffer> {
    const data = buildReportData(snapshot, metadata)
    const workbook = new ExcelJS.Workbook()
    workbook.creator = '碳建智算平台'
    workbook.created = new Date()

    const cover = workbook.addWorksheet('封面')
    await this.fillCover(workbook, cover, snapshot, data)

    const overview = workbook.addWorksheet('项目概况')
    this.writeKeyValueSheet(overview, '1. 项目概况', data.projectRows)

    const sheetNames = ['2.1 建材生产', '2.2 建材运输', '2.3 建造', '2.4 回收利用']
    data.stages.forEach((stage, index) => {
      const sheet = workbook.addWorksheet(sheetNames[index])
      this.writeTableSheet(sheet, `${stage.section} ${stage.title}`, stage.table)
    })

    const summary = workbook.addWorksheet('3. 数据汇总')
    this.writeTableSheet(summary, '3. 数据汇总', data.summary, data.summaryNote)

    const buffer = await workbook.xlsx.writeBuffer()
    return Buffer.from(buffer as ArrayBuffer)
  }

  private async fillCover(
    workbook: ExcelJS.Workbook,
    sheet: ExcelJS.Worksheet,
    snapshot: ReportSnapshot,
    data: ReturnType<typeof buildReportData>,
  ): Promise<void> {
    sheet.columns = [
      { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 },
      { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 },
    ]
    sheet.getCell('A1').value = data.cover.title
    sheet.mergeCells('A1:H1')
    sheet.getCell('A1').font = { name: '微软雅黑', size: 18, bold: true, color: { argb: 'FF1F3A57' } }
    sheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
    sheet.getRow(1).height = 40

    const rows: Array<[string, string]> = [
      ['报告编号', data.cover.reportNumber],
      ['编制单位', data.cover.compilingOrganization],
      ['委托单位', data.cover.commissioningOrganization],
      ['核算基准期', `${data.cover.baselineStart} — ${data.cover.baselineEnd}`],
      ['签发日期', data.cover.issueDate],
      ['编制人 / 审核人 / 批准人', `${data.cover.compiler} / ${data.cover.reviewer} / ${data.cover.approver}`],
      ['工程地点', data.cover.engineeringSite],
      ['导出时间 / 数据指纹', `${data.cover.exportedAt} / ${data.cover.dataFingerprint}`],
    ]
    rows.forEach((row, index) => {
      const line = index + 3
      sheet.getCell(`A${line}`).value = row[0]
      sheet.getCell(`A${line}`).font = { name: '微软雅黑', size: 10, bold: true, color: { argb: 'FF5A7189' } }
      sheet.getCell(`A${line}`).alignment = { horizontal: 'right', vertical: 'middle' }
      sheet.getCell(`B${line}`).value = row[1]
      sheet.mergeCells(`B${line}:F${line}`)
      sheet.getCell(`B${line}`).font = { name: '微软雅黑', size: 10, color: { argb: 'FF33475B' } }
      sheet.getRow(line).height = 20
    })

    const imagePng = await reportImagePng(snapshot.project.modelImage)
    if (imagePng) {
      const imageId = workbook.addImage({ buffer: imagePng as never, extension: 'png' })
      sheet.addImage(imageId, { tl: { col: 0.4, row: 10.2 }, ext: { width: 320, height: 190 } } as never)
    }
  }

  private writeKeyValueSheet(sheet: ExcelJS.Worksheet, title: string, rows: Array<[string, string]>): void {
    sheet.columns = [{ width: 26 }, { width: 92 }]
    this.writeSheetTitle(sheet, title, 2)
    this.writeHeaderRow(sheet, 2, ['字段', '内容'])
    rows.forEach((row, index) => {
      const line = index + 3
      const field = sheet.getCell(`A${line}`)
      const value = sheet.getCell(`B${line}`)
      field.value = row[0]
      value.value = row[1]
      for (const cell of [field, value]) {
        cell.font = BODY_FONT
        cell.border = thinBorder()
        cell.alignment = { vertical: 'middle', wrapText: true }
      }
      field.font = { ...BODY_FONT, bold: true, color: { argb: 'FF5A7189' } }
      sheet.getRow(line).height = 20
    })
    sheet.views = [{ state: 'frozen', ySplit: 2, showGridLines: false }]
  }

  private writeTableSheet(sheet: ExcelJS.Worksheet, title: string, table: ReportTable, note?: string): void {
    const columns = table.headers.length
    sheet.columns = table.headers.map(header => ({ width: Math.max(10, Math.min(26, header.length * 2 + 4)) }))
    this.writeSheetTitle(sheet, title, columns)
    this.writeHeaderRow(sheet, 2, table.headers)

    table.rows.forEach((row, rowIndex) => {
      const line = rowIndex + 3
      const isSummary = table.summaryRow && rowIndex === table.rows.length - 1
      for (let col = 0; col < columns; col += 1) {
        const cell = sheet.getCell(line, col + 1)
        const text = row[col] ?? ''
        const numeric = table.numeric.includes(col)
        const parsed = numeric && text !== '' ? Number(text) : Number.NaN
        cell.value = Number.isFinite(parsed) ? parsed : text
        cell.font = isSummary ? { ...BODY_FONT, bold: true } : BODY_FONT
        cell.border = thinBorder()
        cell.alignment = { vertical: 'middle', horizontal: numeric ? 'right' : 'left', wrapText: !numeric }
        if (Number.isFinite(parsed)) cell.numFmt = table.formats[col] ?? 'General'
        if (isSummary) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUMMARY_FILL } }
      }
      sheet.getRow(line).height = 20
    })

    let next = table.rows.length + 4
    if (note) {
      sheet.getCell(next, 1).value = note
      sheet.mergeCells(next, 1, next, columns)
      sheet.getCell(next, 1).font = { name: '微软雅黑', size: 9, italic: true, color: { argb: 'FF7B8FA6' } }
      sheet.getCell(next, 1).alignment = { vertical: 'middle', wrapText: true }
      sheet.getRow(next).height = 28
      next += 2
    }
    sheet.getCell(next, 1).value = '数据来源：项目台账与原始凭证；排放因子取自《建筑碳排放计算标准》GB/T 51366-2019。'
    sheet.mergeCells(next, 1, next, columns)
    sheet.getCell(next, 1).font = { name: '微软雅黑', size: 9, color: { argb: 'FF8FA3B8' } }

    sheet.views = [{ state: 'frozen', ySplit: 2, showGridLines: false }]
    sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: columns } }
  }

  private writeSheetTitle(sheet: ExcelJS.Worksheet, title: string, columns: number): void {
    sheet.getCell(1, 1).value = title
    sheet.mergeCells(1, 1, 1, columns)
    sheet.getCell(1, 1).font = TITLE_FONT
    sheet.getCell(1, 1).alignment = { horizontal: 'left', vertical: 'middle' }
    sheet.getRow(1).height = 26
  }

  private writeHeaderRow(sheet: ExcelJS.Worksheet, row: number, headers: string[]): void {
    headers.forEach((header, index) => {
      const cell = sheet.getCell(row, index + 1)
      cell.value = header
      cell.font = HEADER_FONT
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
      cell.border = thinBorder()
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    })
    sheet.getRow(row).height = 32
  }
}
