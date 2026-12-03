import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import {
  parseBuildMaterialWorkbook,
  parseConstructionWorkbook,
  parseRecyclingWorkbook,
  parseTransportWorkbook,
} from './import-parsers'
import {
  buildBuildMaterialWorkbook,
  buildConstructionWorkbook,
  buildRecyclingWorkbook,
  buildTransportWorkbook,
} from './list-exporters'
import type { BuildMaterialRecord, ConstructionRecord, RecyclingRecord, TransportRecord } from '@carbonledger/shared'

describe('旧版 Excel 导入规则', () => {
  it('建材表：完整导入，必需字段缺失时整表报错', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('材料清单')
    sheet.addRow(['材料名称', '类型', '用量', '碳排因子', '市场价（元）', '成交价（元）', '回收因子', '回收系数'])
    sheet.addRow(['混凝土', '混凝土', 120, 280, 330, 300, 80, 0.9])
    const parsed = parseBuildMaterialWorkbook(workbook)
    expect(parsed.materials).toHaveLength(1)
    expect(parsed.materials[0]).toMatchObject({
      materialName: '混凝土',
      quantity: 120,
      unit: 'm³',
      emissionFactor: 280,
      recyclingFactor: 80,
      recyclingCoefficient: 0.9,
    })

    sheet.getRow(2).getCell(1).value = '钢材'
    sheet.getRow(2).getCell(2).value = '钢材'
    const steel = parseBuildMaterialWorkbook(workbook)
    expect(steel.materials[0].type).toBe('金属')

    sheet.addRow(['钢材', '金属', '', 2, '', 4000, 0, 0])
    expect(() => parseBuildMaterialWorkbook(workbook)).toThrow('不能为空')
  })

  it('客户材料表：表名回退、无类型列、单位文本、零因子价格和空值占位均兼容', () => {
    const workbook = new ExcelJS.Workbook()
    workbook.addWorksheet('材料清单').addRow(['项目说明'])
    const sheet = workbook.addWorksheet('客户提供的清单')
    sheet.addRow(['名称', '使用量', '材料单位', '碳排放系数', '市场价格', '单价', '回收因子', '再生系数'])
    sheet.addRow(['新材料', '12.5 kg', 'kg', '2.05e3kg/t', '—', '0元', '/', '暂无'])
    sheet.addRow(['零排放', 1, '件', 0, '无', 10, '-', '–'])
    const parsed = parseBuildMaterialWorkbook(workbook)
    expect(parsed.sheetName).toBe('客户提供的清单')
    expect(parsed.materials).toEqual([
      { materialName: '新材料', type: '', quantity: 12.5, unit: 'kg', emissionFactor: 2050, marketPrice: null, unitPrice: 0, recyclingFactor: 0, recyclingCoefficient: 0 },
      { materialName: '零排放', type: '', quantity: 1, unit: '件', emissionFactor: 0, marketPrice: null, unitPrice: 10, recyclingFactor: 0, recyclingCoefficient: 0 },
    ])
    sheet.getRow(2).getCell(2).value = '0kg'
    expect(() => parseBuildMaterialWorkbook(workbook)).toThrow('回收系数无效')
  })

  it('运输表：国标铁路等运输能源类型兼容', () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('运输记录清单')
    sheet.addRow(['车辆名称', '运输货物', '运输量', '运距', '能源类型', '碳排放因子', '运输单价'])
    sheet.addRow(['电力机车', '钢材', 10, 120, '电力', 0.01, 0])
    sheet.addRow(['船运', '砂石', 12, 300, '其他', 0.05, 0])
    expect(parseTransportWorkbook(workbook).records.map(record => record.energyType)).toEqual(['电力', '其他'])
  })

  it('运输表：仅旧版必填列用于跳过判定，万元单价转元', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('运输记录清单')
    sheet.addRow(['车辆名称', '运输货物', '运输量', '运距', '能源类型', '碳排放因子', '运输单价（万元）'])
    sheet.addRow(['柴油货车', '钢材', 10, 50, '柴油', 0.12, 0.0008])
    sheet.addRow(['缺少字段', '', 5, 20, '汽油', 0.1, 0.001])
    const parsed = parseTransportWorkbook(workbook)
    expect(parsed.records).toHaveLength(2)
    expect(parsed.records[0].transportUnitPrice).toBe(8)
    expect(parsed.records[1].transportedMaterial).toBe('')
    expect(parsed.skippedRows).toBe(0)
  })

  it('施工表：跳过不完整行，台班数必须为正安全整数', () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('工程台班清单')
    sheet.addRow(['机械名称', '台班数', '能源类型', '单位台班能耗', '碳排放因子', '台班单价（元）'])
    sheet.addRow(['塔吊', 3, '电力', 100, 0.581, 500])
    sheet.addRow(['缺失行', '', '柴油', 20, 2.632, 200])
    expect(parseConstructionWorkbook(workbook)).toMatchObject({
      skippedRows: 1,
      records: [{ machineryName: '塔吊', shiftCount: 3, energyType: '电力' }],
    })

    sheet.addRow(['错误台班', 1.5, '电力', 100, 0.581, 500])
    expect(() => parseConstructionWorkbook(workbook)).toThrow('数据无效')
  })
})

