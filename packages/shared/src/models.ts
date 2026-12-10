import type { ConstructionEnergyType, CostStageId, RecyclingCategory, TransportEnergyType } from './types'

/** 项目信息（字段与旧版 ProjectInfo 一致） */
export interface ProjectInfo {
  projectName: string
  province: string
  cityDistrict: string
  address: string
  buildingArea: number
  floorCount: string
  /** 建筑高度（米），模板「层数/高度」一行使用 */
  buildingHeight?: string
  buildingType: string
  structureType: string
  designLife: string
  modelImage: string | null
  modelImageName: string
  startDate: string
  plannedCompletionDate: string
  projectManager: string
  accountingStandard: string
  accountingStages: readonly string[]
  aboveGroundArea?: number | null
  belowGroundArea?: number | null
  accountingPeriod?: string
  primaryEnergySystems?: string
  gridEmissionFactor?: number | null
  gridEmissionFactorYear?: number | null
  compilingOrganization?: string
  commissioningOrganization?: string
  reportNumber?: string
  reportBaselineStart?: string
  reportBaselineEnd?: string
  reportIssueDate?: string
  reportCompiler?: string
  reportReviewer?: string
  reportApprover?: string
  outputValueWanYuan?: number | null
}

/** 建材记录输入（含可编辑字段与配置带入字段） */
export interface BuildMaterialInput {
  materialName: string
  type: string
  quantity: number
  unit: string
  emissionFactor: number
  marketPrice: number | null
  unitPrice: number
  recyclingFactor: number
  recyclingCoefficient: number
  isCustomMaterial: boolean
}

/** 建材记录（含派生字段） */
export interface BuildMaterialRecord extends BuildMaterialInput {
  id: number
  emissionAmount: number
  totalPrice: number
  isParticipatingInRecyclingCalculation: boolean
}

/** 运输记录输入 */
export interface TransportRecordInput {
  vehicleName: string
  transportedMaterial: string
  transportQuantity: number
  transportDistance: number
  energyType: string
  emissionFactor: number
  transportUnitPrice: number
  isCustomMaterial: boolean
  standardNo?: number | null
  factorUnit?: string
}

/** 运输记录（含派生字段） */
export interface TransportRecord extends TransportRecordInput {
  id: number
  emissionAmount: number
  transportTotalPrice: number
}

/** 施工记录输入 */
export interface ConstructionRecordInput {
  machineryName: string
  shiftCount: number
  energyType: ConstructionEnergyType
  standardMachineryNo?: number | null
  standardSpecification?: string
  energyPerShift: number
  emissionFactor: number
  shiftUnitPrice: number
  isCustomMaterial: boolean
}

/** 施工记录（含派生字段；emissionAmount 单位 kg） */
export interface ConstructionRecord extends ConstructionRecordInput {
  id: number
  energyUnit: string
  totalEnergy: number
  emissionAmount: number
  totalPrice: number
}

/** 回收记录输入 */
export interface RecyclingRecordInput {
  materialName: string
  materialType: RecyclingCategory
  recyclingQuantity: number
  unit: string
  recyclingFactor: number
  recyclingCoefficient: number
  recyclingUnitPrice: number
  sourceBuildMaterialId: number | null
  isCustomMaterial: boolean
}

/** 回收记录（含派生字段） */
export interface RecyclingRecord extends RecyclingRecordInput {
  id: number
  reductionAmount: number
  residualValue: number
}

/** 项目级建材因子配置（对应旧“建筑碳排配置”行） */
export interface BuildFactorConfig {
  id: number
  category: string
  name: string
  emissionFactor: number
  materialUnit: string
  recyclingFactor: number
  recyclingCoefficient: number
}

/** 项目级运输因子配置（对应旧“运输碳排配置”行） */
export interface TransportFactorConfig {
  id: number
  vehicleName: string
  energyType: TransportEnergyType
  emissionFactor: number
  standardNo?: number | null
  source?: string
}

/** 建材阶段汇总（旧版 BuildCarbonInfo） */
export interface BuildCarbonSummary {
  totalEmission: number
  totalMaterialCost: number
  emissionPerArea: number
}

/** 运输阶段汇总（旧版 TransportCarbonInfo） */
export interface TransportCarbonSummary {
  totalEmission: number
  energyTotals: Record<string, { emissionAmount: number; share: number }>
}

