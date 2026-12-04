import { Injectable } from '@nestjs/common'
import { RecordAccessService } from '../records/record-access.service'
import { RecordsService } from '../records/records.service'
import type {
  ImportedBuildMaterialsInput,
  ImportedConstructionRecordsInput,
  ImportedTransportRecordsInput,
} from '../records/records.service'
import type { ImportedRecyclingRecordsInput } from '../records/import-inputs'
import { AnalysisService } from '../analysis/analysis.service'
import {
  loadWorkbook,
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
export interface ImportResult {
  /** 新建记录条数 */
  imported: number
  /** 命中同键已有记录、按导入值覆盖更新的条数（原“重复即跳过”） */
  updated: number
  /** 真正无法导入的行（必填缺失 / 解析失败）；不再表示“重复” */
  skippedRows: number
  sheetName: string
}

@Injectable()
export class ImportExportService {
  constructor(
    private readonly access: RecordAccessService,
    private readonly records: RecordsService,
    private readonly analysis: AnalysisService,
  ) {}

  // ==================== 导入 ====================

  /** 建材清单导入（导入后自动同步回收记录；同键重复行改为覆盖更新） */
  async importBuildMaterials(
    projectId: number,
    userId: number,
    file: Buffer,
  ): Promise<ImportResult> {
    // Authorization deliberately remains before workbook loading/parsing and all record reads.
    await this.access.assertOwner(projectId, userId)
    const workbook = await loadWorkbook(file)
    const { materials, sheetName } = parseBuildMaterialWorkbook(workbook)
    const input: ImportedBuildMaterialsInput = { materials }
    const result = await this.records.importBuildMaterials(projectId, userId, input)
    return { ...result, sheetName }
  }

  /** 运输清单导入（同键「车辆+货物」重复行改为覆盖更新） */
  async importTransportRecords(
    projectId: number,
    userId: number,
    file: Buffer,
  ): Promise<ImportResult> {
    // Authorization deliberately remains before workbook loading/parsing and all record reads.
    await this.access.assertOwner(projectId, userId)
    const workbook = await loadWorkbook(file)
    const input: ImportedTransportRecordsInput = parseTransportWorkbook(workbook)
    const result = await this.records.importTransportRecords(projectId, userId, input)
    return { ...result, sheetName: '运输碳排放量' }
  }

  /** 施工清单导入（同键「机械名称」重复行改为覆盖更新） */
  async importConstructionRecords(
    projectId: number,
    userId: number,
    file: Buffer,
  ): Promise<ImportResult> {
    // Authorization deliberately remains before workbook loading/parsing and all record reads.
    await this.access.assertOwner(projectId, userId)
    const workbook = await loadWorkbook(file)
    const input: ImportedConstructionRecordsInput = parseConstructionWorkbook(workbook)
    const result = await this.records.importConstructionRecords(projectId, userId, input)
    return { ...result, sheetName: '施工碳排放量' }
  }

  /** 回收清单导入（显式回收记录；同键「材料+类别」重复行改为覆盖更新） */
  async importRecyclingRecords(
    projectId: number,
    userId: number,
    file: Buffer,
  ): Promise<ImportResult> {
    await this.access.assertOwner(projectId, userId)
    const workbook = await loadWorkbook(file)
    const parsed = parseRecyclingWorkbook(workbook)
    const input: ImportedRecyclingRecordsInput = { records: parsed.records, skippedRows: parsed.skippedRows }
    const result = await this.records.importRecyclingRecords(projectId, userId, input)
    return { ...result, skippedRows: result.skippedRows + parsed.skippedRows, sheetName: '回收记录清单' }
  }

  // ==================== 导出 ====================

  async exportBuildMaterials(projectId: number, userId: number): Promise<Buffer> {
    const bundle = await this.analysis.buildBundle(projectId, userId)
    return buildBuildMaterialWorkbook(bundle.buildMaterials)
  }

  async exportTransportRecords(projectId: number, userId: number): Promise<Buffer> {
    const bundle = await this.analysis.buildBundle(projectId, userId)
    return buildTransportWorkbook(bundle.transportRecords)
  }

  async exportConstructionRecords(projectId: number, userId: number): Promise<Buffer> {
    const bundle = await this.analysis.buildBundle(projectId, userId)
    return buildConstructionWorkbook(bundle.constructionRecords)
  }

  async exportRecyclingRecords(projectId: number, userId: number): Promise<Buffer> {
    const bundle = await this.analysis.buildBundle(projectId, userId)
    return buildRecyclingWorkbook(bundle.recyclingRecords)
  }
}
