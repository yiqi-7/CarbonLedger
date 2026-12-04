import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../prisma/prisma.service'
import type { AuditService } from '../audit/audit.service'
import { ConstructionRecordService } from './construction-record.service'
import type { RecordAccessService } from './record-access.service'
import type { CreateConstructionRecordDto, UpdateConstructionRecordDto } from './records.dto'
import type { ImportedConstructionRecordsInput } from './import-inputs'
import { StandardsService } from '../standards/standards.service'

const energyDefaults = {
  电力: { emissionFactor: 0.581, unit: 'kWh' },
  柴油: { emissionFactor: 2.632, unit: 'kg' },
  汽油: { emissionFactor: 2.34, unit: 'kg' },
}

describe('ConstructionRecordService', () => {
  it('writes imported records with duplicate filtering and derived fields', async () => {
    const findMany = vi.fn().mockResolvedValue([])
    const createMany = vi.fn().mockResolvedValue({ count: 1 })
    const service = new ConstructionRecordService(
      { constructionRecord: { findMany, createMany } } as unknown as PrismaService,
      {} as RecordAccessService,
      new StandardsService(),
    )
    const input = {
      records: [{ machineryName: '挖掘机', shiftCount: 3, energyType: '柴油', energyPerShift: 12,
        emissionFactor: 2.632, shiftUnitPrice: 80 }],
      skippedRows: 1,
    } as ImportedConstructionRecordsInput

    await expect(service.importConstructionRecords(7, 9, input)).resolves.toEqual({
      imported: 1,
      updated: 0,
      skippedRows: 1,
    })
    expect(findMany).toHaveBeenCalledWith({ where: { projectId: 7 } })
    expect(createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      isCustomMaterial: false,
      energyUnit: 'kg',
      totalEnergy: 36,
      emissionAmount: 36 * 2.632,
      totalPrice: (3 * 80) / 10000,
    })] })
  })

  it('同键重导覆盖更新：记录数不变、能耗与排放重算、保留标准机械绑定、updated 计数为 1', async () => {
    const store = [{
      id: 31,
      projectId: 7,
      machineryName: '挖掘机',
      shiftCount: 1,
      energyType: '电力',
      energyPerShift: 5,
      emissionFactor: 0.581,
      shiftUnitPrice: 10,
      standardMachineryNo: 9,
      standardSpecification: '标准规格',
      isCustomMaterial: true,
      dataSource: '手工录入',
      energyUnit: 'kWh',
      totalEnergy: 5,
      emissionAmount: 5 * 0.581,
      totalPrice: 0.001,
    }]
    const createMany = vi.fn()
    const update = vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
      const row = store.find(item => item.id === where.id)!
      Object.assign(row, data)
      return row
    })
    const auditRecord = vi.fn()
    const service = new ConstructionRecordService(
      {
        constructionRecord: {
          findMany: vi.fn(async () => store.map(row => ({ ...row }))),
          createMany,
          update,
        },
      } as unknown as PrismaService,
      {} as RecordAccessService,
      new StandardsService(),
      { record: auditRecord } as unknown as AuditService,
    )
    const input = {
      records: [{
        machineryName: '挖掘机', shiftCount: 3, energyType: '柴油', energyPerShift: 12,
        emissionFactor: 2.632, shiftUnitPrice: 80,
      }],
      skippedRows: 0,
    } as ImportedConstructionRecordsInput

    await expect(service.importConstructionRecords(7, 9, input)).resolves.toEqual({
      imported: 0,
      updated: 1,
      skippedRows: 0,
    })

    expect(createMany).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({
      shiftCount: 3,
      energyType: '柴油',
      energyPerShift: 12,
      emissionFactor: 2.632,
      shiftUnitPrice: 80,
      energyUnit: 'kg',
      totalEnergy: 36,
      emissionAmount: 36 * 2.632,
      totalPrice: (3 * 80) / 10000,
    })
    // 导入表里没有的标准机械绑定与人工维护字段保持原值
    expect(store[0].standardMachineryNo).toBe(9)
    expect(store[0].standardSpecification).toBe('标准规格')
    expect(store[0].isCustomMaterial).toBe(true)
    expect(store[0].dataSource).toBe('手工录入')
    expect(auditRecord).toHaveBeenCalledWith(
      9, 'RECORD_UPDATED', 'CONSTRUCTION_RECORD', '31', expect.stringContaining('挖掘机'),
    )
  })

  it('不同机械名称的施工导入行仍然新建记录', async () => {
    const store: Array<{ id: number; [key: string]: unknown }> = []
    const update = vi.fn()
    const createMany = vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const row of data) store.push({ id: store.length + 1, ...row })
      return { count: data.length }
    })
    const service = new ConstructionRecordService(
      {
        constructionRecord: { findMany: vi.fn(async () => []), createMany, update },
      } as unknown as PrismaService,
      {} as RecordAccessService,
      new StandardsService(),
    )
    const input = {
      records: [{
        machineryName: '新机械', shiftCount: 2, energyType: '电力', energyPerShift: 4,
        emissionFactor: 0.581, shiftUnitPrice: 30,
      }],
      skippedRows: 0,
    } as ImportedConstructionRecordsInput

    await expect(service.importConstructionRecords(7, 9, input)).resolves.toEqual({
      imported: 1,
      updated: 0,
      skippedRows: 0,
    })
    expect(update).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({ machineryName: '新机械', totalEnergy: 8 })
  })

  it('keeps owner check, default energy factor/unit, and shared formulas on create', async () => {
    const assertOwner = vi.fn().mockResolvedValue(undefined)
    const created = { id: 11 }
    const create = vi.fn().mockResolvedValue(created)
    const service = new ConstructionRecordService(
      { constructionRecord: { create } } as unknown as PrismaService,
      { assertOwner } as unknown as RecordAccessService,
      new StandardsService(),
    )

    const dto = {
      machineryName: '挖掘机',
      energyType: '柴油',
      shiftCount: 3,
      energyPerShift: 12,
      shiftUnitPrice: 80,
    } as CreateConstructionRecordDto

    await expect(service.createConstructionRecord(7, 9, dto)).resolves.toBe(created)
    expect(assertOwner).toHaveBeenCalledWith(7, 9)
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: 7,
        machineryName: '挖掘机',
        shiftCount: 3,
        energyType: '柴油',
        energyPerShift: 12,
        emissionFactor: energyDefaults.柴油.emissionFactor,
        energyUnit: energyDefaults.柴油.unit,
        totalEnergy: 36,
        emissionAmount: 36 * energyDefaults.柴油.emissionFactor,
        totalPrice: (3 * 80) / 10000,
        isCustomMaterial: true,
      }),
    })
  })

  it('keeps imported rows limited to shift count and unit price while recalculating shared fields', async () => {
    const assertOwner = vi.fn().mockResolvedValue(undefined)
    const existing = {
      id: 12,
      projectId: 7,
      machineryName: '导入机械',
      shiftCount: 2,
      energyType: '电力',
      energyPerShift: 5,
      emissionFactor: 0.9,
      shiftUnitPrice: 10,
      isCustomMaterial: false,
    }
    const findFirst = vi.fn().mockResolvedValue(existing)
    const updated = { id: 12 }
    const update = vi.fn().mockResolvedValue(updated)
    const service = new ConstructionRecordService(
      { constructionRecord: { findFirst, update } } as unknown as PrismaService,
      { assertOwner } as unknown as RecordAccessService,
      new StandardsService(),
    )
    const dto = {
      machineryName: '应被忽略',
      energyType: '柴油',
      energyPerShift: 99,
      shiftCount: 4,
      shiftUnitPrice: 25,
    } as UpdateConstructionRecordDto

    await expect(service.updateConstructionRecord(7, 9, 12, dto)).resolves.toBe(updated)
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 12, projectId: 7 } })
    expect(update).toHaveBeenCalledWith({
      where: { id: 12 },
      data: expect.objectContaining({
        machineryName: '导入机械',
        energyType: '电力',
        energyPerShift: 5,
        emissionFactor: 0.9,
        shiftCount: 4,
        shiftUnitPrice: 25,
        energyUnit: energyDefaults.电力.unit,
        totalEnergy: 20,
        emissionAmount: 20 * 0.9,
        totalPrice: (4 * 25) / 10000,
      }),
    })
  })

  it('allows custom energy changes and resets factor to the energy default', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 13,
      projectId: 7,
      machineryName: '旧机械',
      shiftCount: 1,
      energyType: '电力',
      energyPerShift: 2,
      emissionFactor: 0.581,
      shiftUnitPrice: 10,
      isCustomMaterial: true,
    })
    const update = vi.fn().mockResolvedValue({ id: 13 })
    const service = new ConstructionRecordService(
      { constructionRecord: { findFirst, update } } as unknown as PrismaService,
      { assertOwner: vi.fn().mockResolvedValue(undefined) } as unknown as RecordAccessService,
      new StandardsService(),
    )

    await service.updateConstructionRecord(7, 9, 13, {
      machineryName: '新机械',
      energyType: '汽油',
      energyPerShift: 3,
      shiftCount: 2,
      shiftUnitPrice: 20,
    } as UpdateConstructionRecordDto)

    expect(update).toHaveBeenCalledWith({
      where: { id: 13 },
      data: expect.objectContaining({
        machineryName: '新机械',
        energyType: '汽油',
        energyPerShift: 3,
        emissionFactor: energyDefaults.汽油.emissionFactor,
        energyUnit: energyDefaults.汽油.unit,
        totalEnergy: 6,
      }),
    })
  })
  it('accepts a standard selector without custom fields and rejects incomplete custom records', async () => {
    const standards = new StandardsService()
    const item = standards.listMachinery().find(x => x.availableEnergyTypes.length > 0)!
    const create = vi.fn().mockImplementation(({ data }) => Promise.resolve(data))
    const service = new ConstructionRecordService({ constructionRecord: { create } } as unknown as PrismaService, { assertOwner: vi.fn() } as unknown as RecordAccessService, standards)
    const dto = { standardMachineryNo: item.standardNo, shiftCount: 2, shiftUnitPrice: 1 }
    await expect(service.createConstructionRecord(1, 1, dto)).resolves.toMatchObject({ standardMachineryNo: item.standardNo })
    await expect(service.createConstructionRecord(1, 1, { shiftCount: 2, shiftUnitPrice: 1 })).rejects.toThrow()
  })

  it('validates energy changes against the existing standard machinery', async () => {
    const standards = new StandardsService()
    const item = standards.listMachinery().find(x => x.availableEnergyTypes.length > 0 && x.availableEnergyTypes.length < 3)!
    const invalid = (['电力', '柴油', '汽油'] as const).find(x => !item.availableEnergyTypes.includes(x))!
    const findFirst = vi.fn().mockResolvedValue({ standardMachineryNo: item.standardNo, isCustomMaterial: false })
    const service = new ConstructionRecordService({ constructionRecord: { findFirst } } as unknown as PrismaService, { assertOwner: vi.fn() } as unknown as RecordAccessService, standards)
    await expect(service.updateConstructionRecord(1, 1, 1, { energyType: invalid })).rejects.toThrow()
  })

})
