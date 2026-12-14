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

/** 模板（施工阶段全过程生命周期碳管理平台）的缺省占位符：报告元数据未填写时使用。 */
export const BLANK = '【填写】'

/**
 * 模板章节标题，逐字取自模板正文（含「2.」「3.」后不带空格的写法）。
 * 三种导出格式共用同一组标题，避免 Word/PDF/Excel 各自维护而走样。
 */
export const SECTION_TITLES = {
  declaration: '声明与签署',
  overview: '1. 项目概况',
  calculation: '2.建筑碳排放与成本计算',
  summary: '3.碳排放及成本计算分阶段汇总',
  indicators: '4. 碳排放总量及强度指标',
  emissionChart: '5. 碳排放分析图',
  costChart: '6. 成本分析图',
} as const

/** 1. 项目概况表的表头（与模板一致）。 */
export const PROJECT_TABLE_HEADERS = ['字段', '内容'] as const

/**
 * 报告采用的标准：模板只保留 GB/T 51366-2019 一种口径。
 * 项目上的 accountingStandard 字段即使填了其它值，导出也统一用这一句，
 * 报告中不出现 GB 55015、通用规范、省级核算导则等其它标准清单。
 */
export const ACCOUNTING_STANDARD_NAME = '《建筑碳排放计算标准》GB/T 51366-2019'
/* 报告编制依据：平台采用的两个国家标准（省级核算导则不作为依据写入报告） */
export const ACCOUNTING_STANDARD_NAMES = [
  '《建筑碳排放计算标准》GB/T 51366-2019',
  '《建筑节能与可再生能源利用通用规范》GB 55015-2021',
]

/** 「声明与签署」的第一条（红色标注位置：标题下方、三条声明之前）。 */
export const ACCOUNTING_BASIS = `编制依据：${ACCOUNTING_STANDARD_NAMES.join('、')}。`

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

/** `YYYY-MM-DD`、`YYYY/M/D`、`YYYY.M.D` 等写法的日期前缀。 */
const DATE_PREFIX = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/

/**
 * 模板的「20【】年【】月【】日」写法：把 ISO / 斜杠日期转成中文年月日，
 * 已经是中文写法或无法识别的值原样返回，空值用「【填写】」占位。
 */
export function chineseDate(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return BLANK
  const match = DATE_PREFIX.exec(text)
  /* 不是合法日期（例如占位数字「5」）时按未填写处理，避免把无效值写进报告。 */
  if (!match) return BLANK
  const [, year, month, day] = match
  const m = Number(month)
  const d = Number(day)
  if (m < 1 || m > 12 || d < 1 || d > 31) return BLANK
  return `${year}年${m}月${d}日`
}

/** 模板的「【】年」写法：数值后补「年」，已带「年」时不重复拼接（避免「50年 年」）。 */
export function yearText(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return DASH
  return /年$/.test(text) ? text : `${text}年`
}

/**
 * 电网排放因子：项目因子常见 4 位小数（如 0.5703），用 3 位会变成 0.570 而失真，
 * 因此单独保留 4 位并去掉末尾多余的 0。
 */
