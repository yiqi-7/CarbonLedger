import { Injectable, Optional } from '@nestjs/common'
import { recyclingReduction, recyclingResidualValue } from '@carbonledger/shared'
import type { RecyclingRecord } from '@carbonledger/shared'
import { PrismaService } from '../prisma/prisma.service'
import { AuditService } from '../audit/audit.service'
import { RecordAccessService } from './record-access.service'
import { requireScoped } from './record-scope'
import type { CreateRecyclingRecordDto, UpdateRecyclingRecordDto } from './records.dto'
import type { ImportedRecyclingRecordInput, ImportedRecordsWriteResult } from './import-inputs'

/** 回收去重键（定义保持不变）：materialName + materialType */
function recyclingRecordKey(materialName: string, materialType: string): string {
  return `${materialName}__${materialType}`
}

/**
 * 回收记录的数据库与领域操作。
 *
 * 回收记录 CRUD 与建材联动同步保持独立：本服务只处理显式 CRUD，
 * 自动记录的增量同步由 RecyclingSyncService 负责。
 */
@Injectable()
export class RecyclingRecordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RecordAccessService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async listRecyclingRecords(projectId: number, userId: number): Promise<RecyclingRecord[]> {
    await this.access.assertCanRead(projectId, userId)
    return this.prisma.recyclingRecord.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    }) as unknown as RecyclingRecord[]
  }

  async createRecyclingRecord(
    projectId: number,
    userId: number,
    dto: CreateRecyclingRecordDto,
  ): Promise<RecyclingRecord> {
    await this.access.assertOwner(projectId, userId)
    const quantity = Number(dto.recyclingQuantity)
    const factor = Number(dto.recyclingFactor)
    const coefficient = Number(dto.recyclingCoefficient ?? 0)
    const unitPrice = Number(dto.recyclingUnitPrice ?? 0)
    const created = await this.prisma.recyclingRecord.create({
      data: {
        projectId,
        ...(dto.dataSource !== undefined ? { dataSource: dto.dataSource } : {}),
        materialName: dto.materialName,
        materialType: dto.materialType,
        recyclingQuantity: quantity,
        unit: dto.unit ?? '',
        recyclingFactor: factor,
        recyclingCoefficient: coefficient,
        recyclingUnitPrice: unitPrice,
        sourceBuildMaterialId: null,
        isCustomMaterial: true,
        reductionAmount: recyclingReduction(quantity, factor, coefficient),
        residualValue: recyclingResidualValue(quantity, unitPrice),
      },
    })
    return created as unknown as RecyclingRecord
  }

  /**
   * 清单导入：一次性写入回收记录，金额与减碳量按服务端公式计算。
   *
   * 重复键不再静默跳过：命中同键（materialName + materialType）已有记录时按导入值
   * 覆盖更新并计入 updated，只有真正新建的行计入 imported。更新只写导入表里存在的
   * 业务字段，不覆盖 sourceBuildMaterialId（建材联动绑定）/isCustomMaterial/dataSource。
   */
  async importRecyclingRecords(
    projectId: number,
    userId: number,
    records: ImportedRecyclingRecordInput[],
  ): Promise<ImportedRecordsWriteResult> {
    await this.access.assertOwner(projectId, userId)
    const existing = await this.prisma.recyclingRecord.findMany({
      where: { projectId },
      select: { id: true, materialName: true, materialType: true },
    })
    const existingIdByKey = new Map(
      existing.map(row => [recyclingRecordKey(row.materialName, row.materialType), row.id]),
    )
    // 同一文件内出现重复键时，后出现的行覆盖前面的行
    const pendingByKey = new Map<string, ImportedRecyclingRecordInput>()
    for (const record of records) {
      pendingByKey.set(recyclingRecordKey(record.materialName, record.materialType), record)
    }
    const toInsert: ImportedRecyclingRecordInput[] = []
    const toUpdate: Array<{ id: number; record: ImportedRecyclingRecordInput }> = []
    for (const [key, record] of pendingByKey) {
      const existingId = existingIdByKey.get(key)
      if (existingId == null) toInsert.push(record)
      else toUpdate.push({ id: existingId, record })
    }

    let imported = 0
    for (const record of toInsert) {
      await this.prisma.recyclingRecord.create({
        data: {
          projectId,
          materialName: record.materialName,
          materialType: record.materialType,
          recyclingQuantity: record.recyclingQuantity,
          unit: record.unit,
          recyclingFactor: record.recyclingFactor,
          recyclingCoefficient: record.recyclingCoefficient,
          recyclingUnitPrice: record.recyclingUnitPrice,
          sourceBuildMaterialId: null,
          isCustomMaterial: true,
          dataSource: '清单导入',
          reductionAmount: recyclingReduction(record.recyclingQuantity, record.recyclingFactor, record.recyclingCoefficient),
          residualValue: recyclingResidualValue(record.recyclingQuantity, record.recyclingUnitPrice),
        },
      })
      imported += 1
    }

    for (const { id, record } of toUpdate) {
      await this.prisma.recyclingRecord.update({
        where: { id },
        data: {
          recyclingQuantity: record.recyclingQuantity,
          unit: record.unit,
          recyclingFactor: record.recyclingFactor,
          recyclingCoefficient: record.recyclingCoefficient,
          recyclingUnitPrice: record.recyclingUnitPrice,
          reductionAmount: recyclingReduction(record.recyclingQuantity, record.recyclingFactor, record.recyclingCoefficient),
          residualValue: recyclingResidualValue(record.recyclingQuantity, record.recyclingUnitPrice),
        },
      })
      await this.audit?.record(
        userId,
        'RECORD_UPDATED',
        'RECYCLING_RECORD',
        String(id),
        `导入覆盖更新：${record.materialName}（${record.materialType}）`,
      )
    }

    return { imported, updated: toUpdate.length, skippedRows: 0 }
  }

  async updateRecyclingRecord(
    projectId: number,
    userId: number,
    recordId: number,
    dto: UpdateRecyclingRecordDto,
  ): Promise<RecyclingRecord> {
    await this.access.assertOwner(projectId, userId)
    const existing = await requireScoped(
      () => this.prisma.recyclingRecord.findFirst({ where: { id: recordId, projectId } }),
      '回收记录不存在',
    )

    // 自动联动记录：仅回收量与单价可改，回收量上限为来源建材用量（旧版截断行为）
    const isAuto = !existing.isCustomMaterial && existing.sourceBuildMaterialId != null
    let quantity =
      dto.recyclingQuantity == null ? existing.recyclingQuantity : Number(dto.recyclingQuantity)
    if (isAuto && existing.sourceBuildMaterialId != null) {
      const source = await this.prisma.buildMaterial.findUnique({
        where: { id: existing.sourceBuildMaterialId },
      })
      if (source && quantity > source.quantity) quantity = source.quantity
    }
    const factor =
      !isAuto && dto.recyclingFactor != null ? Number(dto.recyclingFactor) : existing.recyclingFactor
    const coefficient =
      !isAuto && dto.recyclingCoefficient != null
        ? Number(dto.recyclingCoefficient)
        : existing.recyclingCoefficient
    const unitPrice =
      dto.recyclingUnitPrice == null ? existing.recyclingUnitPrice : Number(dto.recyclingUnitPrice)
    const materialName = !isAuto ? (dto.materialName ?? existing.materialName) : existing.materialName
    const materialType = !isAuto
      ? (dto.materialType ?? existing.materialType)
      : existing.materialType

    const updated = await this.prisma.recyclingRecord.update({
      where: { id: recordId },
      data: {
        ...(dto.dataSource !== undefined ? { dataSource: dto.dataSource } : {}),
        materialName,
        materialType,
        recyclingQuantity: quantity,
        recyclingFactor: factor,
        recyclingCoefficient: coefficient,
        recyclingUnitPrice: unitPrice,
        reductionAmount: recyclingReduction(quantity, factor, coefficient),
        residualValue: recyclingResidualValue(quantity, unitPrice),
      },
    })
    return updated as unknown as RecyclingRecord
  }

  async removeRecyclingRecord(
    projectId: number,
    userId: number,
    recordId: number,
  ): Promise<{ deleted: true }> {
    await this.access.assertOwner(projectId, userId)
    await requireScoped(
      () => this.prisma.recyclingRecord.findFirst({ where: { id: recordId, projectId } }),
      '回收记录不存在',
    )
    await this.prisma.recyclingRecord.delete({ where: { id: recordId } })
    return { deleted: true }
  }
}
