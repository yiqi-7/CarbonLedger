import { Injectable } from '@nestjs/common'
import type { ReportSnapshot } from '@carbonledger/shared'
import AdmZip from 'adm-zip'
import sharp from 'sharp'
import { CHART_HEIGHT, CHART_WIDTH, chartSvg } from './chart-svg'
import { fitTwipsWidths } from './column-fit'
import {
  buildReportData,
  PROJECT_TABLE_HEADERS,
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

/**
 * 分析图在 Word 里的显示尺寸：宽 6.1 英寸（5577840 EMU），按 SVG 画布 1200:620 的比例
 * 折算高度约 3.15 英寸。图片本身 2x 生成（1200×620），在 Word/WPS 里显示一致且清晰。
 */
/* 图表统一按正文宽度嵌入（同一套 1200×620 画布，比例一致，避免大小不一）。 */
const CHART_IMAGE_CX = CONTENT_WIDTH * 635
const CHART_IMAGE_CY = Math.round(CHART_IMAGE_CX * CHART_HEIGHT / CHART_WIDTH)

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
    blocks.push(this.pageBreak())

    /* ---------- 声明与签署 ---------- */
    blocks.push(this.h1(SECTION_TITLES.declaration))
    for (const line of data.declaration) blocks.push(this.bullet(line))
    blocks.push(this.table(['编制人', '审核人', '批准人'], [[
      data.cover.compiler,
      data.cover.reviewer,
      data.cover.approver,
    ]], WIDTHS.sign, { headerFill: true }))

    /* 模板 12.10 版：项目图片放在「声明与签署」下方的方框里（无图时显示占位文字）。 */
    blocks.push(this.projectImageBox(coverImage))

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

    /* 模板 12.10 版新增「4. 碳排放总量及强度指标」：一行六列。 */
    /* 模板 12.10 版：第 4~6 章用「1,2,3,…」编号列表（起始编号 4），文字里不再手写序号。 */
    blocks.push(this.h1Numbered(SECTION_TITLES.indicators))
    blocks.push(this.table(data.indicators.headers, data.indicators.rows, data.indicators.widths, {
      fontSize: 14,
      numeric: data.indicators.numeric,
      headerFill: true,
    }))

    /*
     * 分析页四张图：碳排放分析图（排放构成环形图 + 各阶段排放与回收减碳条形图）、
     * 成本分析图（阶段成本对比柱状图 + 成本构成环形图）。
     * 图形先由纯函数生成 SVG，再经 sharp 栅格化为 PNG 嵌入，避免 Word 原生图表的
     * 标签重叠、坐标轴旋转与外框问题；图注（图 3-x）用 Caption 样式放在图下方。
     */
    const charts = [...data.charts.emission, ...data.charts.cost]
    const chartImages = await Promise.all(charts.map(chart => this.chartPng(chart)))
    let chartIndex = 0
    blocks.push(this.h1Numbered(SECTION_TITLES.emissionChart))
    for (const chart of data.charts.emission) {
      chartIndex += 1
      blocks.push(this.chartBlock(chartIndex, chart))
      blocks.push(this.caption(chart.caption))
      if (chart.note) blocks.push(this.figureNote(chart.note))
    }
    blocks.push(this.h1Numbered(SECTION_TITLES.costChart))
    for (const chart of data.charts.cost) {
      chartIndex += 1
      blocks.push(this.chartBlock(chartIndex, chart))
      blocks.push(this.caption(chart.caption))
      if (chart.note) blocks.push(this.figureNote(chart.note))
    }

    return this.toDocx(blocks.join(''), chartImages, coverImage, {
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

  /**
   * 章标题（模板 4~6 章）：用 Word 自动编号列表（编号样式 1,2,3…，起始编号 4），
   * 去掉文字里手写的「4. 」「5. 」「6. 」前缀，由 numPr 渲染序号。
   */
  private h1Numbered(text: string): string {
    const title = this.xml(text.replace(/^\d+\.\s*/, ''))
    return '<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
      + '<w:keepNext/></w:pPr>'
      + `<w:r><w:t xml:space="preserve">${title}</w:t></w:r></w:p>`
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
   * 分析图：内联图片引用 word/media/chartN.png（由 chart-svg.ts 的 SVG 经 sharp 栅格化）。
   * keepLines：图表段落不允许跨页拆分，否则落在页尾时 Word 会把内联图形整段丢掉；
   * keepNext：图、图注、注释三段落粘在一起，避免图在本页而图注被挤到下一页。
   */
  private chartBlock(index: number, chart: ReportChart): string {
    const name = this.xml(chart.caption)
    return `<w:p><w:pPr><w:keepLines/><w:keepNext/><w:jc w:val="center"/><w:spacing w:before="240" w:after="0"/></w:pPr><w:r><w:drawing>`
      + `<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${CHART_IMAGE_CX}" cy="${CHART_IMAGE_CY}"/>`
      + `<wp:docPr id="${200 + index}" name="${name}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
      + '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
      + `<pic:nvPicPr><pic:cNvPr id="${300 + index}" name="chart${index}.png"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="chartImage${index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${CHART_IMAGE_CX}" cy="${CHART_IMAGE_CY}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln><a:noFill/></a:ln></pic:spPr>`
      + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
  }

  /** SVG（纯函数生成）→ PNG：白底铺平去掉 alpha，2x 位图嵌入 docx。 */
  private async chartPng(chart: ReportChart): Promise<Buffer> {
    return sharp(Buffer.from(chartSvg(chart, { hideTitle: true }), 'utf8'))
      .flatten({ background: '#FFFFFF' })
      .png({ compressionLevel: 9 })
      .toBuffer()
  }



  /**
   * 项目图片框：单格表格加细边框，图片按比例装进框内并居中；
   * 没有图片时按模板填「项目图片位置」占位文字。
   */
  private projectImageBox(image: Buffer | null): string {
    const border = '<w:top w:val="single" w:sz="6" w:color="000000"/><w:left w:val="single" w:sz="6" w:color="000000"/>'
      + '<w:bottom w:val="single" w:sz="6" w:color="000000"/><w:right w:val="single" w:sz="6" w:color="000000"/>'
    const boxHeight = 4600
    let content: string
    if (image) {
      const width = image.readUInt32BE(16)
      const height = image.readUInt32BE(20)
      /* 图片四周留 120 twips 内边距。 */
      const maxCx = (CONTENT_WIDTH - 480) * 635
      const maxCy = (boxHeight - 240) * 635
      const scale = Math.min(maxCx / width, maxCy / height)
      const cx = Math.round(width * scale)
      const cy = Math.round(height * scale)
      content = '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:drawing>'
        + '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">'
        + `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="101" name="项目图片"/>`
        + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        + '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="model.png"/>'
        + '<pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="coverImage"/>'
        + '<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/>'
        + `<a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln><a:noFill/></a:ln></pic:spPr></pic:pic>`
        + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    } else {
      content = '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/><w:rPr><w:color w:val="B07A00"/><w:sz w:val="24"/></w:rPr></w:pPr>'
        + '<w:r><w:rPr><w:color w:val="B07A00"/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">项目图片位置</w:t></w:r></w:p>'
    }
    return '<w:tbl><w:tblPr><w:tblW w:w="' + CONTENT_WIDTH + '" w:type="dxa"/><w:jc w:val="center"/><w:tblLayout w:type="fixed"/>'
      + `<w:tblBorders>${border}</w:tblBorders><w:tblCellMar><w:top w:w="120" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/>`
      + '<w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>'
      + `<w:tblGrid><w:gridCol w:w="${CONTENT_WIDTH}"/></w:tblGrid>`
      + `<w:tr><w:trPr><w:trHeight w:val="${boxHeight}" w:hRule="atLeast"/><w:cantSplit/></w:trPr>`
      + `<w:tc><w:tcPr><w:tcW w:w="${CONTENT_WIDTH}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${content}</w:tc></w:tr></w:tbl>`
      + '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:rPr><w:sz w:val="8"/></w:rPr></w:pPr></w:p>'
  }

  private toDocx(
    body: string,
    chartImages: Buffer[],
    coverImage: Buffer | null,
    header: { reportTitle: string; reportNumber: string },
  ): Buffer {
    const zip = new AdmZip()
    if (coverImage) zip.addFile('word/media/model.png', coverImage)
    chartImages.forEach((image, index) => {
      zip.addFile(`word/media/chart${index + 1}.png`, image)
    })

    zip.addFile('[Content_Types].xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`))
    zip.addFile('_rels/.rels', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'))
    zip.addFile('word/_rels/document.xml.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/><Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${coverImage ? '<Relationship Id="coverImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/model.png"/>' : ''}${chartImages.map((_, index) => `<Relationship Id="chartImage${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/chart${index + 1}.png"/>`).join('')}</Relationships>`))

    zip.addFile('word/header1.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="HeaderFooter"/><w:jc w:val="right"/></w:pPr><w:r><w:t xml:space="preserve">${this.xml(header.reportTitle)}</w:t></w:r></w:p></w:hdr>`))
    zip.addFile('word/footer1.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="HeaderFooter"/><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">第 </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve"> 页</w:t></w:r></w:p></w:ftr>`))

    zip.addFile('word/numbering.xml', Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
      + '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="4"/><w:numFmt w:val="decimal"/><w:suff w:val="space"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="left" w:pos="312"/></w:tabs><w:ind w:left="0" w:firstLine="0"/></w:pPr></w:lvl></w:abstractNum>'
      + '<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="420"/></w:pPr><w:rPr><w:rFonts w:ascii="宋体" w:eastAsia="宋体" w:hAnsi="宋体"/></w:rPr></w:lvl></w:abstractNum>'
      + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>'))
    zip.addFile('word/styles.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
      + '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="264" w:lineRule="auto"/><w:snapToGrid/></w:pPr></w:pPrDefault></w:docDefaults>'
      + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="264" w:lineRule="auto"/><w:snapToGrid/><w:jc w:val="left"/></w:pPr><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Body"><w:name w:val="Body Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="264" w:lineRule="auto"/><w:snapToGrid/><w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="24"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="264" w:lineRule="auto"/><w:snapToGrid/><w:ind w:left="0" w:firstLine="241" w:firstLineChars="100"/><w:jc w:val="left"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="120" w:line="264" w:lineRule="auto"/><w:snapToGrid/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="120" w:line="264" w:lineRule="auto"/><w:snapToGrid/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>'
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

  private xml(value: string) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  }
}
