import { Injectable } from '@nestjs/common'
import type { CalcVersionSnapshot } from '@carbonledger/shared'
import AdmZip from 'adm-zip'
import { reportImagePng } from './report-image'

/** 报告统一占位符：空值、非数字、越界值一律显示为“—”。 */
const DASH = '—'

/** A4 纵向，左右 2cm、上下 2.2cm 页边距，正文可用宽度 9638 twips。 */
const PAGE_WIDTH = 11906
const PAGE_HEIGHT = 16838
const MARGIN_X = 1134
const MARGIN_Y = 1247
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 报告统一的数字格式化：固定小数位并四舍五入，消除二进制浮点长尾、NaN/Infinity 与科学计数法；
 * 空值回退为 fallback（默认“—”），负零归一为“0”。
 */
function formatNumber(value: unknown, digits: number, fallback: string = DASH): string {
  const numeric = toFiniteNumber(value)
  if (numeric === null || Math.abs(numeric) >= 1e21) return fallback
  const text = numeric.toFixed(digits)
  return /^-0(?:\.0+)?$/.test(text) ? text.slice(1) : text
}

const emissionText = (value: unknown) => formatNumber(value, 3)
const factorText = (value: unknown) => formatNumber(value, 3)
const wanYuanText = (value: unknown) => formatNumber(value, 2)
const yuanText = (value: unknown) => formatNumber(value, 2)
const percentText = (value: unknown) => formatNumber(value, 1)
const unitAreaText = (value: unknown) => formatNumber(value, 2)
const unitCostText = (value: unknown) => formatNumber(value, 0)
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

/** 表格列宽比例（按内容分配，总和固定为正文宽度）。 */
const WIDTHS = {
  project: [2400, 7238],
  sign: [3213, 3213, 3212],
  build: [1900, 900, 1000, 950, 1050, 800, 800, 800, 700, 738],
  transport: [1750, 1300, 700, 700, 700, 1150, 1000, 800, 1538],
  construction: [1900, 700, 700, 1100, 1100, 950, 1000, 850, 1338],
  recycling: [1700, 1000, 1050, 900, 800, 1050, 1050, 1088],
  summary: [1500, 1500, 1500, 1100, 1400, 1000, 638],
  composition: [1200, 2109, 2109, 2109, 2111],
  appendix: [1600, 5638, 2400],
} as const

/**
 * Creates a standards-structured DOCX report.
 *
 * 文档骨架：封面 → 分页 → 声明与签署 → 分页 → 1 项目概况 → 2 各阶段计算 →
 * 3 数据汇总（含图表）→ 4 分析与优化建议 → 5 结论 → 附录 A。
 * 标题使用 Heading 样式，表格统一表题编号、表头重复、行不跨页，页眉页脚带报告名与页码。
 */
