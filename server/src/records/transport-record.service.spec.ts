import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../prisma/prisma.service'
import type { AuditService } from '../audit/audit.service'
import { TransportRecordService } from './transport-record.service'
import type { RecordAccessService } from './record-access.service'
import type { CreateTransportRecordDto } from './records.dto'
import type { ImportedTransportRecordsInput } from './import-inputs'
import { StandardsService } from '../standards/standards.service'

describe('TransportRecordService', () => {
  it('writes imported records with duplicate filtering, factor auto-fill, units, and derived fields', async () => {
    const findMany = vi.fn().mockResolvedValue([])
    const findFirst = vi.fn().mockResolvedValue(null)
    const createConfig = vi.fn().mockResolvedValue({})
    const createMany = vi.fn().mockResolvedValue({ count: 1 })
    const service = new TransportRecordService(
      {
        transportRecord: { findMany, createMany },
        transportFactorConfig: { findFirst, create: createConfig },
      } as unknown as PrismaService,
      {} as RecordAccessService,
      new StandardsService(),
    )
    const input = {
      records: [{ vehicleName: '自卸车', transportedMaterial: '砂石', transportQuantity: 3,
        transportDistance: 50, energyType: '柴油', emissionFactor: 2, transportUnitPrice: 0.8 }],
      skippedRows: 2,
    } as ImportedTransportRecordsInput

    await expect(service.importTransportRecords(7, 9, input)).resolves.toEqual({
      imported: 1,
      updated: 0,
      skippedRows: 2,
    })
    expect(findMany).toHaveBeenCalledWith({ where: { projectId: 7 } })
    expect(createConfig).toHaveBeenCalledWith({ data: { projectId: 7, vehicleName: '自卸车', energyType: '柴油', emissionFactor: 2 } })
    expect(createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ isCustomMaterial: false, emissionAmount: 0.3, transportTotalPrice: (50 * 3 * 0.8) / 10000 })] })
  })

  it('同键重导覆盖更新：记录数不变、字段更新、保留标准绑定与因子单位、updated 计数为 1', async () => {
    const store = [{
      id: 21,
      projectId: 7,
      vehicleName: '自卸车',
      transportedMaterial: '砂石',
      transportQuantity: 1,
      transportDistance: 10,
      energyType: '柴油',
      standardNo: 3,
      factorUnit: 'kgCO2e/(t·km)',
      emissionFactor: 1,
      transportUnitPrice: 1,
      isCustomMaterial: true,
      dataSource: '手工录入',
      emissionAmount: 0.01,
      transportTotalPrice: 0.001,
    }]
    const createMany = vi.fn()
    const createConfig = vi.fn()
    const update = vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
      const row = store.find(item => item.id === where.id)!
      Object.assign(row, data)
      return row
    })
    const auditRecord = vi.fn()
    const service = new TransportRecordService(
      {
        transportRecord: { findMany: vi.fn(async () => store.map(row => ({ ...row }))), createMany, update },
        transportFactorConfig: { findFirst: vi.fn(async () => ({ id: 1 })), create: createConfig },
      } as unknown as PrismaService,
      {} as RecordAccessService,
      new StandardsService(),
      { record: auditRecord } as unknown as AuditService,
    )
    const input = {
      records: [{
        vehicleName: '自卸车', transportedMaterial: '砂石', transportQuantity: 3, transportDistance: 50,
        energyType: '汽油', emissionFactor: 2, transportUnitPrice: 0.8,
      }],
      skippedRows: 0,
    } as ImportedTransportRecordsInput

    await expect(service.importTransportRecords(7, 9, input)).resolves.toEqual({
      imported: 0,
      updated: 1,
      skippedRows: 0,
    })

    expect(createMany).not.toHaveBeenCalled()
    expect(createConfig).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({
      transportQuantity: 3,
      transportDistance: 50,
      energyType: '汽油',
      emissionFactor: 2,
      transportUnitPrice: 0.8,
      emissionAmount: 0.3,
      transportTotalPrice: (50 * 3 * 0.8) / 10000,
    })
    // 导入表里没有的绑定关系与人工维护字段保持原值
    expect(store[0].standardNo).toBe(3)
    expect(store[0].factorUnit).toBe('kgCO2e/(t·km)')
    expect(store[0].isCustomMaterial).toBe(true)
    expect(store[0].dataSource).toBe('手工录入')
    expect(auditRecord).toHaveBeenCalledWith(
      9, 'RECORD_UPDATED', 'TRANSPORT_RECORD', '21', expect.stringContaining('自卸车'),
    )
  })

  it('不同键的运输导入行仍然新建记录', async () => {
    const store: Array<{ id: number; [key: string]: unknown }> = []
    const update = vi.fn()
    const createMany = vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const row of data) store.push({ id: store.length + 1, ...row })
      return { count: data.length }
    })
    const service = new TransportRecordService(
      {
        transportRecord: { findMany: vi.fn(async () => []), createMany, update },
        transportFactorConfig: { findFirst: vi.fn(async () => ({ id: 1 })), create: vi.fn() },
      } as unknown as PrismaService,
      {} as RecordAccessService,
      new StandardsService(),
    )
    const input = {
      records: [{
        vehicleName: '新车辆', transportedMaterial: '砂石', transportQuantity: 3, transportDistance: 50,
        energyType: '柴油', emissionFactor: 2, transportUnitPrice: 0.8,
      }],
      skippedRows: 0,
    } as ImportedTransportRecordsInput

    await expect(service.importTransportRecords(7, 9, input)).resolves.toEqual({
      imported: 1,
      updated: 0,
      skippedRows: 0,
    })
    expect(update).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({ vehicleName: '新车辆', transportedMaterial: '砂石' })
  })

  it('uses standard factor units and material distance defaults when omitted', async () => {
    const create = vi.fn().mockImplementation(({ data }) => Promise.resolve(data))
    const service = new TransportRecordService(
      { transportRecord: { create } } as unknown as PrismaService,
      { assertOwner: vi.fn().mockResolvedValue(undefined) } as unknown as RecordAccessService,
      new StandardsService(),
    )
    await service.createTransportRecord(7, 9, {
      standardNo: 1,
      transportedMaterial: 'C30 混凝土',
      transportQuantity: 10,
      transportUnitPrice: 0,
    } as CreateTransportRecordDto)
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        transportDistance: 40,
        energyType: '汽油',
        standardNo: 1,
        factorUnit: 'kgCO2e/(t·km)',
        emissionFactor: expect.closeTo(0.334, 8),
        emissionAmount: expect.closeTo(0.1336, 8),
      }),
    })
  })

  it('keeps owner check, factor lookup, and the total-price formula', async () => {
    const assertOwner = vi.fn().mockResolvedValue(undefined)
    const findFirst = vi.fn().mockResolvedValue({
      vehicleName: '自卸车',
      energyType: '柴油',
      emissionFactor: 2,
    })
    const created = { id: 11 }
    const create = vi.fn().mockResolvedValue(created)
    const service = new TransportRecordService(
      {
        transportFactorConfig: { findFirst },
        transportRecord: { create },
      } as unknown as PrismaService,
      { assertOwner } as unknown as RecordAccessService,
      new StandardsService(),
    )

    const dto = {
      factorConfigId: 4,
      transportedMaterial: '砂石',
      transportQuantity: 3,
      transportDistance: 50,
      transportUnitPrice: 0.8,
    } as CreateTransportRecordDto

    await expect(service.createTransportRecord(7, 9, dto)).resolves.toBe(created)
    expect(assertOwner).toHaveBeenCalledWith(7, 9)
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 4, projectId: 7 } })
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: 7,
        transportQuantity: 3,
        transportDistance: 50,
        transportUnitPrice: 0.8,
        emissionAmount: 0.3,
        transportTotalPrice: (50 * 3 * 0.8) / 10000,
      }),
    })
  })
  it('updates a selected standard with kg factors and rejects relabeling', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 2, vehicleName: '旧车', energyType: '柴油', emissionFactor: 2, standardNo: null, factorUnit: 'kgCO2e/(t·km)', isCustomMaterial: true, transportQuantity: 10, transportDistance: 40, transportUnitPrice: 0, transportedMaterial: '砂石' })
    const update = vi.fn().mockImplementation(({ data }) => Promise.resolve(data))
    const service = new TransportRecordService({ transportRecord: { findFirst, update } } as unknown as PrismaService, { assertOwner: vi.fn() } as unknown as RecordAccessService, new StandardsService())
    await service.updateTransportRecord(7, 9, 2, { standardNo: 1 })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ emissionFactor: 0.334, emissionAmount: 0.1336 }) }))
    await expect(service.updateTransportRecord(7, 9, 2, { factorUnit: 'tCO2e/(t·km)' })).rejects.toThrow()
  })

})
