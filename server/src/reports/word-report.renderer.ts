import { Injectable } from '@nestjs/common'
import type { ReportSnapshot } from '@carbonledger/shared'
import AdmZip from 'adm-zip'
import { fitTwipsWidths } from './column-fit'
import {
  buildReportData,
  PROJECT_TABLE_HEADERS,
  REPORT_CHART_COLORS,
  SECTION_TITLES,
  type ReportChart,
  type ReportMetadata,
} from './report-data'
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
 * Creates a DOCX report that follows the official template.
 *
 * 文档骨架与 PDF/Excel 完全一致，且与模板逐节对应：封面（标题 + 报告编号、编制单位、
 * 委托单位、核算基准期、签发日期）→ 分页 → 声明与签署（编制依据 + 三条声明 + 签署表）→ 分页 →
 * 1. 项目概况 → 2.建筑碳排放与成本计算（2.1~2.4 四张阶段表）→ 3.数据汇总 →
 * 碳排放分析图（排放构成环形图 + 各阶段排放与回收减碳条形图）→
 * 成本分析图（阶段成本对比柱状图 + 成本构成环形图）。数据来自 buildReportData，保证三种格式同源。
 */
@Injectable()
export class WordReportRenderer {
  async render(snapshot: ReportSnapshot, metadata: ReportMetadata = {}): Promise<Buffer> {
    const data = buildReportData(snapshot, metadata)
    const blocks: string[] = []

    /* ---------- 封面 ---------- */
    blocks.push(this.p('CoverTitle', data.cover.title))
    blocks.push(this.p('CoverMeta', `报告编号：${data.cover.reportNumber}`))
    blocks.push(this.p('CoverMeta', `编制单位：${data.cover.compilingOrganization}`))
    blocks.push(this.p('CoverMeta', `委托单位：${data.cover.commissioningOrganization}`))
    blocks.push(this.p('CoverMeta', `核算基准期：${data.cover.baselinePeriod}`))
    blocks.push(this.p('CoverMeta', `签发日期：${data.cover.issueDate}`))
    const coverImage = await reportImagePng(snapshot.project.modelImage)
    if (coverImage) blocks.push(this.coverImageDrawing(coverImage))
    blocks.push(this.pageBreak())

    /* ---------- 声明与签署 ---------- */
    blocks.push(this.h1(SECTION_TITLES.declaration))
    for (const line of data.declaration) blocks.push(this.bullet(line))
    blocks.push(this.table(['编制人', '审核人', '批准人'], [[
      data.cover.compiler,
      data.cover.reviewer,
      data.cover.approver,
    ]], WIDTHS.sign, { headerFill: true }))
    blocks.push(this.pageBreak())

    /* ---------- 1. 项目概况 ---------- */
    blocks.push(this.h1(SECTION_TITLES.overview))
    blocks.push(this.table([...PROJECT_TABLE_HEADERS], data.projectRows, WIDTHS.project, { headerFill: true }))

    /* ---------- 2. 建筑碳排放与成本计算 ---------- */
    blocks.push(this.h1(SECTION_TITLES.calculation))
    for (const stage of data.stages) {
      blocks.push(this.h2(stage.heading))
      blocks.push(this.table(stage.table.headers, stage.table.rows, stage.table.widths, {
        fontSize: 16,
        numeric: stage.table.numeric,
        summaryRow: true,
      }))
    }

    /* ---------- 3. 数据汇总 ---------- */
    blocks.push(this.h1(SECTION_TITLES.summary))
    blocks.push(this.table(data.summary.headers, data.summary.rows, data.summary.widths, {
      fontSize: 16,
      numeric: data.summary.numeric,
      summaryRow: true,
    }))

    /*
     * 分析页四张图：碳排放分析图（排放构成环形图 + 各阶段排放与回收减碳条形图）、
     * 成本分析图（阶段成本对比柱状图 + 成本构成环形图）。
     * 每张图占 1/3~1/2 页，图注（图 3-x）用 Caption 样式放在图下方，不重复小节标题。
     */
    const charts = [...data.charts.emission, ...data.charts.cost]
    let chartIndex = 0
    blocks.push(this.h2(SECTION_TITLES.emissionChart))
    for (const chart of data.charts.emission) {
      chartIndex += 1
      blocks.push(this.chartBlock(chartIndex, chart))
      blocks.push(this.caption(chart.caption))
      if (chart.note) blocks.push(this.figureNote(chart.note))
    }
    blocks.push(this.h2(SECTION_TITLES.costChart))
    for (const chart of data.charts.cost) {
      chartIndex += 1
      blocks.push(this.chartBlock(chartIndex, chart))
      blocks.push(this.caption(chart.caption))
      if (chart.note) blocks.push(this.figureNote(chart.note))
    }

    return this.toDocx(blocks.join(''), charts, coverImage, {
      reportTitle: data.cover.title,
      reportNumber: data.cover.reportNumber,
    })
  }