@Injectable()
export class WordReportRenderer {
  async render(snapshot: CalcVersionSnapshot, metadata: WordReportMetadata): Promise<Buffer> {
    const project = snapshot.project
    const summary = snapshot.summary
    const projectAddress = [project.province, project.cityDistrict, project.address]
      .map(part => (part ?? '').trim())
      .filter(Boolean)
      .join(' ')
    const buildingArea = toFiniteNumber(project.buildingArea) ?? 0
    const reportTitle = '建筑碳排放及成本计算分析报告'
    const reportNumber = metadata.reportNumber || `GB/T51366-2019-${project.projectName}`
    const gridFactor = toFiniteNumber(project.gridEmissionFactor)

    /* ---------- 数据口径：全部取自服务端 summary，保证与工作区页面一致 ---------- */
    const transportQuantity = snapshot.transportRecords.reduce((sum, item) => sum + item.transportQuantity, 0)
    const costById = new Map<string, number>()
    for (const stage of summary.cost?.costStages ?? []) {
      if (stage?.id) costById.set(stage.id, Number(stage.costWanYuan) || 0)
    }
    const buildCost = costById.get('build') ?? toFiniteNumber(summary.build?.totalMaterialCost) ?? 0
    const transportCost = costById.get('transport')
      ?? snapshot.transportRecords.reduce((sum, item) => sum + item.transportTotalPrice, 0)
    const constructionCost = costById.get('construction')
      ?? snapshot.constructionRecords.reduce((sum, item) => sum + item.totalPrice, 0)
    const recyclingCost = costById.get('recycling')
      ?? (summary.recycling?.estimatedResidualValue ? -Number(summary.recycling.estimatedResidualValue) : 0)
    const netCost = toFiniteNumber(summary.cost?.netCostWanYuan) ?? (buildCost + transportCost + constructionCost + recyclingCost)

    const stages = [
      { name: '建材生产', emission: Number(summary.build?.totalEmission) || 0, cost: buildCost },
      { name: '建材运输', emission: Number(summary.transport?.totalEmission) || 0, cost: transportCost },
      { name: '建筑建造', emission: (Number(summary.construction?.totalEmission) || 0) / 1000, cost: constructionCost },
    ]
    const recyclingEmission = -(Number(summary.recycling?.totalReduction) || 0)
    const grossEmission = stages.reduce((sum, stage) => sum + Math.max(0, stage.emission), 0)
    const positiveCost = stages.reduce((sum, stage) => sum + Math.max(0, stage.cost), 0)
    const netEmission = Number(summary.emission?.netEmission) || 0
    const lifecycle = [...stages, { name: '回收与再利用', emission: recyclingEmission, cost: recyclingCost }]

    /* 占比只按三阶段正值计算；回收减碳单独列示，不参与占比。 */
    const emissionShare = (emission: number) => grossEmission > 0 ? `${percentText(emission / grossEmission * 100)}` : DASH
    const costShare = (cost: number) => positiveCost > 0 ? `${percentText(cost / positiveCost * 100)}` : DASH
    const unitAreaEmission = (emission: number) => buildingArea > 0 ? unitAreaText(emission * 1000 / buildingArea) : DASH
    const costPerEmission = (emission: number, cost: number) => emission > 0 ? unitCostText(cost * 10000 / emission) : DASH

    const blocks: string[] = []

    /* ---------- 封面 ---------- */
    blocks.push(this.p('CoverTitle', reportTitle))
    blocks.push(this.p('CoverSubtitle', project.projectName))
    blocks.push(this.p('CoverMeta', `报告编号：${reportNumber}`))
    blocks.push(this.p('CoverMeta', `编制单位：${metadata.compilingOrganization || '【填写】'}`))
    blocks.push(this.p('CoverMeta', `委托单位：${metadata.commissioningOrganization || '【填写】'}`))
    blocks.push(this.p('CoverMeta', `核算基准期：${metadata.baselineStart || '【填写】'} — ${metadata.baselineEnd || '【填写】'}`))
    blocks.push(this.p('CoverMeta', `签发日期：${metadata.issueDate || '【填写】'}`))
    const coverImage = await reportImagePng(project.modelImage)
    if (coverImage) blocks.push(this.coverImageDrawing(coverImage))
    blocks.push(this.pageBreak())

    /* ---------- 声明与签署 ---------- */
    blocks.push(this.h1('声明与签署'))
    blocks.push(this.body('核算声明：本报告为施工开工前的成本和碳计算，是依据设计文件和施工方案开展的碳排放预测、成本平衡、方案比选和目标制定。'))
    blocks.push(this.body('活动数据来源于项目原始记录与资料凭证，报告数据、参数、假设、排除项已如实披露，数据来源可追溯。'))
    blocks.push(this.body('围绕建材生产、建材运输、建筑建造、回收与再利用四个阶段，形成“计算—分析—比选—优化—评价”的管理闭环。'))
    blocks.push(this.table(['编制人', '审核人', '批准人'], [[
      metadata.compiler || '【填写】',
      metadata.reviewer || '【填写】',
      metadata.approver || '【填写】',
    ]], WIDTHS.sign, { headerFill: true }))
    blocks.push(this.body(`项目现场踏勘日期：【填写】　工程地点：${projectAddress || '【填写】'}　报告签发单位：${metadata.compilingOrganization || '【填写】'}`))
    blocks.push(this.pageBreak())

    /* ---------- 1 项目概况 ---------- */
    blocks.push(this.h1('1 项目概况'))
    blocks.push(this.h2('1.1 项目基本信息'))
    blocks.push(this.caption('表 1-1 项目基本信息'))
    blocks.push(this.table(['字段', '内容'], [
      ['项目名称', project.projectName],
      ['项目地址', projectAddress || DASH],
      ['建筑类型/功能', project.buildingType || DASH],
      ['地上/地下建筑面积（m²）', this.areaSplit(project)],
      ['结构形式', project.structureType || DASH],
      ['设计使用年限（年）', project.designLife || DASH],
      ['核算期（年）', project.accountingPeriod || `${project.startDate ?? ''}—${project.plannedCompletionDate ?? ''}`],
      ['主要能源系统', project.primaryEnergySystems || DASH],
      ['电网排放因子及年份', `${gridFactor === null ? DASH : factorText(gridFactor)} kgCO₂e/kWh${project.gridEmissionFactorYear ? `（${project.gridEmissionFactorYear} 年）` : ''}`],
      ['总建筑面积（m²）', quantityText(buildingArea)],
    ], WIDTHS.project, { headerFill: true }))

    blocks.push(this.h2('1.2 核算依据与边界'))
    blocks.push(this.body('核算依据：《建筑碳排放计算标准》GB/T 51366-2019。'))
    blocks.push(this.body('排放因子来源：建材碳排放因子取自附录 D；各类运输方式碳排放因子取自附录 E；施工机械台班能源消耗取自附录 B。'))
    blocks.push(this.body(`电力排放因子：按项目所在省份匹配区域电网因子，取 ${gridFactor === null ? DASH : factorText(gridFactor)} kgCO₂e/kWh${project.gridEmissionFactorYear ? `（${project.gridEmissionFactorYear} 年公布值）` : ''}。`))
    blocks.push(this.body('核算边界：建材生产、建材运输、建筑建造、回收与再利用四个阶段。回收与再利用为减碳量，在汇总时抵扣净排放，单独列示，不参与排放占比计算。'))

    /* ---------- 2 建筑碳排放与成本计算 ---------- */
    blocks.push(this.h1('2 建筑碳排放与成本计算'))
    blocks.push(this.h2('2.1 建材生产阶段'))
    blocks.push(this.caption('表 2-1 建材生产阶段清单'))
    blocks.push(this.table(
      ['材料名称', '类型', '用量', '碳排放因子', '碳排放量（tCO₂e）', '市场价（元）', '成交价（元）', '总价（万元）', '回收因子', '回收系数'],
      [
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
        ['汇总', '', '', '', emissionText(summary.build?.totalEmission), '', '', wanYuanText(buildCost), '', ''],
      ],
      WIDTHS.build,
      { fontSize: 16, numeric: [4, 5, 6, 7, 8, 9], summaryRow: true },
    ))

    blocks.push(this.h2('2.2 建材运输阶段'))
    blocks.push(this.caption('表 2-2 建材运输阶段清单'))
    blocks.push(this.table(
      ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '碳排放因子（kgCO₂e/t·km）', '碳排放量（tCO₂e）', '运输单价（元/t·km）', '运输总价（元）'],
      [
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
        ['汇总', '', quantityText(transportQuantity), '', '', '', emissionText(summary.transport?.totalEmission), '', yuanText(transportCost * 10000)],
      ],
      WIDTHS.transport,
      { fontSize: 16, numeric: [2, 3, 5, 6, 7, 8], summaryRow: true },
    ))

