import type { ConstructionEnergyType, RecyclingCategory, TransportEnergyType } from '@carbonledger/shared'

/**
 * Inputs for authorized import coordination.
 * These types live in the records boundary so child services never depend on import-export.
 */

export interface ImportedBuildMaterialInput {
  materialName: string
  type: string
  quantity: number
  unit: string
  emissionFactor: number
  marketPrice: number | null
  unitPrice: number
  recyclingFactor: number
  recyclingCoefficient: number
}

export interface ImportedTransportRecordInput {
  vehicleName: string
  transportedMaterial: string
  transportQuantity: number
  transportDistance: number
  energyType: TransportEnergyType
  emissionFactor: number
  transportUnitPrice: number
}

export interface ImportedConstructionRecordInput {
  machineryName: string
  shiftCount: number
  energyType: ConstructionEnergyType
  energyPerShift: number
  emissionFactor: number
  shiftUnitPrice: number
}

export interface ImportedRecyclingRecordInput {
  materialName: string
  materialType: RecyclingCategory
  recyclingQuantity: number
  unit: string
  recyclingFactor: number
  recyclingCoefficient: number
  recyclingUnitPrice: number
}

export interface ImportedBuildMaterialsInput {
  materials: ImportedBuildMaterialInput[]
}

export interface ImportedTransportRecordsInput {
  records: ImportedTransportRecordInput[]
  skippedRows: number
}

export interface ImportedConstructionRecordsInput {
  records: ImportedConstructionRecordInput[]
  skippedRows: number
}

export interface ImportedRecyclingRecordsInput {
  records: ImportedRecyclingRecordInput[]
  skippedRows: number
}

export interface ImportedRecordsWriteResult {
  /** 新建记录条数 */
  imported: number
  /** 命中同键已有记录、按导入值覆盖更新的条数（原“重复即跳过”行为） */
  updated: number
  /** 真正无法导入的行（必填缺失 / 解析失败），不再用于表示“重复” */
  skippedRows: number
}
