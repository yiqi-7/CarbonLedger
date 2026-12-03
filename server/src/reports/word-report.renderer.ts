import { Injectable } from '@nestjs/common'
import ExcelJS from 'exceljs'
import type { CalcVersionSnapshot } from '@carbonledger/shared'
import AdmZip from 'adm-zip'
import { reportImagePng } from './report-image'

/** 报告统一占位符：空值、非数字、越界值一律显示为“—”。 */
const DASH = '—'

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 报告统一的数字格式化：固定小数位并四舍五入，消除二进制浮点长尾（如 23.999999999999996）、
 * NaN/Infinity/undefined 与科学计数法；空值回退为 fallback（默认“—”），负零归一为“0”。
 */
function formatNumber(value: unknown, digits: number, fallback: string = DASH): string {
  const numeric = toFiniteNumber(value)
  if (numeric === null || Math.abs(numeric) >= 1e21) return fallback
  const text = numeric.toFixed(digits)
  return /^-0(?:\.0+)?$/.test(text) ? text.slice(1) : text
}

/** 排放量 / 减碳量：3 位小数 */
const emissionText = (value: unknown) => formatNumber(value, 3)
/** 排放因子 / 回收因子 / 回收系数：3 位小数 */
const factorText = (value: unknown) => formatNumber(value, 3)
/** 成本（万元）：2 位小数 */
const wanYuanText = (value: unknown) => formatNumber(value, 2)
/** 金额（元）：2 位小数（运输总价四舍五入消除浮点误差） */
const yuanText = (value: unknown) => formatNumber(value, 2)
/** 占比（%）：1 位小数 */
const percentText = (value: unknown) => formatNumber(value, 1)
/** 单位面积排放（kgCO₂e/㎡）：2 位小数 */
const unitAreaText = (value: unknown) => formatNumber(value, 2)
/** 单位碳排放成本（元/tCO₂e）：0 位小数 */
const unitCostText = (value: unknown) => formatNumber(value, 0)
/** 用量 / 运距 / 台班数等数量：最多 3 位小数并去掉无意义的尾零 */
const quantityText = (value: unknown) =>
  formatNumber(value, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')

export interface WordReportMetadata {
  reportNumber: string
  compilingOrganization: string
  commissioningOrganization: string
  baselineStart: string
  baselineEnd: string
  issueDate: string
  compiler?: string
  reviewer?: string
  approver?: string
}

/** Creates a standards-structured DOCX using Office Open XML parts. */
@Injectable()
export class WordReportRenderer {
  async render(snapshot: CalcVersionSnapshot, metadata: WordReportMetadata): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('内容')
    sheet.columns = [{ width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 22 }, { width: 18 }]
    const project = snapshot.project
    const summary = snapshot.summary
    const projectAddress = [project.province, project.cityDistrict, project.address]
      .map(part => (part ?? '').trim())
      .filter(Boolean)
      .join(' ')
    const buildingArea = toFiniteNumber(project.buildingArea) ?? 0
    const transportQuantity = snapshot.transportRecords.reduce((sum, item) => sum + item.transportQuantity, 0)
    const transportCost = snapshot.transportRecords.reduce((sum, item) => sum + item.transportTotalPrice, 0)
    const constructionCost = snapshot.constructionRecords.reduce((sum, item) => sum + item.totalPrice, 0)
    const gridFactor = toFiniteNumber(project.gridEmissionFactor)
    sheet.addRow(['建筑碳排放及成本计算分析报告'])
    sheet.addRow([`报告编号：${metadata.reportNumber || `GB/T51366-2019-${project.projectName}`}`])
    sheet.addRow([`编制单位：${metadata.compilingOrganization || '【填写】'}`])
    sheet.addRow([`委托单位：${metadata.commissioningOrganization || '【填写】'}`])
    sheet.addRow([`核算基准期：${metadata.baselineStart || '【填写】'} — ${metadata.baselineEnd || '【填写】'}`])
    sheet.addRow([`签发日期：${metadata.issueDate || '【填写】'}`])
    sheet.addRow([])
    sheet.addRow(['声明与签署'])
    sheet.addRow(['核算声明：本报告为施工开工前的成本和碳计算，是依据设计文件和施工方案开展的碳排放预测、成本平衡、方案比选和目标制定。'])
    sheet.addRow(['活动数据来源于项目原始记录与资料凭证，报告数据、参数、假设、排除项已如实披露，数据来源可追溯。'])
    sheet.addRow(['围绕建材生产、建材运输、建筑建造、回收与再利用四个阶段，形成“计算—分析—比选—优化—评价”的管理闭环。'])
    sheet.addRow([`编制人：${metadata.compiler || '【填写】'}`, `审核人：${metadata.reviewer || '【填写】'}`, `批准人：${metadata.approver || '【填写】'}`])
    sheet.addRow(['项目现场踏勘日期：【填写】', `工程地点：${projectAddress || '【填写】'}`, `报告签发单位：${metadata.compilingOrganization || '【填写】'}`])
    this.addSection(sheet, '1. 项目概况')
    this.addTable(sheet, ['字段', '内容'], [
      ['项目名称', project.projectName],
      ['项目地址', projectAddress],
      ['建筑类型/功能', project.buildingType],
      ['地上/地下建筑面积（m²）', this.areaSplit(project)],
      ['结构形式', project.structureType],
      ['设计使用年限（年）', project.designLife],
      ['核算期（年）', project.accountingPeriod || `${project.startDate}—${project.plannedCompletionDate}`],
      ['主要能源系统', project.primaryEnergySystems || ''],
      ['电网排放因子及年份', `${gridFactor === null ? DASH : factorText(gridFactor)}${project.gridEmissionFactorYear ? `（${project.gridEmissionFactorYear} 年）` : ''}`],
    ])
    this.addSection(sheet, '2. 建筑碳排放与成本计算')
    this.addTable(sheet, ['材料名称', '类型', '用量', '碳排放因子', '碳排放量（tCO₂e）', '市场价（元）', '成交价（元）', '总价（万元）', '回收因子', '回收系数'], [
      ...snapshot.buildMaterials.map(item => [
        item.materialName,
        item.type,
        `${quantityText(item.quantity)} ${item.unit}`,
        factorText(item.emissionFactor),
        emissionText(item.emissionAmount),
        yuanText(item.marketPrice),
        yuanText(item.unitPrice),
        wanYuanText(item.totalPrice),
        factorText(item.recyclingFactor),
        factorText(item.recyclingCoefficient),
      ]),
      ['汇总', '', '', '', emissionText(summary.build.totalEmission), '', '', wanYuanText(summary.build.totalMaterialCost), '', ''],
    ])
    this.addTable(sheet, ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '碳排放因子（kgCO₂e/t·km）', '碳排放量（tCO₂e）', '运输单价（元）', '运输总价（元）'], [
      ...snapshot.transportRecords.map(item => [
        item.vehicleName,
        item.transportedMaterial,
        quantityText(item.transportQuantity),
        quantityText(item.transportDistance),
        item.energyType,
        factorText(item.emissionFactor),
        emissionText(item.emissionAmount),
        yuanText(item.transportUnitPrice),
        yuanText(item.transportTotalPrice * 10000),
      ]),
      ['汇总', '', quantityText(transportQuantity), '', '', '', emissionText(summary.transport.totalEmission), '', yuanText(transportCost * 10000)],
    ])
    this.addTable(sheet, ['机械名称', '台班数', '能源类型', '单位台班能耗', '能源总耗', '碳排放因子', '碳排放量（tCO₂e）', '台班单价（元）', '台班总价（万元）'], [
      ...snapshot.constructionRecords.map(item => [
        item.machineryName,
        quantityText(item.shiftCount),
        item.energyType,
        `${quantityText(item.energyPerShift)} ${item.energyUnit}`,
        `${quantityText(item.totalEnergy)} ${item.energyUnit}`,
        factorText(item.emissionFactor),
        emissionText(item.emissionAmount / 1000),
        yuanText(item.shiftUnitPrice),
        wanYuanText(item.totalPrice),
      ]),
      ['汇总', quantityText(summary.construction.totalShiftCount), '', '', '', '', emissionText(summary.construction.totalEmission / 1000), '', wanYuanText(constructionCost)],
    ])
    this.addTable(sheet, ['回收材料', '材料类别', '回收量', '回收因子', '回收系数', '回收减碳量（tCO₂e）', '回收单价（元）', '回收残值（万元）'], [
      ...snapshot.recyclingRecords.map(item => [
        item.materialName,
        item.materialType,
        `${quantityText(item.recyclingQuantity)} ${item.unit}`,
        factorText(item.recyclingFactor),
        factorText(item.recyclingCoefficient),
        emissionText(item.reductionAmount),
        yuanText(item.recyclingUnitPrice),
        wanYuanText(item.residualValue),
      ]),
      ['汇总', '', quantityText(summary.recycling.totalRecyclingQuantity), '', '', emissionText(summary.recycling.totalReduction), '', wanYuanText(summary.recycling.estimatedResidualValue)],
    ])
    this.addSection(sheet, '3. 数据汇总')
    const stages = [
      { name: '建材生产', emission: summary.build.totalEmission },
      { name: '建材运输', emission: summary.transport.totalEmission },
      { name: '建筑建造', emission: summary.construction.totalEmission / 1000 },
    ]
    const lifecycleCosts = [
      summary.build.totalMaterialCost,
      transportCost,
      constructionCost,
      -summary.recycling.estimatedResidualValue,
    ]
    const grossEmission = stages.reduce((sum, stage) => sum + Math.max(0, stage.emission), 0)
    const positiveCost = lifecycleCosts.reduce((sum, value) => sum + Math.max(0, value), 0)
    const totalCost = lifecycleCosts.reduce((sum, value) => sum + value, 0)
    const netEmission = summary.emission.netEmission
    const lifecycle = [...stages, { name: '回收与再利用', emission: -summary.recycling.totalReduction }]
    const unitAreaEmission = (emission: number) => buildingArea > 0 ? unitAreaText(emission * 1000 / buildingArea) : DASH
    const costPerEmission = (emission: number, cost: number) => emission > 0 ? unitCostText(cost * 10000 / emission) : DASH
    // 占比以“正值阶段之和”为分母，回收阶段保留负占比（与其排放/成本符号一致）。
    const emissionShare = (emission: number) => grossEmission > 0 ? percentText(emission / grossEmission * 100) : DASH
    const costShare = (cost: number) => positiveCost > 0 ? percentText(cost / positiveCost * 100) : DASH
    this.addTable(sheet, ['阶段', '碳排放总量（tCO₂e）', '单位面积排放（kgCO₂e/㎡）', '成本（万元）', '单位碳排放成本（元/tCO₂e）', '碳排放占比（%）', '成本占比（%）'], [
      ...lifecycle.map((stage, index) => [
        stage.name,
        emissionText(stage.emission),
        unitAreaEmission(stage.emission),
        wanYuanText(lifecycleCosts[index]),
        costPerEmission(stage.emission, lifecycleCosts[index]),
        emissionShare(stage.emission),
        costShare(lifecycleCosts[index]),
      ]),
      ['汇总', emissionText(netEmission), unitAreaEmission(netEmission), wanYuanText(totalCost), costPerEmission(netEmission, totalCost), grossEmission > 0 ? percentText(100) : DASH, positiveCost > 0 ? percentText(100) : DASH],
    ])
    sheet.addRow([])
    this.addSection(sheet, '4. 分析与优化建议')
    sheet.addRow(['碳排放构成', ...lifecycle.map(stage => `${stage.name}: ${emissionText(stage.emission)} tCO₂e (${grossEmission > 0 ? `${emissionShare(stage.emission)}%` : DASH})`)])
    sheet.addRow(['成本构成', ...lifecycleCosts.map((value, index) => `${lifecycle[index]?.name ?? '阶段'}: ${wanYuanText(value)} 万元`)])
    sheet.addRow(['优化建议', '优先核查排放占比高的建材与运输方式；结合替代材料、运输距离、施工机械能效及回收方案进行情景比选。'])

    const tables = sheet.getSheetValues().slice(1) as unknown[][]
    const coverImage = await reportImagePng(snapshot.project.modelImage)
    return this.toDocx(this.workbookToBody(tables, coverImage), [
      { title: '碳排放分析图（tCO₂e）', labels: lifecycle.map(stage => stage.name), values: lifecycle.map(stage => stage.emission) },
      { title: '成本分析图（万元）', labels: lifecycle.map(stage => stage.name), values: lifecycleCosts },
    ], coverImage)
  }

  /** 地上/地下面积缺失时回退到总建筑面积，完全缺失时显示“未填写”，避免出现“ / ”。 */
  private areaSplit(project: CalcVersionSnapshot['project']): string {
    const above = toFiniteNumber(project.aboveGroundArea)
    const below = toFiniteNumber(project.belowGroundArea)
    if (above !== null && below !== null) return `${quantityText(above)} / ${quantityText(below)}`
    if (above !== null || below !== null) {
      return `${above === null ? '未填写' : quantityText(above)} / ${below === null ? '未填写' : quantityText(below)}`
    }
    const total = toFiniteNumber(project.buildingArea)
    if (total !== null && total > 0) return `总建筑面积 ${quantityText(total)} m²（未填写地上/地下分区）`
    return '未填写'
  }

  private addSection(sheet: ExcelJS.Worksheet, title: string) {
    sheet.addRow([])
    sheet.addRow([title])
  }

  private addTable(sheet: ExcelJS.Worksheet, headers: unknown[], rows: unknown[][]) {
    sheet.addRow([])
    sheet.addRow(headers)
    for (const row of rows) sheet.addRow(row)
    sheet.addRow([])
  }

  private workbookToBody(rows: unknown[][], coverImage: Buffer | null = null): string {
    const blocks: string[] = []
    let tableRows: string[][] = []
    const flushTable = () => {
      if (!tableRows.length) return
      const columnCount = Math.max(...tableRows.map(row => row.length))
      const grid = `<w:tblGrid>${Array.from({ length: columnCount }, () => '<w:gridCol w:w="1200"/>').join('')}</w:tblGrid>`
      const body = tableRows.map((row, index) => {
        const cells = Array.from({ length: columnCount }, (_, col) => row[col] ?? '')
        return `<w:tr>${cells.map(text => `<w:tc><w:tcPr>${index === 0 ? '<w:shd w:fill="D9EAF7"/>' : ''}<w:tcW w:w="1200" w:type="dxa"/></w:tcPr><w:p><w:r>${index === 0 ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${this.xml(text)}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`
      }).join('')
      blocks.push(`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>${grid}${body}</w:tbl>`)
      tableRows = []
    }
    for (const values of rows) {
      const cells = (values ?? []).slice(1).map(value => value == null ? '' : String(value))
      const nonEmpty = cells.filter(value => value !== '')
      if (!nonEmpty.length) {
        flushTable()
        blocks.push('<w:p/>')
      } else if (nonEmpty.length === 1 && /^(建筑碳|声明|\d+\. )/.test(nonEmpty[0])) {
        flushTable()
        if (coverImage && nonEmpty[0] === '声明与签署') {
          blocks.push(this.coverImageDrawing(coverImage))
          blocks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        }
        const title = this.xml(nonEmpty[0])
        const size = nonEmpty[0].startsWith('建筑碳') ? 36 : 26
        blocks.push(`<w:p><w:pPr><w:keepNext/><w:spacing w:before="180" w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr><w:t>${title}</w:t></w:r></w:p>`)
      } else if (nonEmpty.length === 1 && /^(核算声明：|活动数据来源于|围绕建材生产)/.test(nonEmpty[0])) {
        flushTable()
        blocks.push(`<w:p><w:r><w:t xml:space="preserve">${this.xml(nonEmpty[0])}</w:t></w:r></w:p>`)
      } else {
        tableRows.push(cells)
      }
    }
    flushTable()
    return blocks.join('')
  }

  private coverImageDrawing(image: Buffer): string {
    // reportImagePng normalizes validated input to PNG; IHDR stores its dimensions.
    const width = image.readUInt32BE(16)
    const height = image.readUInt32BE(20)
    const scale = Math.min(5500000 / width, 3000000 / height)
    const cx = Math.round(width * scale)
    const cy = Math.round(height * scale)
    return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="100" name="项目模型图片"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="model.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="coverImage"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  }

  private toDocx(body: string, charts: { title: string; labels: string[]; values: number[] }[], coverImage: Buffer | null): Buffer {
    const zip = new AdmZip()
    if (coverImage) zip.addFile('word/media/model.png', coverImage)
    charts.forEach((chart, index) => {
      const id = index + 1
      const categories = chart.labels.map((label, i) => `<c:pt idx="${i}"><c:v>${this.xml(label)}</c:v></c:pt>`).join('')
      const values = chart.values.map((value, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(value) ? value : 0}</c:v></c:pt>`).join('')
      zip.addFile(`word/charts/chart${id}.xml`, Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${this.xml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${this.xml(chart.title)}</c:v></c:tx><c:cat><c:strLit><c:ptCount val="${chart.labels.length}"/>${categories}</c:strLit></c:cat><c:val><c:numLit><c:formatCode>0.00</c:formatCode><c:ptCount val="${chart.values.length}"/>${values}</c:numLit></c:val></c:ser><c:axId val="10"/><c:axId val="20"/></c:barChart><c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="20"/><c:crosses val="autoZero"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:numFmt formatCode="0.00" sourceLinked="0"/><c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`))
      body += `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="5500000" cy="3000000"/><wp:docPr id="${id}" name="${this.xml(chart.title)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="chart${id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    })
    zip.addFile('[Content_Types].xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${coverImage ? '<Default Extension="png" ContentType="image/png"/>' : ''}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${charts.map((_, index) => `<Override PartName="/word/charts/chart${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('')}</Types>`))
    zip.addFile('_rels/.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`))
    zip.addFile('word/_rels/document.xml.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${coverImage ? '<Relationship Id="coverImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/model.png"/>' : ''}${charts.map((_, index) => `<Relationship Id="chart${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart${index + 1}.xml"/>`).join('')}</Relationships>`))
    zip.addFile('word/styles.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="宋体" w:hAnsi="Arial"/><w:sz w:val="20"/></w:rPr></w:style></w:styles>`))
    zip.addFile('word/document.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="850"/></w:sectPr></w:body></w:document>`))
    return zip.toBuffer()
  }

  private xml(value: string) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  }
}
