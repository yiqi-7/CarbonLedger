import { Injectable } from '@nestjs/common'
import type { ReportSnapshot } from '@carbonledger/shared'
import AdmZip from 'adm-zip'
import { buildReportData, type ReportMetadata } from './report-data'
import { reportImagePng } from './report-image'

export type WordReportMetadata = ReportMetadata

/** A4 纵向，左右 2cm、上下 2.2cm 页边距，正文可用宽度 9638 twips。 */
const PAGE_WIDTH = 11906
const PAGE_HEIGHT = 16838
const MARGIN_X = 1134
const MARGIN_Y = 1247
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2

/** 表格列宽比例（按内容分配，渲染时缩放到正文宽度）。 */
const WIDTHS = {
  project: [2400, 7238],
  sign: [3213, 3213, 3212],
} as const

/**
 * Creates a standards-structured DOCX report.
 *
 * 文档骨架与 PDF/Excel 完全一致：封面 → 分页 → 声明与签署 → 分页 → 1 项目概况 →
 * 2 各阶段计算 → 3 数据汇总（含两张图表）。数据来自 buildReportData，保证三种格式同源。
 */
@Injectable()
export class WordReportRenderer {
  async render(snapshot: ReportSnapshot, metadata: ReportMetadata = {}): Promise<Buffer> {
    const data = buildReportData(snapshot, metadata)
    const blocks: string[] = []

    /* ---------- 封面 ---------- */
    blocks.push(this.p('CoverTitle', data.cover.title))
    blocks.push(this.p('CoverMeta', `报告编号：${data.cover.reportNumber}`))
    blocks.push(this.p('CoverMeta', `导出时间：${data.cover.exportedAt}　　数据指纹：${data.cover.dataFingerprint}`))
    blocks.push(this.p('CoverMeta', `编制单位：${data.cover.compilingOrganization}`))
    blocks.push(this.p('CoverMeta', `委托单位：${data.cover.commissioningOrganization}`))
    blocks.push(this.p('CoverMeta', `核算基准期：${data.cover.baselineStart} — ${data.cover.baselineEnd}`))
    blocks.push(this.p('CoverMeta', `签发日期：${data.cover.issueDate}`))
    const coverImage = await reportImagePng(snapshot.project.modelImage)
    if (coverImage) blocks.push(this.coverImageDrawing(coverImage))
    blocks.push(this.pageBreak())

    /* ---------- 声明与签署 ---------- */
    blocks.push(this.h1('声明与签署'))
    for (const line of data.declaration) blocks.push(this.bullet(line))
    blocks.push(this.table(['编制人', '审核人', '批准人'], [[
      data.cover.compiler,
      data.cover.reviewer,
      data.cover.approver,
    ]], WIDTHS.sign, { headerFill: true }))
    blocks.push(this.body(`项目现场踏勘日期：【填写】　工程地点：${data.cover.engineeringSite}　报告签发单位：${data.cover.compilingOrganization}`))
    blocks.push(this.pageBreak())

    /* ---------- 1. 项目概况 ---------- */
    blocks.push(this.h1('1. 项目概况'))
    blocks.push(this.table(['字段', '内容'], data.projectRows, WIDTHS.project, { headerFill: true }))

    /* ---------- 2. 建筑碳排放与成本计算 ---------- */
    blocks.push(this.h1('2. 建筑碳排放与成本计算'))
    for (const stage of data.stages) {
      blocks.push(this.h2(`${stage.section} ${stage.title}`))
      blocks.push(this.table(stage.table.headers, stage.table.rows, stage.table.widths, {
        fontSize: 16,
        numeric: stage.table.numeric,
        summaryRow: true,
      }))
    }

    /* ---------- 3. 数据汇总 ---------- */
    blocks.push(this.h1('3. 数据汇总'))
    blocks.push(this.table(data.summary.headers, data.summary.rows, data.summary.widths, {
      fontSize: 16,
      numeric: data.summary.numeric,
      summaryRow: true,
    }))
    blocks.push(this.body(data.summaryNote))

    blocks.push(this.h2('碳排放分析图'))
    blocks.push(this.chartBlock(1, '碳排放分析图'))
    blocks.push(this.h2('成本分析图'))
    blocks.push(this.chartBlock(2, '成本分析图'))

    const charts = [
      { title: '碳排放分析图', labels: data.chartLabels, values: data.chartEmission },
      { title: '成本分析图', labels: data.chartLabels, values: data.chartCost },
    ]
    return this.toDocx(blocks.join(''), charts, coverImage, {
      reportTitle: data.cover.title,
      reportNumber: data.cover.reportNumber,
    })
  }

