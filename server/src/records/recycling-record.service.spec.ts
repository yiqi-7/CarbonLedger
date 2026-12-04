import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../prisma/prisma.service'
import type { AuditService } from '../audit/audit.service'
import { RecyclingRecordService } from './recycling-record.service'
import type { RecordAccessService } from './record-access.service'
import type { CreateRecyclingRecordDto, UpdateRecyclingRecordDto } from './records.dto'
import type { ImportedRecyclingRecordInput } from './import-inputs'

describe('RecyclingRecordService', () => {
  it('checks ownership and stores calculated fields for a custom record', async () => {
    const assertOwner = vi.fn().mockResolvedValue(undefined)
    const create = vi.fn().mockResolvedValue({ id: 11 })
    const service = new RecyclingRecordService(
      { recyclingRecord: { create } } as unknown as PrismaService,
      { assertOwner } as unknown as RecordAccessService,
    )

    const dto = {
      materialName: '废钢',
      materialType: '金属',
      recyclingQuantity: 10,
      unit: '吨',
      recyclingFactor: 2,
      recyclingCoefficient: 0.5,
      recyclingUnitPrice: 80,
    } as CreateRecyclingRecordDto

    await expect(service.createRecyclingRecord(7, 9, dto)).resolves.toEqual({ id: 11 })
    expect(assertOwner).toHaveBeenCalledWith(7, 9)
    expect(create).toHaveBeenCalledWith({
      data: {
        projectId: 7,
        materialName: '废钢',
        materialType: '金属',
        recyclingQuantity: 10,
        unit: '吨',
        recyclingFactor: 2,
        recyclingCoefficient: 0.5,
        recyclingUnitPrice: 80,
        sourceBuildMaterialId: null,
        isCustomMaterial: true,
        reductionAmount: 0.01,
        residualValue: 0.08,
      },
    })
  })

  it('preserves automatic-record semantics and clamps quantity while recalculating values', async () => {
    const existing = {
      id: 17,
      projectId: 42,
      materialName: '混凝土板',
      materialType: '其他',
      recyclingQuantity: 4,
      recyclingFactor: 2,
      recyclingCoefficient: 0.5,
      recyclingUnitPrice: 50,
      sourceBuildMaterialId: 7,
      isCustomMaterial: false,
    }
    const findFirst = vi.fn().mockResolvedValue(existing)
    const findUnique = vi.fn().mockResolvedValue({ id: 7, quantity: 10 })
    const update = vi.fn().mockResolvedValue({ id: 17, recyclingQuantity: 10 })
    const service = new RecyclingRecordService(
      {
        recyclingRecord: { findFirst, update },
        buildMaterial: { findUnique },
      } as unknown as PrismaService,
      { assertOwner: vi.fn().mockResolvedValue(undefined) } as unknown as RecordAccessService,
    )

    await expect(
      service.updateRecyclingRecord(42, 9, 17, {
        materialName: '不应修改',
        materialType: '金属',
        recyclingQuantity: 12,
        recyclingFactor: 99,
        recyclingCoefficient: 99,
        recyclingUnitPrice: 80,
      } as UpdateRecyclingRecordDto),
    ).resolves.toEqual({ id: 17, recyclingQuantity: 10 })

    expect(findFirst).toHaveBeenCalledWith({ where: { id: 17, projectId: 42 } })
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 7 } })
    expect(update).toHaveBeenCalledWith({
      where: { id: 17 },
      data: {
        materialName: '混凝土板',
        materialType: '其他',
        recyclingQuantity: 10,
        recyclingFactor: 2,
        recyclingCoefficient: 0.5,
        recyclingUnitPrice: 80,
        reductionAmount: 0.01,
        residualValue: 0.08,
      },
    })
  })

  it('keeps owner-scoped lookup and the existing not-found error for updates', async () => {
    const assertOwner = vi.fn().mockResolvedValue(undefined)
    const findFirst = vi.fn().mockResolvedValue(null)
    const update = vi.fn()
    const service = new RecyclingRecordService(
      { recyclingRecord: { findFirst, update } } as unknown as PrismaService,
      { assertOwner } as unknown as RecordAccessService,
    )

    await expect(
      service.updateRecyclingRecord(42, 9, 17, {} as UpdateRecyclingRecordDto),
    ).rejects.toThrow('回收记录不存在')
    expect(assertOwner).toHaveBeenCalledWith(42, 9)
    expect(update).not.toHaveBeenCalled()
  })

  it('deletes only an existing owner-scoped record', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 17 })
    const remove = vi.fn().mockResolvedValue(undefined)
    const service = new RecyclingRecordService(
      { recyclingRecord: { findFirst, delete: remove } } as unknown as PrismaService,
      { assertOwner: vi.fn().mockResolvedValue(undefined) } as unknown as RecordAccessService,
    )

    await expect(service.removeRecyclingRecord(42, 9, 17)).resolves.toEqual({ deleted: true })
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 17, projectId: 42 } })
    expect(remove).toHaveBeenCalledWith({ where: { id: 17 } })
  })

  it('同键重导覆盖更新：记录数不变、减碳量与残值重算、保留自动联动绑定、updated 计数为 1', async () => {
    const store = [{
      id: 41,
      projectId: 7,
      materialName: '废钢',
      materialType: '金属',
      recyclingQuantity: 1,
      unit: 't',
      recyclingFactor: 1,
      recyclingCoefficient: 1,
      recyclingUnitPrice: 1,
      sourceBuildMaterialId: 5,
      isCustomMaterial: false,
      dataSource: '自动联动',
      reductionAmount: 0.001,
      residualValue: 0.0001,
    }]
    const create = vi.fn()
    const update = vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
      const row = store.find(item => item.id === where.id)!
      Object.assign(row, data)
      return row
    })
    const auditRecord = vi.fn()
    const service = new RecyclingRecordService(
      {
        recyclingRecord: {
          findMany: vi.fn(async () => store.map(row => ({
            id: row.id,
            materialName: row.materialName,
            materialType: row.materialType,
          }))),
          create,
          update,
        },
      } as unknown as PrismaService,
      { assertOwner: vi.fn().mockResolvedValue(undefined) } as unknown as RecordAccessService,
      { record: auditRecord } as unknown as AuditService,
    )
    const records = [{
      materialName: '废钢', materialType: '金属', recyclingQuantity: 10, unit: 't',
      recyclingFactor: 2, recyclingCoefficient: 0.5, recyclingUnitPrice: 80,
    }] as ImportedRecyclingRecordInput[]

    await expect(service.importRecyclingRecords(7, 9, records)).resolves.toEqual({
      imported: 0,
      updated: 1,
      skippedRows: 0,
    })

    expect(create).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({
      recyclingQuantity: 10,
      unit: 't',
      recyclingFactor: 2,
      recyclingCoefficient: 0.5,
      recyclingUnitPrice: 80,
      // 减碳量仍按既有约定由共享公式计算（正值存储，展示时按负值口径）
      reductionAmount: 0.01,
      residualValue: 0.08,
    })
    // 导入表里没有的建材联动绑定与人工维护字段保持原值
    expect(store[0].sourceBuildMaterialId).toBe(5)
    expect(store[0].isCustomMaterial).toBe(false)
    expect(store[0].dataSource).toBe('自动联动')
    expect(auditRecord).toHaveBeenCalledWith(
      9, 'RECORD_UPDATED', 'RECYCLING_RECORD', '41', expect.stringContaining('废钢'),
    )
  })

  it('不同键的回收导入行仍然新建记录', async () => {
    const store: Array<{ id: number; [key: string]: unknown }> = []
    const update = vi.fn()
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: 11, ...data }
      store.push(row)
      return row
    })
    const service = new RecyclingRecordService(
      {
        recyclingRecord: { findMany: vi.fn(async () => []), create, update },
      } as unknown as PrismaService,
      { assertOwner: vi.fn().mockResolvedValue(undefined) } as unknown as RecordAccessService,
    )
    const records = [{
      materialName: '新回收材料', materialType: '其他', recyclingQuantity: 2, unit: 't',
      recyclingFactor: 1, recyclingCoefficient: 0.5, recyclingUnitPrice: 10,
    }] as ImportedRecyclingRecordInput[]

    await expect(service.importRecyclingRecords(7, 9, records)).resolves.toEqual({
      imported: 1,
      updated: 0,
      skippedRows: 0,
    })
    expect(update).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({ materialName: '新回收材料', isCustomMaterial: true, dataSource: '清单导入' })
  })
})