    blocks.push(this.h2('2.3 建筑建造阶段'))
    blocks.push(this.caption('表 2-3 建筑建造阶段清单'))
    blocks.push(this.table(
      ['机械名称', '台班数', '能源类型', '单位台班能耗', '能源总耗', '碳排放因子', '碳排放量（tCO₂e）', '台班单价（元）', '台班总价（万元）'],
      [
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
        ['汇总', quantityText(summary.construction?.totalShiftCount), '', '', '', '', emissionText((summary.construction?.totalEmission ?? 0) / 1000), '', wanYuanText(constructionCost)],
      ],
      WIDTHS.construction,
      { fontSize: 16, numeric: [1, 3, 4, 5, 6, 7, 8], summaryRow: true },
    ))

    blocks.push(this.h2('2.4 回收与再利用阶段'))
    blocks.push(this.caption('表 2-4 回收与再利用阶段清单'))
    blocks.push(this.table(
      ['回收材料', '材料类别', '回收量', '回收因子', '回收系数', '回收减碳量（tCO₂e）', '回收单价（元）', '回收残值（万元）'],
      [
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
        ['汇总', '', quantityText(summary.recycling?.totalRecyclingQuantity), '', '', emissionText(summary.recycling?.totalReduction), '', wanYuanText(summary.recycling?.estimatedResidualValue)],
      ],
      WIDTHS.recycling,
      { fontSize: 16, numeric: [2, 3, 4, 5, 6, 7], summaryRow: true },
    ))