  /* ---------------- 文档块构造 ---------------- */

  private p(style: string, text: string, options: { align?: 'left' | 'center' | 'right'; keepNext?: boolean } = {}): string {
    const jc = options.align ? `<w:jc w:val="${options.align}"/>` : ''
    const keep = options.keepNext ? '<w:keepNext/>' : ''
    const run = text === '' ? '' : `<w:r><w:t xml:space="preserve">${this.xml(text)}</w:t></w:r>`
    return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${keep}${jc}</w:pPr>${run}</w:p>`
  }

  private h1(text: string): string {
    return this.p('Heading1', text, { keepNext: true })
  }

  private h2(text: string): string {
    return this.p('Heading2', text, { keepNext: true })
  }

  /** 声明条目：模板用「•」行首符号，不做首行缩进。 */
  private bullet(text: string): string {
    return this.p('Bullet', `• ${text}`)
  }

  private body(text: string): string {
    return this.p('Body', text)
  }

  private pageBreak(): string {
    return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
  }

  private table(
    headers: string[],
    rows: (string | number)[][],
    widths: readonly number[],
    options: { fontSize?: number; numeric?: number[]; headerFill?: boolean; summaryRow?: boolean } = {},
  ): string {
    const columns = headers.length
    const scaled = this.scaleWidths(widths, columns)
    const fontSize = options.fontSize ?? 18
    const numeric = new Set(options.numeric ?? [])
    const cell = (text: string, col: number, isHeader: boolean, isLast: boolean): string => {
      const align = isHeader ? 'center' : (numeric.has(col) ? 'right' : 'left')
      const fill = isHeader && options.headerFill !== false ? '<w:shd w:val="clear" w:color="auto" w:fill="E8F1F8"/>' : ''
      const bold = isHeader || (isLast && options.summaryRow) ? '<w:b/>' : ''
      return `<w:tc><w:tcPr><w:tcW w:w="${scaled[col]}" w:type="dxa"/>${fill}<w:vAlign w:val="center"/></w:tcPr>`
        + `<w:p><w:pPr><w:pStyle w:val="TableText"/><w:spacing w:before="0" w:after="0"/><w:jc w:val="${align}"/><w:rPr><w:sz w:val="${fontSize}"/>${bold}</w:rPr></w:pPr>`
        + `<w:r><w:rPr><w:sz w:val="${fontSize}"/>${bold}</w:rPr><w:t xml:space="preserve">${this.xml(text)}</w:t></w:r></w:p></w:tc>`
    }
    const headerRow = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headers.map((h, i) => cell(h, i, true, false)).join('')}</w:tr>`
    const bodyRows = rows.map((row, rowIndex) => {
      const isLast = rowIndex === rows.length - 1
      const cells = Array.from({ length: columns }, (_, col) => {
        const value = row[col]
        return cell(value == null ? '' : String(value), col, false, isLast)
      }).join('')
      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>`
    }).join('')
    return `<w:tbl><w:tblPr><w:tblW w:w="${CONTENT_WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/>`
      + '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="B8CCE0"/><w:left w:val="single" w:sz="4" w:color="B8CCE0"/><w:bottom w:val="single" w:sz="4" w:color="B8CCE0"/><w:right w:val="single" w:sz="4" w:color="B8CCE0"/><w:insideH w:val="single" w:sz="4" w:color="B8CCE0"/><w:insideV w:val="single" w:sz="4" w:color="B8CCE0"/></w:tblBorders>'
      + '<w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr>'
      + `<w:tblGrid>${scaled.map(width => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`
      + `${headerRow}${bodyRows}</w:tbl>`
      + '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:rPr><w:sz w:val="8"/></w:rPr></w:pPr></w:p>'
  }

  /** 把列宽比例缩放到正文宽度，保证表格不超出页面。 */
  private scaleWidths(widths: readonly number[], columns: number): number[] {
    const base = Array.from({ length: columns }, (_, index) => widths[index] ?? Math.round(CONTENT_WIDTH / columns))
    const total = base.reduce((sum, width) => sum + width, 0)
    if (total === CONTENT_WIDTH) return base
    const scaled = base.map(width => Math.max(320, Math.round(width * CONTENT_WIDTH / total)))
    const diff = CONTENT_WIDTH - scaled.reduce((sum, width) => sum + width, 0)
    scaled[scaled.length - 1] += diff
    return scaled
  }

  private chartBlock(index: number, label: string): string {
    /* 图表标题由章节标题给出，图本身不再重复图题。 */
    /* keepLines：图表段落不允许跨页拆分，否则落在页尾时 Word 会把内联图形整段丢掉 */
    return `<w:p><w:pPr><w:keepLines/><w:jc w:val="center"/><w:spacing w:before="60" w:after="240"/></w:pPr><w:r><w:drawing>`
      + '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="5486400" cy="2743200"/>'
      + `<wp:docPr id="${100 + index}" name="${this.xml(label)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
      + `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="chart${index}"/></a:graphicData>`
      + '</a:graphic></wp:inline></w:drawing></w:r></w:p>'
  }

  private coverImageDrawing(image: Buffer): string {
    const width = image.readUInt32BE(16)
    const height = image.readUInt32BE(20)
    const scale = Math.min(5200000 / width, 2600000 / height)
    const cx = Math.round(width * scale)
    const cy = Math.round(height * scale)
    return `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="360" w:after="240"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="100" name="项目图片"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="model.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="coverImage"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  }

  private toDocx(
    body: string,
    charts: { title: string; labels: string[]; values: number[] }[],
    coverImage: Buffer | null,
    header: { reportTitle: string; reportNumber: string },
  ): Buffer {
    const zip = new AdmZip()
    if (coverImage) zip.addFile('word/media/model.png', coverImage)
    charts.forEach((chart, index) => {
      const id = index + 1
      const categories = chart.labels.map((label, i) => `<c:pt idx="${i}"><c:v>${this.xml(label)}</c:v></c:pt>`).join('')
      const values = chart.values.map((value, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(value) ? value : 0}</c:v></c:pt>`).join('')
      zip.addFile(`word/charts/chart${id}.xml`, Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${this.xml(chart.title)}</c:v></c:tx><c:cat><c:strLit><c:ptCount val="${chart.labels.length}"/>${categories}</c:strLit></c:cat><c:val><c:numLit><c:formatCode>0.00</c:formatCode><c:ptCount val="${chart.values.length}"/>${values}</c:numLit></c:val></c:ser><c:axId val="10"/><c:axId val="20"/></c:barChart><c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="20"/><c:crosses val="autoZero"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:numFmt formatCode="0.00" sourceLinked="0"/><c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`))
    })

    zip.addFile('[Content_Types].xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${coverImage ? '<Default Extension="png" ContentType="image/png"/>' : ''}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>${charts.map((_, index) => `<Override PartName="/word/charts/chart${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('')}</Types>`))
    zip.addFile('_rels/.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'))
    zip.addFile('word/_rels/document.xml.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${coverImage ? '<Relationship Id="coverImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/model.png"/>' : ''}${charts.map((_, index) => `<Relationship Id="chart${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart${index + 1}.xml"/>`).join('')}</Relationships>`))

    zip.addFile('word/header1.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="HeaderFooter"/><w:jc w:val="right"/></w:pPr><w:r><w:t xml:space="preserve">${this.xml(header.reportTitle)}</w:t></w:r></w:p></w:hdr>`))
    zip.addFile('word/footer1.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="HeaderFooter"/><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">第 </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve"> 页</w:t></w:r></w:p></w:ftr>`))

    zip.addFile('word/styles.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
      + '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="宋体" w:hAnsi="Arial"/><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
      + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="120" w:line="320" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="宋体" w:hAnsi="Arial"/><w:sz w:val="21"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Body"><w:name w:val="Body Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="120" w:line="360" w:lineRule="auto"/><w:ind w:firstLineChars="200" w:firstLine="420"/><w:jc w:val="both"/></w:pPr><w:rPr><w:sz w:val="21"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="120" w:line="360" w:lineRule="auto"/><w:ind w:left="0" w:firstLine="0"/><w:jc w:val="both"/></w:pPr><w:rPr><w:sz w:val="21"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="180"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="80"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="18"/><w:color w:val="595959"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="16"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="CoverTitle"><w:name w:val="Cover Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="2400" w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="CoverSubtitle"><w:name w:val="Cover Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="720"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="30"/><w:color w:val="2F5597"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="CoverMeta"><w:name w:val="Cover Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="120"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="22"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="HeaderFooter"><w:name w:val="Header Footer"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:rPr><w:sz w:val="16"/><w:color w:val="7F7F7F"/></w:rPr></w:style>'
      + '</w:styles>'))

    zip.addFile('word/document.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="${PAGE_WIDTH}" w:h="${PAGE_HEIGHT}"/><w:pgMar w:top="${MARGIN_Y}" w:right="${MARGIN_X}" w:bottom="${MARGIN_Y}" w:left="${MARGIN_X}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`))
    return zip.toBuffer()
  }

  private xml(value: string) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  }
}