import ExcelJS from 'exceljs'
import type {
  BuildMaterialRecord,
  ConstructionRecord,
  RecyclingRecord,
  TransportRecord,
} from '@carbonledger/shared'

/**
 * 清单导出：列与工作表名与旧版导出文件一致。
 */

/** 统一保留 3 位小数，避免导出出现 25.00896000000001 这类浮点长尾。 */
function round3(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : value
}

function newWorkbookWithSheet(sheetName: string): { workbook: ExcelJS.Workbook; sheet: ExcelJS.Worksheet } {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet(sheetName)
  return { workbook, sheet }
}

function writeTable(
  sheet: ExcelJS.Worksheet,
  headers: Array<{ header: string; key: string; width?: number }>,
  rows: Array<Record<string, string | number | null>>,
): void {
  sheet.columns = headers.map(item => ({ header: item.header, key: item.key, width: item.width ?? 16 }))
  for (const row of rows) sheet.addRow(row)
  sheet.getRow(1).font = { bold: true }
}

/**
 * 建材清单导出：列与页面表格一致（含排放量、总价等计算列）。
 * 计算列只作核对参考，导入时按用量与因子重新计算，不参与解析。
 */
export async function buildBuildMaterialWorkbook(
  materials: BuildMaterialRecord[],
): Promise<Buffer> {
  const { workbook, sheet } = newWorkbookWithSheet('材料清单')
  writeTable(
    sheet,
    [
      { header: '材料名称', key: 'materialName', width: 20 },
      { header: '类别', key: 'type', width: 14 },
      { header: '用量', key: 'quantity', width: 12 },
      { header: '单位', key: 'unit', width: 10 },
      { header: '碳排放因子', key: 'emissionFactor', width: 14 },
      { header: '排放量（tCO₂e）', key: 'emissionAmount', width: 16 },
      { header: '市场价（元）', key: 'marketPrice', width: 14 },
      { header: '成交价（元）', key: 'unitPrice', width: 14 },
      { header: '总价（万元）', key: 'totalPrice', width: 14 },
      { header: '回收因子', key: 'recyclingFactor', width: 12 },
      { header: '回收系数', key: 'recyclingCoefficient', width: 12 },
    ],
    materials.map(material => ({
      materialName: material.materialName,
      type: material.type,
      quantity: material.quantity,
      unit: material.unit,
      emissionFactor: material.emissionFactor,
      emissionAmount: round3(material.emissionAmount),
      marketPrice: material.marketPrice,
      unitPrice: material.unitPrice,
      totalPrice: round3(material.totalPrice),
      recyclingFactor: material.recyclingFactor,
      recyclingCoefficient: material.recyclingCoefficient,
    })),
  )
  return toBuffer(workbook)
}

/** 运输清单导出：列与页面表格一致（含排放量、总价） */
export async function buildTransportWorkbook(records: TransportRecord[]): Promise<Buffer> {
  const { workbook, sheet } = newWorkbookWithSheet('运输记录清单')
  writeTable(
    sheet,
    [
      { header: '车辆名称', key: 'vehicleName', width: 24 },
      { header: '运输货物', key: 'transportedMaterial', width: 20 },
      { header: '运输量', key: 'transportQuantity', width: 12 },
      { header: '运距', key: 'transportDistance', width: 12 },
      { header: '能源类型', key: 'energyType', width: 12 },
      { header: '碳排放因子', key: 'emissionFactor', width: 14 },
      { header: '排放量（tCO₂e）', key: 'emissionAmount', width: 16 },
      { header: '运输单价（元/(t·km)）', key: 'transportUnitPrice', width: 18 },
      { header: '运输总价（万元）', key: 'transportTotalPrice', width: 16 },
    ],
    records.map(record => ({
      vehicleName: record.vehicleName,
      transportedMaterial: record.transportedMaterial,
      transportQuantity: record.transportQuantity,
      transportDistance: record.transportDistance,
      energyType: record.energyType,
      emissionFactor: record.emissionFactor,
      emissionAmount: round3(record.emissionAmount),
      transportUnitPrice: record.transportUnitPrice,
      transportTotalPrice: round3(record.transportTotalPrice),
    })),
  )
  return toBuffer(workbook)
}

/** 工程台班清单导出：列与页面表格一致（含能源总耗、排放量与总价） */
export async function buildConstructionWorkbook(records: ConstructionRecord[]): Promise<Buffer> {
  const { workbook, sheet } = newWorkbookWithSheet('工程台班清单')
  writeTable(
    sheet,
    [
      { header: '机械名称', key: 'machineryName', width: 24 },
      { header: '台班数', key: 'shiftCount', width: 12 },
      { header: '能源类型', key: 'energyType', width: 12 },
      { header: '单位台班能耗', key: 'energyPerShift', width: 16 },
      { header: '能源单位', key: 'energyUnit', width: 12 },
      { header: '能源总耗', key: 'totalEnergy', width: 14 },
      { header: '碳排放因子', key: 'emissionFactor', width: 14 },
      { header: '排放量（tCO₂e）', key: 'emissionAmount', width: 16 },
      { header: '台班单价（元）', key: 'shiftUnitPrice', width: 16 },
      { header: '台班总价（万元）', key: 'totalPrice', width: 16 },
    ],
    records.map(record => ({
      machineryName: record.machineryName,
      shiftCount: record.shiftCount,
      energyType: record.energyType,
      energyPerShift: record.energyPerShift,
      energyUnit: record.energyUnit,
      totalEnergy: round3(record.totalEnergy),
      emissionFactor: record.emissionFactor,
      emissionAmount: round3(record.emissionAmount / 1000),
      shiftUnitPrice: record.shiftUnitPrice,
      totalPrice: round3(record.totalPrice),
    })),
  )
  return toBuffer(workbook)
}

/** 回收清单导出：列与页面表格一致（含减碳量、残值） */
export async function buildRecyclingWorkbook(records: RecyclingRecord[]): Promise<Buffer> {
  const { workbook, sheet } = newWorkbookWithSheet('回收记录清单')
  writeTable(
    sheet,
    [
      { header: '回收材料', key: 'materialName', width: 20 },
      { header: '材料类别', key: 'materialType', width: 14 },
      { header: '回收量', key: 'recyclingQuantity', width: 12 },
      { header: '单位', key: 'unit', width: 10 },
      { header: '回收因子', key: 'recyclingFactor', width: 14 },
      { header: '回收系数', key: 'recyclingCoefficient', width: 12 },
      { header: '减碳量（tCO₂e）', key: 'reductionAmount', width: 16 },
      { header: '回收单价（元/单位）', key: 'recyclingUnitPrice', width: 18 },
      { header: '残值（万元）', key: 'residualValue', width: 14 },
    ],
    records.map(record => ({
      materialName: record.materialName,
      materialType: record.materialType,
      recyclingQuantity: record.recyclingQuantity,
      unit: record.unit,
      recyclingFactor: record.recyclingFactor,
      recyclingCoefficient: record.recyclingCoefficient,
      reductionAmount: round3(record.reductionAmount),
      recyclingUnitPrice: record.recyclingUnitPrice,
      residualValue: round3(record.residualValue),
    })),
  )
  return toBuffer(workbook)
}

export async function toBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  const arrayBuffer = await workbook.xlsx.writeBuffer()
  return Buffer.from(arrayBuffer as ArrayBuffer)
}