    /* ---------- 3 数据汇总 ---------- */
    blocks.push(this.h1('3 数据汇总'))
    blocks.push(this.caption('表 3-1 各阶段排放与成本汇总'))
    blocks.push(this.table(
      ['阶段', '碳排放总量（tCO₂e）', '单位面积排放（kgCO₂e/㎡）', '成本（万元）', '单位碳排放成本（元/tCO₂e）', '碳排放占比（%）', '成本占比（%）'],
      [
        ...lifecycle.map(stage => {
          const isRecycling = stage.name === '回收与再利用'
          return [
            stage.name,
            emissionText(stage.emission),
            unitAreaEmission(stage.emission),
            wanYuanText(stage.cost),
            costPerEmission(stage.emission, stage.cost),
            isRecycling ? '不计入' : emissionShare(stage.emission),
            isRecycling ? '不计入' : costShare(stage.cost),
          ]
        }),
        ['汇总', emissionText(netEmission), unitAreaEmission(netEmission), wanYuanText(netCost), costPerEmission(netEmission, netCost), grossEmission > 0 ? '100.0' : DASH, positiveCost > 0 ? '100.0' : DASH],
      ],
      WIDTHS.summary,
      { fontSize: 16, numeric: [1, 2, 3, 4, 5, 6], summaryRow: true },
    ))
    blocks.push(this.body('注：占比按建材生产、建材运输、建筑建造三阶段计算；回收与再利用为减碳量与成本抵扣，单独列示，不计入占比。'))
    blocks.push(this.chartBlock(1, '图 3-1 碳排放构成（tCO₂e）'))
    blocks.push(this.chartBlock(2, '图 3-2 成本构成（万元）'))

    /* ---------- 4 分析与优化建议 ---------- */
    blocks.push(this.h1('4 分析与优化建议'))
    blocks.push(this.h2('4.1 排放构成分析'))
    blocks.push(this.body(`三阶段排放合计 ${emissionText(grossEmission)} tCO₂e，其中建材生产 ${emissionText(stages[0].emission)} tCO₂e（占 ${emissionShare(stages[0].emission)}%）、建材运输 ${emissionText(stages[1].emission)} tCO₂e（占 ${emissionShare(stages[1].emission)}%）、建筑建造 ${emissionText(stages[2].emission)} tCO₂e（占 ${emissionShare(stages[2].emission)}%）。`))
    blocks.push(this.body(`回收与再利用减碳 ${emissionText(Math.abs(recyclingEmission))} tCO₂e，抵扣后净排放 ${emissionText(netEmission)} tCO₂e。`))
    blocks.push(this.h2('4.2 成本构成分析'))
    blocks.push(this.body(`三阶段成本合计 ${wanYuanText(positiveCost)} 万元，其中建材生产 ${wanYuanText(buildCost)} 万元（占 ${costShare(buildCost)}%）、建材运输 ${wanYuanText(transportCost)} 万元（占 ${costShare(transportCost)}%）、建筑建造 ${wanYuanText(constructionCost)} 万元（占 ${costShare(constructionCost)}%）。`))
    blocks.push(this.body(`回收与再利用残值抵扣 ${wanYuanText(Math.abs(recyclingCost))} 万元，项目净成本 ${wanYuanText(netCost)} 万元。`))
    blocks.push(this.h2('4.3 优化建议'))
    blocks.push(this.body('优先核查排放占比高的建材与运输方式；结合替代材料、运输距离、施工机械能效及回收方案进行情景比选，并将比选结果回填至版本快照以便追溯。'))