  /* ---------------- 文档块构造 ---------------- */

  private p(style: string, text: string, options: { align?: 'left' | 'center' | 'right'; keepNext?: boolean; bold?: boolean } = {}): string {
    const jc = options.align ? `<w:jc w:val="${options.align}"/>` : ''
    const keep = options.keepNext ? '<w:keepNext/>' : ''
    const bold = options.bold ? '<w:b/>' : ''
    const run = text === '' ? '' : `<w:r><w:rPr>${bold}</w:rPr><w:t xml:space="preserve">${this.xml(text)}</w:t></w:r>`
    return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${keep}${jc}</w:pPr>${run}</w:p>`
  }

  private h1(text: string): string {
    return this.p('Heading1', text, { keepNext: true })
  }

  private h2(text: string): string {
    return this.p('Heading2', text, { keepNext: true })
  }

  /** 声明条目：模板用「•」行首符号 + 加粗，不做首行缩进。 */
  private bullet(text: string): string {
    return this.p('Bullet', `• ${text}`, { bold: true })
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
    /* 每一行都禁止跨页拆分（含表头行）：宽表的数字行被拆成两页后无法对位阅读。 */
    const row = (cells: string, header = false): string =>
      `<w:tr><w:trPr>${header ? '<w:tblHeader/>' : ''}<w:cantSplit/></w:trPr>${cells}</w:tr>`
    const headerRow = row(headers.map((h, i) => cell(h, i, true, false)).join(''), true)
    const bodyRows = rows.map((source, rowIndex) => {
      const isLast = rowIndex === rows.length - 1
      const cells = Array.from({ length: columns }, (_, col) => {
        const value = source[col]
        return cell(value == null ? '' : String(value), col, false, isLast)
      }).join('')
      return row(cells)
    }).join('')
    return `<w:tbl><w:tblPr><w:tblW w:w="${CONTENT_WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/>`
      + '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="B8CCE0"/><w:left w:val="single" w:sz="4" w:color="B8CCE0"/><w:bottom w:val="single" w:sz="4" w:color="B8CCE0"/><w:right w:val="single" w:sz="4" w:color="B8CCE0"/><w:insideH w:val="single" w:sz="4" w:color="B8CCE0"/><w:insideV w:val="single" w:sz="4" w:color="B8CCE0"/></w:tblBorders>'
      + '<w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr>'
      + `<w:tblGrid>${scaled.map(width => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`
      + `${headerRow}${bodyRows}</w:tbl>`
      + '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:rPr><w:sz w:val="8"/></w:rPr></w:pPr></w:p>'
  }

  /**
   * 把列宽比例缩放到正文宽度，保证表格不超出页面。
   *
   * 列数 ≥ 9 的表格（建材生产 10 列、运输/建造 9 列）如果列宽之和超过 CONTENT_WIDTH，
   * Word 会按 tblW 二次缩放，8pt 数字被挤成多行、小数点无法对齐；因此这里统一按比例
   * 压缩到正文宽度，并保证压缩后每列仍不低于 320 twips（约 0.56cm）。
   */
  private scaleWidths(widths: readonly number[], columns: number): number[] {
    return fitTwipsWidths(widths, columns, CONTENT_WIDTH)
  }

