import { describe, expect, it, vi } from 'vitest'
import ExcelJS from 'exceljs'
import type { RecordAccessService } from '../records/record-access.service'
import type { RecordsService } from '../records/records.service'
import type { AnalysisService } from '../analysis/analysis.service'
import { ImportExportService } from './import-export.service'

function createService(
  access: RecordAccessService,
  records: Partial<RecordsService> = {},
): ImportExportService {
  return new ImportExportService(
    access,
    records as RecordsService,
    {} as AnalysisService,
  )
}

describe('ImportExportService 导入权限边界', () => {
  it('authorizes before workbook parsing and delegation', async () => {
    const calls: string[] = []
    const assertOwner = vi.fn(async () => { calls.push('owner') })
    const importBuildMaterials = vi.fn(async (
      _projectId: number,
      _userId: number,
      input: { materials: unknown[] },
    ) => {
      calls.push('write')
      expect(input.materials).toHaveLength(0)
      return { imported: 0, updated: 0, skippedRows: 0 }
    })
    const service = createService({ assertOwner } as unknown as RecordAccessService, { importBuildMaterials })
    await expect(service.importBuildMaterials(42, 7, Buffer.from('invalid'))).rejects.toThrow('Excel文件无法解析')
    expect(calls).toEqual(['owner'])
    expect(importBuildMaterials).not.toHaveBeenCalled()
  })

  it('成功导入时把 updated 计数并入返回结构，且保留 imported/skippedRows/sheetName', async () => {
    const assertOwner = vi.fn(async () => undefined)
    const importBuildMaterials = vi.fn(async () => ({
      imported: 0,
      updated: 1,
      skippedRows: 0,
    }))
    const service = createService({ assertOwner } as unknown as RecordAccessService, { importBuildMaterials })
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('材料清单')
    sheet.addRow(['材料名称', '类型', '用量', '单位', '碳排放因子', '单价'])
    sheet.addRow(['混凝土', '混凝土', 3, 'm³', 2.5, 10])
    const bytes = Buffer.from((await workbook.xlsx.writeBuffer()) as ArrayBuffer)

    await expect(service.importBuildMaterials(42, 7, bytes)).resolves.toEqual({
      imported: 0,
      updated: 1,
      skippedRows: 0,
      sheetName: '材料清单',
    })
    expect(importBuildMaterials).toHaveBeenCalledWith(42, 7, {
      materials: [expect.objectContaining({ materialName: '混凝土', quantity: 3, emissionFactor: 2.5, unitPrice: 10 })],
    })
  })

  it.each([
    ['建材', 'importBuildMaterials', 'importBuildMaterials'],
    ['运输', 'importTransportRecords', 'importTransportRecords'],
    ['施工', 'importConstructionRecords', 'importConstructionRecords'],
  ] as const)('在%s导入被拒绝时只调用 access.assertOwner，不调用 RecordsService', async (_label, method, recordMethod) => {
    const error = new Error('ownership rejected')
    const assertOwner = vi.fn().mockRejectedValue(error)
    const access = { assertOwner } as unknown as RecordAccessService
    const records = { [recordMethod]: vi.fn() }
    const service = createService(access, records)

    await expect(service[method](42, 7, Buffer.alloc(0))).rejects.toBe(error)

    expect(assertOwner).toHaveBeenCalledTimes(1)
    expect(assertOwner).toHaveBeenCalledWith(42, 7)
    expect(records[recordMethod]).not.toHaveBeenCalled()
  })
})