describe('旧版 Excel 导出列', () => {
  it('建材、运输、施工导出工作表和列名符合旧版清单', async () => {
    const build = await buildBuildMaterialWorkbook([] as BuildMaterialRecord[])
    const transport = await buildTransportWorkbook([] as TransportRecord[])
    const construction = await buildConstructionWorkbook([] as ConstructionRecord[])

    const readHeaders = async (bytes: Buffer) => {
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(bytes as unknown as ArrayBuffer)
      const sheet = workbook.worksheets[0]
      return {
        name: sheet.name,
        headers: sheet.getRow(1).values.slice(1),
      }
    }

    expect(await readHeaders(build)).toMatchObject({
      name: '材料清单',
      headers: ['材料名称', '类别', '用量', '单位', '碳排放因子', '排放量（tCO₂e）', '市场价（元）', '成交价（元）', '总价（万元）', '回收因子', '回收系数'],
    })
    expect(await readHeaders(transport)).toMatchObject({
      name: '运输记录清单',
      headers: ['车辆名称', '运输货物', '运输量', '运距', '能源类型', '碳排放因子', '排放量（tCO₂e）', '运输单价（元/(t·km)）', '运输总价（万元）'],
    })
    const recycling = await buildRecyclingWorkbook([] as RecyclingRecord[])
    expect(await readHeaders(construction)).toMatchObject({
      name: '工程台班清单',
      headers: ['机械名称', '台班数', '能源类型', '单位台班能耗', '能源单位', '能源总耗', '碳排放因子', '排放量（tCO₂e）', '台班单价（元）', '台班总价（万元）'],
    })
    expect(await readHeaders(recycling)).toMatchObject({
      name: '回收记录清单',
      headers: ['回收材料', '材料类别', '回收量', '单位', '回收因子', '回收系数', '减碳量（tCO₂e）', '回收单价（元/单位）', '残值（万元）'],
    })
  })
})