  /** 图注段落：居中灰色小字（Caption 样式），按输出顺序编号 图 3-x。 */
  private caption(text: string): string {
    return this.p('Caption', text)
  }

  /** 图下注释：承接图注说明回收项等特殊口径（如「不计入」）。 */
  private figureNote(text: string): string {
    return this.p('FigureNote', `注：${text}`)
  }

  /**
   * 图表占位：以 DrawingML 内联图形引用 word/charts/chartN.xml。
   * 环形图取 5in×2.6in、柱状/条形图取 6in×2.4in，单图约占 1/4~1/3 页，
   * 保证两个小节各占一页左右、整份报告从 4 页增加到 5 页，不显著拉长篇幅。
   */
  private chartBlock(index: number, chart: ReportChart): string {
    const [cx, cy] = chart.kind === 'doughnut' ? [4572000, 2377440] : [5486400, 2194560]
    /* keepLines：图表段落不允许跨页拆分，否则落在页尾时 Word 会把内联图形整段丢掉；
       keepNext：图、图注、注释三段落粘在一起，避免图在本页而图注被挤到下一页。 */
    return `<w:p><w:pPr><w:keepLines/><w:keepNext/><w:jc w:val="center"/><w:spacing w:before="60" w:after="0"/></w:pPr><w:r><w:drawing>`
      + `<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/>`
      + `<wp:docPr id="${100 + index}" name="${this.xml(chart.caption)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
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
    charts: ReportChart[],
    coverImage: Buffer | null,
    header: { reportTitle: string; reportNumber: string },
  ): Buffer {
    const zip = new AdmZip()
    if (coverImage) zip.addFile('word/media/model.png', coverImage)
    charts.forEach((chart, index) => {
      zip.addFile(`word/charts/chart${index + 1}.xml`, Buffer.from(this.chartXml(chart)))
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
      + '<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="120" w:line="360" w:lineRule="auto"/><w:ind w:left="0" w:firstLine="0"/><w:jc w:val="both"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="180"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="60" w:after="40"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="18"/><w:color w:val="595959"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="FigureNote"><w:name w:val="Figure Note"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="120"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="16"/><w:color w:val="7F7F7F"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="16"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="CoverTitle"><w:name w:val="Cover Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="2400" w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="CoverSubtitle"><w:name w:val="Cover Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="720"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="30"/><w:color w:val="2F5597"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="CoverMeta"><w:name w:val="Cover Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="120"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="22"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="HeaderFooter"><w:name w:val="Header Footer"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:rPr><w:sz w:val="16"/><w:color w:val="7F7F7F"/></w:rPr></w:style>'
      + '</w:styles>'))

    zip.addFile('word/document.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="${PAGE_WIDTH}" w:h="${PAGE_HEIGHT}"/><w:pgMar w:top="${MARGIN_Y}" w:right="${MARGIN_X}" w:bottom="${MARGIN_Y}" w:left="${MARGIN_X}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`))
    return zip.toBuffer()
  }

  /**
   * 单个图表部件（word/charts/chartN.xml）。
   * 环形图用 <c:doughnutChart>（无坐标轴，右侧图例 + 百分比标签）；
   * 阶段排放/成本对比用 <c:barChart>，barDir=bar 为横向条形、col 为纵向柱状，
   * 回收负值通过逐点 <c:dPt> 换成绿色，正值沿用报告主色。
   */
  private chartXml(chart: ReportChart): string {
    const categories = chart.labels.map((label, index) => `<c:pt idx="${index}"><c:v>${this.xml(label)}</c:v></c:pt>`).join('')
    const values = chart.values.map((value, index) => `<c:pt idx="${index}"><c:v>${this.chartValue(value)}</c:v></c:pt>`).join('')
    const formatCode = this.chartFormatCode(chart)
    const series = this.chartSeriesXml(chart, categories, values, formatCode)
    const plot = chart.kind === 'doughnut'
      ? `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`
      : `<c:barChart><c:barDir val="${chart.direction === 'vertical' ? 'col' : 'bar'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="80"/><c:axId val="10"/><c:axId val="20"/></c:barChart>`
    const axes = chart.kind === 'bar' ? this.chartAxesXml(chart) : ''
    const legend = chart.kind === 'doughnut' ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : ''
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
      + `<c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>${plot}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/></c:chart></c:chartSpace>`
  }

  private chartSeriesXml(chart: ReportChart, categories: string, values: string, formatCode: string): string {
    const tx = `<c:tx><c:v>${this.xml(chart.title)}</c:v></c:tx>`
    const cat = `<c:cat><c:strLit><c:ptCount val="${chart.labels.length}"/>${categories}</c:strLit></c:cat>`
    const val = `<c:val><c:numLit><c:formatCode>${formatCode}</c:formatCode><c:ptCount val="${chart.values.length}"/>${values}</c:numLit></c:val>`
    if (chart.kind === 'doughnut') {
      /* 环形图逐扇区上色（同色系三色），白色描边把扇区分开。 */
      const points = chart.labels.map((_, index) => {
        const color = chart.colors?.[index] ?? REPORT_CHART_COLORS.slices[index % REPORT_CHART_COLORS.slices.length]
        return `<c:dPt><c:idx val="${index}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${this.srgb(color)}"/></a:solidFill>`
          + '<a:ln w="9525"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>'
      }).join('')
      const labels = '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/></c:dLbls>'
      return `<c:ser><c:idx val="0"/><c:order val="0"/>${tx}${points}${labels}${cat}${val}</c:ser>`
    }
    /* 柱状/条形图：回收等负值逐点改成绿色，其余沿用系列主色（蓝）。 */
    const points = chart.values.map((value, index) => value < 0
      ? `<c:dPt><c:idx val="${index}"/><c:invertIfNegative val="0"/><c:spPr><a:solidFill><a:srgbClr val="${this.srgb(REPORT_CHART_COLORS.negative)}"/></a:solidFill></c:spPr></c:dPt>`
      : '').join('')
    return `<c:ser><c:idx val="0"/><c:order val="0"/>${tx}`
      + `<c:spPr><a:solidFill><a:srgbClr val="${this.srgb(REPORT_CHART_COLORS.positive)}"/></a:solidFill></c:spPr>`
      + `<c:invertIfNegative val="0"/>${points}${cat}${val}</c:ser>`
  }

  /** 坐标轴：横向条形图分类轴在左、数值轴在下；纵向柱状图分类轴在下、数值轴在左。 */
  private chartAxesXml(chart: ReportChart): string {
    const horizontal = chart.direction !== 'vertical'
    const formatCode = this.chartFormatCode(chart)
    return `<c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>`
      + `<c:axPos val="${horizontal ? 'l' : 'b'}"/><c:crossAx val="20"/><c:crosses val="autoZero"/><c:auto val="1"/>`
      + `<c:lblAlgn val="${horizontal ? 'r' : 'ctr'}"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
      + '<c:valAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>'
      + `<c:axPos val="${horizontal ? 'b' : 'l'}"/><c:majorGridlines/><c:numFmt formatCode="${formatCode}" sourceLinked="0"/>`
      + '<c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>'
  }

  private chartFormatCode(chart: ReportChart): string {
    return chart.decimals > 0 ? `0.${'0'.repeat(chart.decimals)}` : '0'
  }

  /** 图表数值：消除浮点长尾（如 0.30000000000000004），保证 chart.xml 干净。 */
  private chartValue(value: number): string {
    if (!Number.isFinite(value)) return '0'
    return String(Number(value.toFixed(6)))
  }

  private srgb(color: string): string {
    return color.replace('#', '').toUpperCase()
  }

  private xml(value: string) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  }
}