    /* ---------- 5 结论 ---------- */
    blocks.push(this.h1('5 结论'))
    blocks.push(this.body(`本项目（${project.projectName}）核算期 ${project.accountingPeriod || DASH}，三阶段排放合计 ${emissionText(grossEmission)} tCO₂e，回收减碳 ${emissionText(Math.abs(recyclingEmission))} tCO₂e，净排放 ${emissionText(netEmission)} tCO₂e，单位面积排放 ${unitAreaEmission(netEmission)} kgCO₂e/㎡。`))
    blocks.push(this.body(`项目净成本 ${wanYuanText(netCost)} 万元，单位碳排放成本 ${costPerEmission(netEmission, netCost)} 元/tCO₂e。`))
    blocks.push(this.body('本报告数据来源于项目台账与原始凭证，可用于方案比选、目标制定与后续复核；如活动数据或排放因子调整，应重新核算并生成新版本。'))

    /* ---------- 附录 A ---------- */
    blocks.push(this.h1('附录 A 排放因子来源'))
    blocks.push(this.caption('表 A-1 排放因子与区域电网因子来源'))
    blocks.push(this.table(
      ['项目', '内容', '依据'],
      [
        ['建材碳排放因子', '各类建材生产阶段单位排放因子', 'GB/T 51366-2019 附录 D'],
        ['运输碳排放因子', '各类运输方式单位周转量排放因子', 'GB/T 51366-2019 附录 E'],
        ['施工机械能耗', '施工机械台班能源消耗量', 'GB/T 51366-2019 附录 B'],
        ['区域电网因子', `${gridFactor === null ? DASH : factorText(gridFactor)} kgCO₂e/kWh${project.gridEmissionFactorYear ? `（${project.gridEmissionFactorYear} 年）` : ''}`, '按项目所在省份匹配区域电网公布值'],
      ],
      WIDTHS.appendix,
      { fontSize: 18, headerFill: true },
    ))

    const charts = [
      { title: '碳排放构成（tCO₂e）', labels: lifecycle.map(stage => stage.name), values: lifecycle.map(stage => stage.emission) },
      { title: '成本构成（万元）', labels: lifecycle.map(stage => stage.name), values: lifecycle.map(stage => stage.cost) },
    ]
    return this.toDocx(blocks.join(''), charts, coverImage, { reportTitle: `${project.projectName} ${reportTitle}`, reportNumber })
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

  private caption(text: string): string {
    return this.p('Caption', text, { keepNext: true })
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
        + `<w:r><w:rPr><w:sz w:val="${fontSize}"/>${bold}</w:rPr><w:t xml:space="preserve">${this.xml(text)}</w:t></w:r>`
        + '</w:p></w:tc>'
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

  private chartBlock(index: number, caption: string): string {
    /* 图题在图下方：图内段落 keepNext，图题本身不 keepNext，避免与下一段绑定。 */
    return '<w:p><w:pPr><w:keepNext/><w:jc w:val="center"/><w:spacing w:before="120" w:after="60"/></w:pPr><w:r><w:drawing>'
      + '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="5486400" cy="2743200"/>'
      + `<wp:docPr id="${100 + index}" name="${this.xml(caption)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
      + `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="chart${index}"/></a:graphicData>`
      + '</a:graphic></wp:inline></w:drawing></w:r></w:p>'
      + `<w:p><w:pPr><w:pStyle w:val="Caption"/><w:keepNext w:val="0"/><w:spacing w:before="60" w:after="240"/><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">${this.xml(caption)}</w:t></w:r></w:p>`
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
      zip.addFile(`word/charts/chart${id}.xml`, Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${this.xml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${this.xml(chart.title)}</c:v></c:tx><c:cat><c:strLit><c:ptCount val="${chart.labels.length}"/>${categories}</c:strLit></c:cat><c:val><c:numLit><c:formatCode>0.00</c:formatCode><c:ptCount val="${chart.values.length}"/>${values}</c:numLit></c:val></c:ser><c:axId val="10"/><c:axId val="20"/></c:barChart><c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="20"/><c:crosses val="autoZero"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:numFmt formatCode="0.00" sourceLinked="0"/><c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`))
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