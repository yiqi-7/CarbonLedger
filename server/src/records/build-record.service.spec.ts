import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../prisma/prisma.service'
import type { AuditService } from '../audit/audit.service'
import { BuildRecordService } from './build-record.service'
import type { RecordAccessService } from './record-access.service'
import type { RecyclingSyncService } from './recycling-sync.service'
import type { CreateBuildMaterialDto } from './records.dto'
import type { ImportedBuildMaterialsInput } from './import-inputs'

describe('BuildRecordService', () => {
  it('writes authorized imported materials with legacy resolution and sync order', async () => {
    const calls: string[] = []
    const findMany = vi.fn(async () => {
      calls.push('existing')
      return []
    })
    const findConfigs = vi.fn(async () => {
      calls.push('configs')
      return [{ name: '混凝土', category: '混凝土', materialUnit: 'm³' }]
    })
    const create = vi.fn(async () => {
      calls.push('create')
      return { id: 11 }
    })
    const transaction = vi.fn(async (operations: unknown[]) => {
      calls.push('transaction')
      return Promise.all(operations as Promise<{ id: number }>[])
    })
    const syncRecycling = vi.fn(async () => {
      calls.push('sync')
    })
    const service = new BuildRecordService(
      {
        buildMaterial: { findMany, create },
        buildFactorConfig: { findMany: findConfigs },
        $transaction: transaction,
      } as unknown as PrismaService,
      {} as RecordAccessService,
      { syncRecycling } as unknown as RecyclingSyncService,
    )
    const input = {
      materials: [{
        materialName: '混凝土', type: '混凝土', quantity: 3, unit: '', emissionFactor: 2.5,
        marketPrice: null, unitPrice: 10, recyclingFactor: 0.2, recyclingCoefficient: 0.4,
      }],
    } as ImportedBuildMaterialsInput

    await expect(service.importBuildMaterials(7, 9, input)).resolves.toEqual({
      imported: 1,
      updated: 0,
      skippedRows: 0,
    })
    expect(calls).toEqual(['existing', 'configs', 'create', 'transaction', 'sync'])
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ isCustomMaterial: false, unit: 'm³' }) })
    expect(syncRecycling).toHaveBeenCalledWith(7, [11])
  })

  it('同键重导覆盖更新已有记录：记录数不变、业务字段更新、updated 计数为 1', async () => {
    // 用内存表模拟数据库，直接断言“记录数量不变”与字段落地情况
    const store = [{
      id: 5,
      projectId: 7,
      materialName: '混凝土',
      type: '混凝土',
      quantity: 1,
      unit: 'm³',
      emissionFactor: 1,
      marketPrice: null as number | null,
      unitPrice: 1,
      recyclingFactor: 0,
      recyclingCoefficient: 0,
      isCustomMaterial: true,
      dataSource: '手工录入',
      emissionAmount: 0.001,
      totalPrice: 0.0001,
      isParticipatingInRecyclingCalculation: false,
    }]
    const create = vi.fn()
    const update = vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
      const row = store.find(item => item.id === where.id)!
      Object.assign(row, data)
      return row
    })
    const syncRecycling = vi.fn()
    const auditRecord = vi.fn()
    const service = new BuildRecordService(
      {
        buildMaterial: {
          findMany: vi.fn(async () => store.map(row => ({ ...row }))),
          create,
          update,
        },
        buildFactorConfig: {
          findMany: vi.fn(async () => [{ name: '混凝土', category: '混凝土', materialUnit: 'm³' }]),
        },
        $transaction: vi.fn(),
      } as unknown as PrismaService,
      {} as RecordAccessService,
      { syncRecycling } as unknown as RecyclingSyncService,
      { record: auditRecord } as unknown as AuditService,
    )
    const input = {
      materials: [{
        materialName: '混凝土', type: '混凝土', quantity: 3, unit: '', emissionFactor: 2.5,
        marketPrice: 8, unitPrice: 10, recyclingFactor: 0.2, recyclingCoefficient: 0.4,
      }],
    } as ImportedBuildMaterialsInput

    await expect(service.importBuildMaterials(7, 9, input)).resolves.toEqual({
      imported: 0,
      updated: 1,
      skippedRows: 0,
    })

    expect(create).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({
      quantity: 3,
      unit: 'm³',
      emissionFactor: 2.5,
      marketPrice: 8,
      unitPrice: 10,
      recyclingFactor: 0.2,
      recyclingCoefficient: 0.4,
      emissionAmount: 0.0075,
      totalPrice: 0.003,
      isParticipatingInRecyclingCalculation: true,
    })
    // 导入表里没有的字段必须保持原值
    expect(store[0].isCustomMaterial).toBe(true)
    expect(store[0].dataSource).toBe('手工录入')
    expect(syncRecycling).toHaveBeenCalledWith(7, [5])
    expect(auditRecord).toHaveBeenCalledWith(
      9, 'RECORD_UPDATED', 'BUILD_MATERIAL', '5', expect.stringContaining('混凝土'),
    )
  })

  it('不同键的导入行仍然新建记录', async () => {
    const store: Array<{ id: number; [key: string]: unknown }> = []
    const update = vi.fn()
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: 11, ...data }
      store.push(row)
      return row
    })
    const service = new BuildRecordService(
      {
        buildMaterial: { findMany: vi.fn(async () => []), create, update },
        buildFactorConfig: {
          findMany: vi.fn(async () => [{ name: '混凝土', category: '混凝土', materialUnit: 'm³' }]),
        },
        $transaction: vi.fn(async (operations: unknown[]) => Promise.all(operations as Promise<unknown>[])),
      } as unknown as PrismaService,
      {} as RecordAccessService,
      { syncRecycling: vi.fn() } as unknown as RecyclingSyncService,
    )
    const input = {
      materials: [{
        materialName: '新加材料', type: '混凝土', quantity: 2, unit: '', emissionFactor: 2,
        marketPrice: null, unitPrice: 5, recyclingFactor: 0, recyclingCoefficient: 0,
      }],
    } as ImportedBuildMaterialsInput

    await expect(service.importBuildMaterials(7, 9, input)).resolves.toEqual({
      imported: 1,
      updated: 0,
      skippedRows: 0,
    })
    expect(update).not.toHaveBeenCalled()
    expect(store).toHaveLength(1)
    expect(store[0]).toMatchObject({ materialName: '新加材料', quantity: 2, unitPrice: 5 })
  })

  it('keeps owner check, factor config lookup, persistence, and recycling sync order', async () => {
    const calls: string[] = []
    const config = {
      name: '混凝土',
      category: '混凝土',
      materialUnit: 'm³',
      emissionFactor: 2.5,
      recyclingFactor: 0.2,
      recyclingCoefficient: 0.4,
    }
    const created = { id: 11 }
    const assertOwner = vi.fn(async () => {
      calls.push('owner')
    })
    const findFirst = vi.fn(async () => {
      calls.push('config')
      return config
    })
    const create = vi.fn(async () => {
      calls.push('create')
      return created
    })
    const syncRecycling = vi.fn(async () => {
      calls.push('sync')
    })
    const service = new BuildRecordService(
      {
        buildFactorConfig: { findFirst },
        buildMaterial: { create },
      } as unknown as PrismaService,
      { assertOwner } as unknown as RecordAccessService,
      { syncRecycling } as unknown as RecyclingSyncService,
    )

    const dto = {
      factorConfigId: 4,
      quantity: 3,
      unitPrice: 10,
    } as CreateBuildMaterialDto
    await expect(service.createBuildMaterial(7, 9, dto)).resolves.toBe(created)

    expect(calls).toEqual(['owner', 'config', 'create', 'sync'])
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 4, projectId: 7 } })
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: 7,
        materialName: '混凝土',
        type: '混凝土',
        quantity: 3,
        unit: 'm³',
        emissionFactor: 2.5,
        recyclingFactor: 0.2,
        recyclingCoefficient: 0.4,
      }),
    })
    expect(syncRecycling).toHaveBeenCalledWith(7, [11])
  })

  it('preserves the missing factor config error and skips persistence/sync', async () => {
    const create = vi.fn()
    const syncRecycling = vi.fn()
    const service = new BuildRecordService(
      {
        buildFactorConfig: { findFirst: vi.fn().mockResolvedValue(null) },
        buildMaterial: { create },
      } as unknown as PrismaService,
      { assertOwner: vi.fn().mockResolvedValue(undefined) } as unknown as RecordAccessService,
      { syncRecycling } as unknown as RecyclingSyncService,
    )

    await expect(
      service.createBuildMaterial(7, 9, {
        factorConfigId: 4,
        quantity: 3,
        unitPrice: 10,
      } as CreateBuildMaterialDto),
    ).rejects.toThrow('建材因子配置不存在')
    expect(create).not.toHaveBeenCalled()
    expect(syncRecycling).not.toHaveBeenCalled()
  })
})
