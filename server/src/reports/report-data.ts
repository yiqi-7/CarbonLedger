import type { ReportSnapshot } from '@carbonledger/shared'

/** 报告签署元数据（封面、声明页与导出报告页共用）。 */
export interface ReportMetadata {
  reportNumber?: string
  compilingOrganization?: string
  commissioningOrganization?: string
  baselineStart?: string
  baselineEnd?: string
  issueDate?: string
  compiler?: string
  reviewer?: string
  approver?: string
  /** 导出时间（ISO 字符串）：每次导出写入，用于区分同编号报告的不同数据批次 */
  exportedAt?: string
  /** 快照数据指纹（sha256 前 12 位）：核对报告与数据批次是否一致 */
  dataFingerprint?: string
}

/** 报告统一占位符：空值、非数字、越界值一律显示为“—”。 */
export const DASH = '—'

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** 固定小数位并四舍五入，消除浮点长尾；负零归一为“0”。 */
export function formatNumber(value: unknown, digits: number, fallback: string = DASH): string {
  const numeric = toFiniteNumber(value)
  if (numeric === null || Math.abs(numeric) >= 1e21) return fallback
  const text = numeric.toFixed(digits)
  return /^-0(?:\.0+)?$/.test(text) ? text.slice(1) : text
}

export const emissionText = (value: unknown) => formatNumber(value, 3)
export const factorText = (value: unknown) => formatNumber(value, 3)
export const wanYuanText = (value: unknown) => formatNumber(value, 2)
export const yuanText = (value: unknown) => formatNumber(value, 2)
export const percentText = (value: unknown) => formatNumber(value, 1)
export const unitAreaText = (value: unknown) => formatNumber(value, 2)
export const unitCostText = (value: unknown) => formatNumber(value, 0)
export const quantityText = (value: unknown) =>
  formatNumber(value, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')

/** 表格：列宽为相对比例，渲染器负责缩放到页面宽度。 */
export interface ReportTable {
  headers: string[]
  rows: string[][]
  widths: number[]
  /** 数值列下标，用于右对齐与 Excel 数字格式。 */
  numeric: number[]
  /** 每列 Excel 数字格式（与 headers 等长，文本列用 '@'）。 */
  formats: string[]
  summaryRow?: boolean
}

export interface ReportStage {
  /** 章内小节编号，例如 2.1 */
  section: string
  title: string
  table: ReportTable
}

export interface ReportData {
  cover: {
    title: string
    projectName: string
    reportNumber: string
    compilingOrganization: string
    commissioningOrganization: string
    baselineStart: string
    baselineEnd: string
    issueDate: string
    compiler: string
    reviewer: string
    approver: string
    engineeringSite: string
    exportedAt: string
    dataFingerprint: string
  }
  declaration: string[]
  projectRows: [string, string][]
  stages: ReportStage[]
  summary: ReportTable
  summaryNote: string
  chartLabels: string[]
  chartEmission: number[]
  chartCost: number[]
  totals: {
    grossEmission: number
    netEmission: number
    netCost: number
    recyclingEmission: number
    recyclingCost: number
  }
}

/**
 * 把核算快照整理成三种导出格式共用的报告数据。
 * 数值口径与工作区一致：全部取服务端 summary，占比只在三个正值阶段之间计算，
 * 回收与再利用单独列示、不参与占比。
 */
export function buildReportData(snapshot: ReportSnapshot, metadata: ReportMetadata = {}): ReportData {
  const project = snapshot.project
  const summary = snapshot.summary
  const buildingArea = toFiniteNumber(project.buildingArea) ?? 0
  const projectAddress = [project.province, project.cityDistrict, project.address]
    .map(part => (part ?? '').trim())
    .filter(Boolean)
    .join(' ')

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
    { name: '建造', emission: (Number(summary.construction?.totalEmission) || 0) / 1000, cost: constructionCost },
  ]
  const recyclingEmission = -(Number(summary.recycling?.totalReduction) || 0)
  const grossEmission = stages.reduce((sum, stage) => sum + Math.max(0, stage.emission), 0)
  const positiveCost = stages.reduce((sum, stage) => sum + Math.max(0, stage.cost), 0)
  const netEmission = Number(summary.emission?.netEmission) || 0
  const lifecycle = [...stages, { name: '回收', emission: recyclingEmission, cost: recyclingCost }]

  const stageLabel = (name: string) => `${name}阶段`
  const emissionShare = (emission: number) => grossEmission > 0 ? percentText(emission / grossEmission * 100) : DASH
  const costShare = (cost: number) => positiveCost > 0 ? percentText(cost / positiveCost * 100) : DASH
  const unitAreaEmission = (emission: number) => buildingArea > 0 ? unitAreaText(emission * 1000 / buildingArea) : DASH
  const costPerEmission = (emission: number, cost: number) => emission > 0 ? unitCostText(cost * 10000 / emission) : DASH
  const gridFactor = toFiniteNumber(project.gridEmissionFactor)

  const areaSplit = (): string => {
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

  const buildTable: ReportTable = {
    headers: ['材料名称', '类型', '用量', '碳排放因子', '碳排放量', '市场价（元）', '成交价（元）', '总价（万元）', '回收因子', '回收系数'],
    widths: [1900, 900, 1000, 950, 1050, 800, 800, 800, 700, 738],
    numeric: [4, 5, 6, 7, 8, 9],
    formats: ['@', '@', '@', '0.000', '0.000', '0.00', '0.00', '0.00', '0.000', '0.000'],
    rows: [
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
    summaryRow: true,
  }

  const transportTable: ReportTable = {
    headers: ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '碳排放因子 (kgCO₂/t·km)', '碳排放量', '运输单价（元）', '运输总价（元）'],
    widths: [1750, 1300, 700, 700, 700, 1150, 1000, 800, 1538],
    numeric: [2, 3, 5, 6, 7, 8],
    formats: ['@', '@', '0.000', '0.000', '@', '0.000', '0.000', '0.00', '0.00'],
    rows: [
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
      ['汇总', '', quantityText(snapshot.transportRecords.reduce((sum, item) => sum + item.transportQuantity, 0)), '', '', '', emissionText(summary.transport?.totalEmission), '', yuanText(transportCost * 10000)],
    ],
    summaryRow: true,
  }

  const constructionTable: ReportTable = {
    headers: ['机械名称', '台班数', '能源类型', '单位台班能耗', '能源总耗', '碳排放因子', '碳排放量', '台班单价（元）', '台班总价（万元）'],
    widths: [1900, 700, 700, 1100, 1100, 950, 1000, 850, 1338],
    numeric: [1, 3, 4, 5, 6, 7, 8],
    formats: ['@', '0.000', '@', '@', '@', '0.000', '0.000', '0.00', '0.00'],
    rows: [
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
    summaryRow: true,
  }

  const recyclingTable: ReportTable = {
    headers: ['回收材料', '材料类别', '回收量', '回收因子', '回收系数', '回收减碳量', '回收单价（元）', '回收残值（万元）'],
    widths: [1700, 1000, 1050, 900, 800, 1050, 1050, 1088],
    numeric: [2, 3, 4, 5, 6, 7],
    formats: ['@', '@', '0.000', '0.000', '0.000', '0.000', '0.00', '0.00'],
    rows: [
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
    summaryRow: true,
  }

  const summaryTable: ReportTable = {
    headers: ['阶段', '碳排放总量（tCO₂e）', '单位面积碳排放量（kgCO₂e/㎡）', '成本（万元）', '单位碳排放成本（元/tCO₂e）', '碳排放占比（%）', '成本占比（%）'],
    widths: [1500, 1500, 1500, 1100, 1400, 1000, 638],
    numeric: [1, 2, 3, 4],
    formats: ['@', '0.000', '0.00', '0.00', '0', '0.0', '0.0'],
    rows: [
      ...lifecycle.map(stage => {
        const isRecycling = stage.name === '回收'
        return [
          stageLabel(stage.name),
          emissionText(stage.emission),
          unitAreaEmission(stage.emission),
          wanYuanText(stage.cost),
          costPerEmission(stage.emission, stage.cost),
          isRecycling ? '不计入' : emissionShare(stage.emission),
          isRecycling ? '不计入' : costShare(stage.cost),
        ]
      }),
      ['汇总', emissionText(netEmission), unitAreaEmission(netEmission), wanYuanText(netCost), costPerEmission(netEmission, netCost), '-', '-'],
    ],
    summaryRow: true,
  }

  return {
    cover: {
      title: `${project.projectName}项目建筑碳排放及成本计算分析报告`,
      projectName: project.projectName,
      reportNumber: metadata.reportNumber || `GB/T51366-2019-${project.projectName}`,
      compilingOrganization: metadata.compilingOrganization || '【填写】',
      commissioningOrganization: metadata.commissioningOrganization || '【填写】',
      baselineStart: metadata.baselineStart || '【填写】',
      baselineEnd: metadata.baselineEnd || '【填写】',
      issueDate: metadata.issueDate || '【填写】',
      compiler: metadata.compiler || '【填写】',
      reviewer: metadata.reviewer || '【填写】',
      approver: metadata.approver || '【填写】',
      exportedAt: metadata.exportedAt || DASH,
      dataFingerprint: metadata.dataFingerprint || DASH,
      engineeringSite: projectAddress || '【填写】',
    },
    declaration: [
      '核算声明：本报告为施工开工前的成本和碳计算。是依据设计文件和施工方案开展的碳排放预测、成本平衡、方案比选和目标制定。',
      '活动数据来源于项目原始记录与资料凭证，报告数据、参数、假设、排除项已如实披露，数据来源可追溯。',
      '围绕建材生产、建材运输、建筑建造与拆除、回收与再利用四个阶段，归集能源、建材、机械、运输及废弃物数据，形成“计算—分析—比选—优化—评价”的管理闭环。',
    ],
    projectRows: [
      ['项目名称', project.projectName],
      ['项目地址', projectAddress || DASH],
      ['建筑类型/功能', project.buildingType || DASH],
      ['地上/地下建筑面积', areaSplit()],
      ['结构形式', project.structureType || DASH],
      ['设计使用年限', project.designLife ? `${project.designLife} 年` : DASH],
      ['核算期', project.accountingPeriod ? `${project.accountingPeriod} 年` : DASH],
      ['主要能源系统', project.primaryEnergySystems || DASH],
      ['电网排放因子及年份', gridFactor === null ? DASH : `${factorText(gridFactor)} kgCO₂e/kWh${project.gridEmissionFactorYear ? `（${project.gridEmissionFactorYear} 年）` : ''}`],
    ],
    stages: [
      { section: '2.1', title: '建材生产阶段', table: buildTable },
      { section: '2.2', title: '建材运输阶段', table: transportTable },
      { section: '2.3', title: '建造阶段', table: constructionTable },
      { section: '2.4', title: '回收利用', table: recyclingTable },
    ],
    summary: summaryTable,
    summaryNote: '注：占比按建材生产、建材运输、建造三阶段计算；回收与再利用为减碳量与成本抵扣，单独列示，不计入占比。',
    chartLabels: lifecycle.map(stage => stageLabel(stage.name)),
    chartEmission: lifecycle.map(stage => stage.emission),
    chartCost: lifecycle.map(stage => stage.cost),
    totals: { grossEmission, netEmission, netCost, recyclingEmission, recyclingCost },
  }
}