export function gridFactorText(value: unknown): string {
  const numeric = toFiniteNumber(value)
  if (numeric === null) return DASH
  return formatNumber(numeric, 4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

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

/** 报告图表类型：环形图用于构成占比，柱状/条形图用于对比，折线图用于趋势，combo 为柱状+折线/环形的组合图。 */
export type ReportChartKind = 'doughnut' | 'bar' | 'line' | 'combo'

/** 柱状图方向：横向条形（阶段排放）或纵向柱状（阶段成本对比）。 */
export type ReportChartDirection = 'horizontal' | 'vertical'

/**
 * 报告图表统一配色：沿用报告原主色（正=蓝、负=绿）；
 * 环形图三色同色系，不计入占比的回收项用灰色标记。
 */
export const REPORT_CHART_COLORS = {
  /* 与网页工作区一致的配色（白底报告沿用网页原色）。 */
  positive: '#4E89E7',
  negative: '#63B36C',
  slices: ['#4D8FE9', '#69C4C7', '#63B36C', '#F19B43', '#B49AFF'],
  excluded: '#9AA8B5',
  series: ['#67b7e8', '#4ad6b0', '#E89223'],
  /* 项目碳排放总览：建材生产 / 运输 / 施工 / 回收。 */
  stageBars: ['#E89223', '#4E89E7', '#E89223', '#63B36C'],
  /* 建材生产柱、施工柱、运输柱。 */
  build: '#449CC5',
  construction: '#DF795D',
  transport: '#4E89E7',
} as const

/**
 * 分析页图表的结构化数据，三种导出格式共用。
 * 数值口径与前端分析页一致：排放构成只计三个排放阶段（回收减碳不计入占比），
 * 阶段排放/成本对比含回收（负值），成本构成三阶段占比 + 回收残值单独标注。
 */
export interface ReportChart {
  /** 图表唯一键（如 emission-composition），三种格式内部定位用。 */
  key: string
  /** 图题（不含图号），如「排放构成」。 */
  title: string
  /** 图号 + 图题，如「图 3-1 排放构成」，Word/PDF 图注原样输出。 */
  caption: string
  kind: ReportChartKind
  /** bar 图方向：horizontal 横向条形（默认），vertical 纵向柱状。 */
  direction?: ReportChartDirection
  /** 数值单位，如 tCO₂e / 万元。 */
  unit: string
  /** 数值精度：排放保留 3 位、成本保留 2 位，与报告正文口径一致。 */
  decimals: number
  labels: string[]
  values: number[]
  /** 折线图 / 组合图的多条数据系列（如市场价 / 成交价）。 */
  series?: Array<{ label: string; values: number[]; color?: string }>
  /** 组合图形态：柱状+折线，或柱状+环形。 */
  combo?: 'bar-line' | 'bar-doughnut'
  /** 组合图折线的单位（与柱状单位不同时使用，如 元）。 */
  lineUnit?: string
  /** 柱状/条形图的指定柱色（网页原配色）。 */
  barColor?: string
  /** 纵向柱状图按柱指定颜色（项目碳排放总览的四阶段配色）。 */
  barColors?: string[]
  /** 图内角标（如净排放总量）。 */
  annotation?: string
  /** 环形图图例第一列表头（回收图用「回收材料」）。 */
  labelHeader?: string
  /** 组合图里的环形部分（如台班总价构成）。 */
  doughnut?: {
    title: string
    unit: string
    labels: string[]
    values: number[]
    colors?: string[]
  }
  /** 环形图扇区配色（与 labels 等长）；柱状图按正负自动取色。 */
  colors?: string[]
  /** 环形图各扇区占比（与 labels 等长，0–100）。 */
  shares?: number[]
  /** 环形图中心文案。 */
  center?: { label: string; value: string }
  /** 不计入构成占比的单独项（回收减碳 / 回收残值），图例中灰显。 */
  excluded?: { label: string; value: number; note: string }
  /** 图下注释。 */
  note?: string
}

export interface ReportStage {
  /** 章内小节编号，例如 2.1 */
  section: string
  /** 小节名称，例如「建材生产阶段」（不含编号，用于工作表命名） */
  title: string
  /** 模板正文里的小节标题，逐字一致，例如「2.1 建材生产阶段：」 */
  heading: string
  table: ReportTable
}

export interface ReportData {
  cover: {
    title: string
    projectName: string
    reportNumber: string
    compilingOrganization: string
    commissioningOrganization: string
    /** 模板「核算基准期：20【】年【】月【】日—20【】年【】月【】日」拼装结果 */
    baselinePeriod: string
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
  /** 「4. 碳排放总量及强度指标」：一行 6 个指标。 */
  indicators: ReportTable
  /** 「碳排放分析图」「成本分析图」两个小节的图表数据，按输出顺序排列。 */
  charts: { emission: ReportChart[]; cost: ReportChart[] }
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
  /*
   * 地址去重：address 里常已包含「省 市」，按分词去重，避免出现「浙江省 宁波市 浙江省 宁波市」。
   */
  const addressTokens: string[] = []
  for (const part of [project.province, project.cityDistrict, project.address]) {
    for (const token of String(part ?? '').trim().split(/\s+/)) {
      if (!token) continue
      if (addressTokens.some(existing => existing.includes(token) || token.includes(existing))) continue
      addressTokens.push(token)
    }
  }
  const projectAddress = addressTokens.join(' ')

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
  /* 阶段表「占比」：该行碳排放 ÷ 本阶段合计；阶段合计为 0 时显示「—」。 */
  const stageShare = (value: unknown, total: number) => {
    const numeric = toFiniteNumber(value) ?? 0
    return total > 0 ? percentText(Math.abs(numeric) / total * 100) : DASH
  }
  const emissionShare = (emission: number) => grossEmission > 0 ? percentText(emission / grossEmission * 100) : DASH
  const costShare = (cost: number) => positiveCost > 0 ? percentText(cost / positiveCost * 100) : DASH
  const gridFactor = toFiniteNumber(project.gridEmissionFactor)
  /* 从 2024-03-01 / 2024年3月1日 这类文本里取出 4 位年份。 */
  const yearOf = (value?: string | null): string => {
    const matched = /(19|20)\d{2}/.exec(String(value ?? ''))
    return matched ? matched[0] : ''
  }

  const areaSplit = (): string => {
    const above = toFiniteNumber(project.aboveGroundArea)
    const below = toFiniteNumber(project.belowGroundArea)
    /* 模板写作「【】m²」：地上/地下两个分区后统一带面积单位。 */
    if (above !== null && below !== null) return `${quantityText(above)} / ${quantityText(below)} m²`
    if (above !== null || below !== null) {
      return `${above === null ? '未填写' : quantityText(above)} / ${below === null ? '未填写' : quantityText(below)} m²`
    }
    const total = toFiniteNumber(project.buildingArea)
    if (total !== null && total > 0) return `总建筑面积 ${quantityText(total)} m²（未填写地上/地下分区）`
    return '未填写'
  }

  /* 模板 12.10 版：2.1/2.2/2.3 每张表末列新增「占比」（该行碳排放占本阶段合计的比例，%）。 */
  const buildTotalEmission = Number(summary.build?.totalEmission) || 0
  const buildTable: ReportTable = {
    headers: ['材料名称', '类型', '用量', '碳排放因子', '碳排放量', '市场价（元）', '成交价（元）', '总价（万元）', '回收因子', '回收系数', '占比（%）'],
    widths: [1650, 780, 900, 900, 1000, 760, 760, 760, 650, 650, 628],
    numeric: [4, 5, 6, 7, 8, 9, 10],
    formats: ['@', '@', '@', '0.000', '0.000', '0.00', '0.00', '0.00', '0.000', '0.000', '0.0'],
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
        stageShare(item.emissionAmount, buildTotalEmission),
      ]),
      ['汇总', '', '', '', emissionText(summary.build?.totalEmission), '', '', wanYuanText(buildCost), '', '', buildTotalEmission > 0 ? percentText(100) : DASH],
    ],
    summaryRow: true,
  }

  const transportTotalEmission = Number(summary.transport?.totalEmission) || 0
  const transportTable: ReportTable = {
    headers: ['车辆', '运输货物', '运输量（t）', '运距（km）', '能源类型', '碳排放因子 (kgCO₂/t·km)', '碳排放量', '运输单价(元/t·km)', '运输总价（元）', '占比（%）'],
    widths: [1308, 950, 640, 640, 780, 1100, 930, 1750, 900, 640],
    numeric: [2, 3, 5, 6, 7, 8, 9],
    formats: ['@', '@', '0.000', '0.000', '@', '0.000', '0.000', '0.00', '0.00', '0.0'],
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
        stageShare(item.emissionAmount, transportTotalEmission),
      ]),
      ['汇总', '', quantityText(snapshot.transportRecords.reduce((sum, item) => sum + item.transportQuantity, 0)), '', '', '', emissionText(summary.transport?.totalEmission), '', yuanText(transportCost * 10000), transportTotalEmission > 0 ? percentText(100) : DASH],
    ],
    summaryRow: true,
  }

  const constructionTotalEmission = (Number(summary.construction?.totalEmission) || 0) / 1000
  const constructionTable: ReportTable = {
    headers: ['机械名称', '台班数', '能源类型', '单位台班能耗', '能源总耗', '碳排放因子', '碳排放量', '台班单价（元）', '台班总价（万元）', '占比（%）'],
    widths: [1600, 700, 700, 1000, 1000, 900, 950, 800, 1100, 628],
    numeric: [1, 3, 4, 5, 6, 7, 8, 9],
    formats: ['@', '0.000', '@', '@', '@', '0.000', '0.000', '0.00', '0.00', '0.0'],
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
        stageShare((Number(item.emissionAmount) || 0) / 1000, constructionTotalEmission),
      ]),
      ['汇总', quantityText(summary.construction?.totalShiftCount), '', '', '', '', emissionText((summary.construction?.totalEmission ?? 0) / 1000), '', wanYuanText(constructionCost), constructionTotalEmission > 0 ? percentText(100) : DASH],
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

  /* 模板 12.10 版「3. 碳排放及成本计算分阶段汇总」：5 列，单位面积/单位碳排放成本两列移到第 4 节指标表。 */
  const summaryTable: ReportTable = {
    headers: ['阶段', '碳排放总量(tCO2e)', '成本（万元）', '碳排放占比（%）', '成本占比（%）'],
    widths: [2400, 2200, 1800, 1600, 1638],
    numeric: [1, 2],
    formats: ['@', '0.000', '0.00', '0.0', '0.0'],
    rows: [
      ...lifecycle.map(stage => {
        const isRecycling = stage.name === '回收'
        return [
          stageLabel(stage.name),
          emissionText(stage.emission),
          wanYuanText(stage.cost),
          isRecycling ? '不计入' : emissionShare(stage.emission),
          isRecycling ? '不计入' : costShare(stage.cost),
        ]
      }),
      ['汇总', emissionText(netEmission), wanYuanText(netCost), '-', '-'],
    ],
    summaryRow: true,
  }

  /*
   * 模板 12.10 版新增「4. 碳排放总量及强度指标」：一行 6 个指标。
   * 单位建筑面积的建材/运输/施工强度按各阶段碳排放 ÷ 建筑面积换算；单位产值需要项目产值，缺省显示「—」。
   */
  const outputValue = toFiniteNumber(project.outputValueWanYuan)
  const intensity = (emission: number) => buildingArea > 0 ? unitAreaText(emission * 1000 / buildingArea) : DASH
  const indicatorTable: ReportTable = {
    headers: [
      '项目净碳排放总量(tCO2e）',
      '单位面积碳排放强度(kgCO2e/m²）',
      '单位建筑面积建材碳排放强度(kgCO2e/m²）',
      '单位建筑面积运输碳排放强度(kgCO2e/m²）',
      '单位建筑面积施工碳排放强度(kgCO2e/m²）',
      '单位产值碳排放强度（tCO2e/万元）',
    ],
    widths: [1650, 1650, 1750, 1750, 1750, 1088],
    numeric: [0, 1, 2, 3, 4, 5],
    formats: ['0.000', '0.00', '0.00', '0.00', '0.00', '0.000'],
    rows: [[
      emissionText(netEmission),
      intensity(netEmission),
      intensity(stages[0].emission),
      intensity(stages[1].emission),
      intensity(stages[2].emission),
      outputValue !== null && outputValue > 0 ? formatNumber(netEmission / outputValue, 3) : DASH,
    ]],
  }

  /*
   * 分析图（按模板 12.10 版的 8 张网页截图白底重画，去掉重复项后 5 + 1 张）：
   * 5. 碳排放分析图
   *   5-1 项目碳排放总览（四阶段柱状，含回收负值）
   *   5-2 建材生产碳排放（柱状 + 市场价/成交价折线）
   *   5-3 运输碳排放（柱状 + 运输总价折线）
   *   5-4 施工碳排放（柱状 + 台班总价环形）
   *   5-5 回收减碳（环形）
   * 6. 成本分析图
   *   6-1 阶段成本对比（四阶段柱状，含回收残值）
   * （模板里的「运输记录排放趋势」与 5-3 重复、「台班总价环形」单独图与 5-4 重复，均不再单独出图。）
   */
  const lifecycleLabels = lifecycle.map(stage => stageLabel(stage.name))
  const shortVehicle = (value: string | null | undefined): string => {
    const text = String(value ?? '').trim() || '未命名车辆'
    return text.replace(/运输.*$/, '').trim() || text
  }
  const topEmissionMaterials = [...snapshot.buildMaterials]
    .sort((left, right) => (Number(right.emissionAmount) || 0) - (Number(left.emissionAmount) || 0))
    .slice(0, 5)
  const buildLabels = topEmissionMaterials.map(item => item.materialName || '未命名材料')
  const buildEmissionValues = topEmissionMaterials.map(item => Number(item.emissionAmount) || 0)
  const marketValues = topEmissionMaterials.map(item => toFiniteNumber(item.marketPrice) ?? 0)
  const dealValues = topEmissionMaterials.map(item => toFiniteNumber(item.unitPrice) ?? 0)
  const transportLabels = snapshot.transportRecords
    .map(item => `${shortVehicle(item.vehicleName)} · ${item.transportedMaterial || '未填写货物'}`)
  const transportValues = snapshot.transportRecords.map(item => Number(item.emissionAmount) || 0)
  const transportPrices = snapshot.transportRecords.map(item => (Number(item.transportTotalPrice) || 0) * 10000)
  const constructionLabels = snapshot.constructionRecords.map(item => item.machineryName || '未命名机械')
  const constructionValues = snapshot.constructionRecords.map(item => (Number(item.emissionAmount) || 0) / 1000)
  const constructionPrices = snapshot.constructionRecords.map(item => Number(item.totalPrice) || 0)
  const recyclingLabels = snapshot.recyclingRecords.map(item => item.materialName || '未命名材料')
  const recyclingValues = snapshot.recyclingRecords.map(item => Math.abs(Number(item.reductionAmount) || 0))
  const recyclingTotal = recyclingValues.reduce((sum, value) => sum + value, 0)
  const recyclingShares = recyclingValues.map(value => recyclingTotal > 0 ? value / recyclingTotal * 100 : 0)

  const charts: ReportData['charts'] = {
    emission: [
      {
        key: 'emission-overview',
        title: '项目碳排放总览',
        caption: '图 5-1 项目碳排放总览',
        kind: 'bar',
        direction: 'vertical',
        unit: 'tCO₂e',
        decimals: 3,
        labels: lifecycleLabels,
        values: lifecycle.map(stage => stage.emission),
        barColors: [...REPORT_CHART_COLORS.stageBars],
        annotation: `净排放 ${formatNumber(netEmission, 3)} tCO₂e`,
        note: '回收阶段为减碳量（负值），已从净排放中抵扣。',
      },
      {
        key: 'emission-build',
        title: '建材生产碳排放',
        caption: '图 5-2 建材生产碳排放',
        kind: 'combo',
        combo: 'bar-line',
        unit: 'tCO₂e',
        lineUnit: '元',
        decimals: 3,
        barColor: REPORT_CHART_COLORS.build,
        labels: buildLabels,
        values: buildEmissionValues,
        series: [
          { label: '市场价', values: marketValues, color: REPORT_CHART_COLORS.series[0] },
          { label: '成交价', values: dealValues, color: REPORT_CHART_COLORS.series[1] },
        ],
        note: '上半区为建材排放（按排放量取前 5 项），下半区为同一批材料的市场价/成交价。',
      },
      {
        key: 'emission-transport',
        title: '运输碳排放',
        caption: '图 5-3 运输碳排放',
        kind: 'combo',
        combo: 'bar-line',
        unit: 'tCO₂e',
        lineUnit: '元',
        decimals: 3,
        barColor: REPORT_CHART_COLORS.transport,
        labels: transportLabels,
        values: transportValues,
        series: [{ label: '运输总价', values: transportPrices, color: REPORT_CHART_COLORS.series[1] }],
        note: '上半区为各运输记录的碳排放，下半区为对应运输总价（运输量 × 运距 × 单价）。',
      },
      {
        key: 'emission-construction',
        title: '施工碳排放',
        caption: '图 5-4 施工碳排放',
        kind: 'combo',
        combo: 'bar-doughnut',
        unit: 'tCO₂e',
        decimals: 3,
        barColor: REPORT_CHART_COLORS.construction,
        labels: constructionLabels,
        values: constructionValues,
        doughnut: {
          title: '台班总价',
          unit: '万元',
          labels: constructionLabels,
          values: constructionPrices,
          colors: [...REPORT_CHART_COLORS.slices],
        },
        note: '上半区为各施工机械的碳排放，下半区为对应台班总价构成。',
      },
      {
        key: 'recycling-composition',
        title: '回收减碳',
        caption: '图 5-5 回收减碳',
        kind: 'doughnut',
        unit: 'tCO₂e',
        decimals: 3,
        labels: recyclingLabels,
        values: recyclingValues,
        colors: [...REPORT_CHART_COLORS.slices],
        shares: recyclingShares,
        center: { label: 'tCO₂e 回收减碳', value: formatNumber(recyclingTotal, 3) },
        labelHeader: '回收材料',
        note: '回收减碳为负值抵扣项，不计入排放构成占比。',
      },
    ],
    cost: [
      {
        key: 'cost-stages',
        title: '阶段成本对比',
        caption: '图 6-1 阶段成本对比',
        kind: 'bar',
        /* 与前端分析页一致：纵向柱状，零线以上为正成本、以下为回收残值抵扣。 */
        direction: 'vertical',
        unit: '万元',
        decimals: 2,
        labels: lifecycleLabels,
        values: lifecycle.map(stage => stage.cost),
        note: '回收残值为负值，用于抵扣前三阶段成本。',
      },
    ],
  }

  /* 模板封面标题为「【项目名】项目建筑碳排放及成本计算分析报告」：项目名已带「项目」时不重复拼接。 */
  const projectName = (project.projectName ?? '').trim()
  const titleSubject = projectName
    ? (/项目$/.test(projectName) ? projectName : `${projectName}项目`)
    : `${BLANK}项目`

    /*
     * 层数/高度：层数、高度都是自由文本，可能已自带「层」「米」单位（如「地上30层/地下5层」），
     * 不能再无条件拼单位，否则会出现「地下5层层」这种叠字。
     */
    const floorHeightText = (floorValue?: string | null, heightValue?: string | null): string => {
    const floorRaw = String(floorValue ?? '').trim()
    const heightRaw = String(heightValue ?? '').trim()
    const floor = floorRaw ? (/层/.test(floorRaw) ? floorRaw : `${floorRaw}层`) : ''
    const height = heightRaw ? (/(米|m|M)$/.test(heightRaw) ? heightRaw : `${heightRaw}米`) : ''
    if (floor && height) return `${floor}，建筑高度${height}`
    if (floor) return `${floor}，建筑高度${BLANK}米`
    if (height) return `建筑高度${height}`
    return BLANK
    }

  return {
    cover: {
      title: `${titleSubject}建筑碳排放及成本计算分析报告`,
      projectName,
      reportNumber: metadata.reportNumber || `GB/T51366-2019-${projectName}`,
      compilingOrganization: metadata.compilingOrganization || BLANK,
      commissioningOrganization: metadata.commissioningOrganization || BLANK,
      /* 模板「核算基准期：20【】年【】月【】日—20【】年【】月【】日」由起止日期拼装。 */
      baselinePeriod: `${chineseDate(metadata.baselineStart)}—${chineseDate(metadata.baselineEnd)}`,
      issueDate: chineseDate(metadata.issueDate),
      compiler: metadata.compiler || BLANK,
      reviewer: metadata.reviewer || BLANK,
      approver: metadata.approver || BLANK,
      exportedAt: metadata.exportedAt || DASH,
      dataFingerprint: metadata.dataFingerprint || DASH,
      engineeringSite: projectAddress || BLANK,
    },
    /* 「声明与签署」：第一条编制依据 + 模板的三条声明，保持模板顺序。 */
    declaration: [
      ACCOUNTING_BASIS,
      '核算声明：本报告为施工开工前的成本和碳计算。是依据设计文件和施工方案开展的碳排放预测、成本平衡、方案比选和目标制定。',
      '活动数据来源于项目原始记录与资料凭证，报告数据、参数、假设、排除项已如实披露，数据来源可追溯。',
      '围绕建材生产、建材运输、建筑建造与拆除、回收与再利用四个阶段，归集能源、建材、机械、运输及废弃物数据，形成“计算—分析—比选—优化—评价”的管理闭环。',
    ],
    projectRows: [
      ['项目名称', projectName || DASH],
      ['项目地址', projectAddress || DASH],
      ['建筑类型/功能', project.buildingType || DASH],
      ['地上/地下建筑面积', areaSplit()],
      ['结构形式', project.structureType || DASH],
      /* 模板 12.10 版新增「层数/高度」：层与高度都缺失时保留【填写】占位。 */
      ['层数/高度', floorHeightText(project.floorCount, project.buildingHeight)],
      ['设计使用年限', yearText(project.designLife)],
      /* 模板 12.10 版：「核算期」改为起止年份（优先取核算基准期，其次取开工/计划竣工年份）。 */
      ['核算期', `${yearOf(project.reportBaselineStart) || yearOf(project.startDate) || BLANK}年到${yearOf(project.reportBaselineEnd) || yearOf(project.plannedCompletionDate) || BLANK}年`],
      ['主要能源系统', project.primaryEnergySystems || DASH],
      ['电网排放因子及年份', gridFactor === null ? DASH : `${gridFactorText(gridFactor)} kgCO₂e/kWh${project.gridEmissionFactorYear ? `（${project.gridEmissionFactorYear}年）` : ''}`],
    ],
    stages: [
      { section: '2.1', title: '建材生产阶段', heading: '2.1 建材生产阶段：', table: buildTable },
      { section: '2.2', title: '建材运输阶段', heading: '2.2 建材运输阶段：', table: transportTable },
      { section: '2.3', title: '建造阶段', heading: '2.3 建造阶段', table: constructionTable },
      { section: '2.4', title: '回收利用', heading: '2.4 回收利用', table: recyclingTable },
    ],
    summary: summaryTable,
    indicators: indicatorTable,
    charts,
    totals: { grossEmission, netEmission, netCost, recyclingEmission, recyclingCost },
  }
}