/** 施工阶段汇总（旧版 ConstructionCarbonInfo） */
export interface ConstructionCarbonSummary {
  totalEmission: number
  totalShiftCount: number
  energyTotals: Record<
    string,
    { energyTotal: number; emissionAmount: number; share: number; unit: string; emissionFactor: number }
  >
}

/** 回收阶段汇总（旧版 RecyclingCarbonInfo） */
export interface RecyclingCarbonSummary {
  totalReduction: number
  totalRecyclingQuantity: number
  recyclingUtilizationRate: number
  estimatedResidualValue: number
}

/** 全生命周期阶段项（回收为负值） */
export interface LifecycleStage {
  name: string
  emission: number
}

/** 排放分析（旧版碳排放分析页口径） */
export interface EmissionAnalysis {
  stages: LifecycleStage[]
  netEmission: number
  unitAreaNetEmission: number
  /** tCO2e ÷ 产值（万元），产值不存在或非正时为 null。 */
  emissionPerOutputValue?: number | null
  buildMaterialDetails: Array<{
    id: number
    rank: number
    materialName: string
    type: string
    emissionAmount: number
    share: number
    quantity: number
    unit: string
    emissionFactor: number
  }>
}

/** 四阶段成本，单位万元；回收残值抵扣成本，为负值。 */
export interface CostStage {
  id: CostStageId
  name: string
  costWanYuan: number
}

/** 成本分析：保留旧字段口径，新增显式单位的四阶段净成本指标。 */
export interface CostAnalysis {
  costStages: CostStage[]
  /** 建材 + 运输 + 施工 - 回收残值（万元）。 */
  netCostWanYuan: number
  /** 四阶段净成本 × 10000 ÷ 建筑面积（元/㎡）；面积非正时为 0。 */
  unitAreaNetCostYuanPerM2: number
  /** 建材成本 × 10000 ÷ 建筑面积（元/㎡）。 */
  unitAreaBuildCostYuanPerM2: number
  /** 四阶段净成本 × 10000 ÷ 净排放（元/tCO2e）；净排放非正时为 null。 */
  costPerEmissionYuanPerTCO2e: number | null
  /** 旧字段：前三阶段总成本（万元），不扣回收残值。 */
  totalCost: number
  /** 旧字段：建材成本（万元）。 */
  buildCost: number
  topBuildMaterial: { id: number; materialName: string; totalPrice: number; shareOfBuildCost: number } | null
  /** 单位面积建材成本（万元/㎡）= 建材成本 ÷ 建筑面积，旧版成本分析指标卡与报告书 I10 口径 */
  unitAreaBuildCost: number
  /** 旧字段：净排放 ÷ 前三阶段总成本（tCO2e/万元）。 */
  unitCostEmission: number
  buildDetails: Array<{
    id: number
    materialName: string
    type: string
    totalPriceWanYuan: number
    /** 占建材成本百分比（0–100）；建材总成本非正时为 0。 */
    shareOfBuildCost: number
    /** 建材成本 × 10000 ÷ 建材排放（元/tCO2e）；排放非正时为 null。 */
    costPerEmissionYuanPerTCO2e: number | null
    /** 旧字段：建材成本（万元）。 */
    totalPrice: number
    /** 旧字段：占前三阶段总成本百分比，不扣回收残值。 */
    costShare: number
    /** 旧字段：建材排放 ÷ 成本（kgCO2e/元），成本非正时为 null。 */
    carbonCostIntensity: number | null
  }>
}

/** 报告快照内容：导出报告所需的一次性数据集合 */
export interface ReportSnapshot {
  versionNumber: number
  name?: string
  changeNote?: string
  savedAt: string
  savedByUserId: number
  project: ProjectInfo
  factors: {
    build: BuildFactorConfig[]
    transport: TransportFactorConfig[]
  }
  buildMaterials: BuildMaterialRecord[]
  transportRecords: TransportRecord[]
  constructionRecords: ConstructionRecord[]
  recyclingRecords: RecyclingRecord[]
  summary: {
    build: BuildCarbonSummary
    transport: TransportCarbonSummary
    construction: ConstructionCarbonSummary
    recycling: RecyclingCarbonSummary
    emission: EmissionAnalysis
    cost: CostAnalysis
  }
}