describe('清单导出 → 导入 往返一致（导出格式即导入格式）', () => {
  const materials = [
    {
      id: 1, materialName: '通用陶瓷砖', type: '其他', quantity: 1529, unit: '㎡',
      emissionFactor: 21, emissionAmount: 32.109, marketPrice: 700, unitPrice: 600,
      totalPrice: 91.74, recyclingFactor: 400, recyclingCoefficient: 0.8,
    },
    {
      id: 2, materialName: '水泥P52.5', type: '水泥及砂浆', quantity: 668, unit: 't',
      emissionFactor: 471, emissionAmount: 314.628, marketPrice: null, unitPrice: 700,
      totalPrice: 46.76, recyclingFactor: 0, recyclingCoefficient: 0,
    },
  ] as unknown as BuildMaterialRecord[]

  it('建材：单位、类别、价格与回收参数原样保留', async () => {
    const buffer = await buildBuildMaterialWorkbook(materials)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer as never)
    const parsed = parseBuildMaterialWorkbook(workbook)
    expect(parsed.sheetName).toBe('材料清单')
    expect(parsed.materials).toHaveLength(2)
    parsed.materials.forEach((material, index) => {
      const source = materials[index]
      expect(material).toMatchObject({
        materialName: source.materialName,
        type: source.type,
        quantity: source.quantity,
        unit: source.unit,
        emissionFactor: source.emissionFactor,
        unitPrice: source.unitPrice,
        recyclingFactor: source.recyclingFactor,
        recyclingCoefficient: source.recyclingCoefficient,
      })
    })
    expect(parsed.materials[1].marketPrice).toBeNull()
  })

  it('运输：车辆、货物、运量与单价原样保留', async () => {
    const records = [{
      id: 1, vehicleName: '轻型汽油货车运输（载重 2t）', transportedMaterial: '通用陶瓷砖',
      transportQuantity: 153, transportDistance: 40, energyType: '汽油',
      emissionFactor: 0.334, emissionAmount: 2.044, transportUnitPrice: 0.8, transportTotalPrice: 0.0005,
    }] as unknown as TransportRecord[]
    const buffer = await buildTransportWorkbook(records)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer as never)
    const parsed = parseTransportWorkbook(workbook)
    expect(parsed.records).toHaveLength(1)
    expect(parsed.records[0]).toMatchObject({
      vehicleName: records[0].vehicleName,
      transportedMaterial: records[0].transportedMaterial,
      transportQuantity: 153,
      transportDistance: 40,
      energyType: '汽油',
      emissionFactor: 0.334,
      transportUnitPrice: 0.8,
    })
  })

  it('回收：类别、数量、因子与单价原样保留', async () => {
    const records = [{
      id: 1, materialName: '铸造生铁', materialType: '金属', recyclingQuantity: 275, unit: 't',
      recyclingFactor: 1240, recyclingCoefficient: 0.85, reductionAmount: 289.85,
      recyclingUnitPrice: 2100, residualValue: 57.75, isCustomMaterial: true, sourceBuildMaterialId: null,
    }] as unknown as RecyclingRecord[]
    const buffer = await buildRecyclingWorkbook(records)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer as never)
    const parsed = parseRecyclingWorkbook(workbook)
    expect(parsed.records).toHaveLength(1)
    expect(parsed.records[0]).toMatchObject({
      materialName: '铸造生铁',
      materialType: '金属',
      recyclingQuantity: 275,
      unit: 't',
      recyclingFactor: 1240,
      recyclingCoefficient: 0.85,
      recyclingUnitPrice: 2100,
    })
  })

  it('施工：机械、台班与能耗原样保留', async () => {
    const records = [{
      id: 1, machineryName: '涡浆式混凝土搅拌机 250L', shiftCount: 20, energyType: '电力',
      energyPerShift: 34.1, energyUnit: 'kWh', totalEnergy: 682, emissionFactor: 0.581,
      emissionAmount: 396.242, shiftUnitPrice: 2000, totalPrice: 4,
    }] as unknown as ConstructionRecord[]
    const buffer = await buildConstructionWorkbook(records)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer as never)
    const parsed = parseConstructionWorkbook(workbook)
    expect(parsed.records).toHaveLength(1)
    expect(parsed.records[0]).toMatchObject({
      machineryName: records[0].machineryName,
      shiftCount: 20,
      energyType: '电力',
      energyPerShift: 34.1,
      emissionFactor: 0.581,
      shiftUnitPrice: 2000,
    })
  })
})
