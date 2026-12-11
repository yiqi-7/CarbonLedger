import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { AuditService } from '../audit/audit.service'
import { RecordAccessService } from './record-access.service'
import { requireScoped } from './record-scope'
import { transportEmission, transportTotalPrice } from '@carbonledger/shared'
import type { TransportRecord } from '@carbonledger/shared'
import type { CreateTransportRecordDto, UpdateTransportRecordDto } from './records.dto'
import { StandardsService } from '../standards/standards.service'
import type {
  ImportedRecordsWriteResult,
  ImportedTransportRecordInput,
  ImportedTransportRecordsInput,
} from './import-inputs'

/** 运输去重键（定义保持不变）：vehicleName + transportedMaterial */
function transportRecordKey(vehicleName: string, transportedMaterial: string): string {
  return `${vehicleName}__${transportedMaterial}`
}

/**
 * 运输记录的数据库与领域操作。
 * RecordsService 保留原有 public API，并通过本服务委托运输流程。
 */
@Injectable()
export class TransportRecordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RecordAccessService,
    private readonly standards: StandardsService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async listTransportRecords(projectId: number, userId: number): Promise<TransportRecord[]> {
    await this.access.assertCanRead(projectId, userId)
    return this.prisma.transportRecord.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    }) as unknown as TransportRecord[]
  }

  /**
   * Authorized internal import entry point. Ownership is checked by ImportExportService;
   * this method keeps every database operation scoped to the authorized project.
   *
   * 重复键不再静默跳过：命中同键已有记录时按导入值覆盖更新并计入 updated，
   * 只有真正新建的行计入 imported。更新只写导入表里存在的业务字段，
   * 不覆盖标准运输方式绑定（standardNo）、因子单位与 isCustomMaterial/dataSource。
   */
  async importTransportRecords(
    projectId: number,
    userId: number,
    input: ImportedTransportRecordsInput,
  ): Promise<ImportedRecordsWriteResult> {
    const existing = await this.prisma.transportRecord.findMany({ where: { projectId } })
    const existingIdByKey = new Map(
      existing.map(record => [
        transportRecordKey(record.vehicleName, record.transportedMaterial),
        record.id,
      ]),
    )
    // 同一文件内出现重复键时，后出现的行覆盖前面的行
    const pendingByKey = new Map<string, ImportedTransportRecordInput>()
    for (const record of input.records) {
      pendingByKey.set(transportRecordKey(record.vehicleName, record.transportedMaterial), record)
    }
    const toInsert: ImportedTransportRecordInput[] = []
    const toUpdate: Array<{ id: number; record: ImportedTransportRecordInput }> = []
    for (const [key, record] of pendingByKey) {
      const existingId = existingIdByKey.get(key)
      if (existingId == null) toInsert.push(record)
      else toUpdate.push({ id: existingId, record })
    }

    // Preserve legacy factor-config auto-fill before creating imported records.
    for (const record of toInsert) {
      const config = await this.prisma.transportFactorConfig.findFirst({
        where: { projectId, vehicleName: record.vehicleName },
      })
      if (!config) {
        await this.prisma.transportFactorConfig.create({
          data: {
            projectId,
            vehicleName: record.vehicleName,
            energyType: record.energyType,
            emissionFactor: record.emissionFactor,
          },
        })
      }
    }

    if (toInsert.length > 0) {
      await this.prisma.transportRecord.createMany({
        data: toInsert.map(record => ({
          projectId,
          vehicleName: record.vehicleName,
          transportedMaterial: record.transportedMaterial,
          transportQuantity: record.transportQuantity,
          transportDistance: record.transportDistance,
          energyType: record.energyType,
          standardNo: null,
          factorUnit: 'kgCO2e/(t·km)',
          emissionFactor: record.emissionFactor,
          transportUnitPrice: record.transportUnitPrice,
          isCustomMaterial: false,
          emissionAmount: transportEmission(record.transportDistance, record.transportQuantity, record.emissionFactor),
          transportTotalPrice: transportTotalPrice(record.transportDistance, record.transportQuantity, record.transportUnitPrice),
        })),
      })
    }

    for (const { id, record } of toUpdate) {
      // vehicleName/transportedMaterial 是键；standardNo/factorUnit/isCustomMaterial/dataSource 属人工维护
      await this.prisma.transportRecord.update({
        where: { id },
        data: {
          transportQuantity: record.transportQuantity,
          transportDistance: record.transportDistance,
          energyType: record.energyType,
          emissionFactor: record.emissionFactor,
          transportUnitPrice: record.transportUnitPrice,
          emissionAmount: transportEmission(record.transportDistance, record.transportQuantity, record.emissionFactor),
          transportTotalPrice: transportTotalPrice(record.transportDistance, record.transportQuantity, record.transportUnitPrice),
        },
      })
      await this.audit?.record(
        userId,
        'RECORD_UPDATED',
        'TRANSPORT_RECORD',
        String(id),
        `导入覆盖更新：${record.vehicleName} / ${record.transportedMaterial}`,
      )
    }

    return {
      imported: toInsert.length,
      updated: toUpdate.length,
      skippedRows: input.skippedRows,
    }
  }

  async createTransportRecord(
    projectId: number,
    userId: number,
    dto: CreateTransportRecordDto,
  ): Promise<TransportRecord> {
    await this.access.assertOwner(projectId, userId)
    if (dto.factorConfigId == null && dto.standardNo == null) {
      throw new NotFoundException('车辆配置或标准运输方式编号必须提供')
    }
    if (dto.factorConfigId != null && dto.standardNo != null) throw new BadRequestException('请选择一种运输因子来源')
    if (dto.factorUnit != null && dto.factorUnit !== 'kgCO2e/(t·km)') throw new BadRequestException('运输因子单位必须为 kgCO2e/(t·km)')
    const config = dto.factorConfigId != null
      ? await this.prisma.transportFactorConfig.findFirst({ where: { id: dto.factorConfigId, projectId } })
      : null
    if (dto.factorConfigId != null && !config) throw new NotFoundException('车辆配置不存在，请先在因子配置中添加运输方式')

    const standard = dto.standardNo != null ? this.standards.getTransportFactor(dto.standardNo) : null
    if (!config && !standard) throw new NotFoundException('有效的运输方式编号必须提供')
    const quantity = Number(dto.transportQuantity)
    const distance = dto.transportDistance == null
      ? this.standards.getDefaultTransportDistance(dto.transportedMaterial)
      : Number(dto.transportDistance)
    const unitPrice = Number(dto.transportUnitPrice)
    const vehicleName = config?.vehicleName ?? standard!.name
    const energyType = config?.energyType ?? standard!.energyType
    // The shared formula divides by 1000 to convert kg emissions to tonnes.
    const emissionFactor = config?.emissionFactor ?? standard!.emissionFactorKgPerTonneKm
    const created = await this.prisma.transportRecord.create({
      data: {
        projectId,
        ...(dto.dataSource !== undefined ? { dataSource: dto.dataSource } : {}),
        vehicleName,
        transportedMaterial: dto.transportedMaterial,
        transportQuantity: quantity,
        transportDistance: distance,
        energyType,
        standardNo: standard?.standardNo ?? config?.standardNo ?? null,
        factorUnit: 'kgCO2e/(t·km)',
        emissionFactor,
        transportUnitPrice: unitPrice,
        isCustomMaterial: true,
        emissionAmount: transportEmission(distance, quantity, emissionFactor),
        transportTotalPrice: transportTotalPrice(distance, quantity, unitPrice),
      },
    })
    return created as unknown as TransportRecord
  }

  async updateTransportRecord(
    projectId: number,
    userId: number,
    recordId: number,
    dto: UpdateTransportRecordDto,
  ): Promise<TransportRecord> {
    await this.access.assertOwner(projectId, userId)
    const existing = await requireScoped(
      () => this.prisma.transportRecord.findFirst({ where: { id: recordId, projectId } }),
      '运输记录不存在',
    )

    let vehicleName = existing.vehicleName
    let energyType = existing.energyType
    let emissionFactor = existing.emissionFactor
    let standardNo = existing.standardNo
    let factorUnit = existing.factorUnit
    if (dto.factorConfigId != null && dto.standardNo != null) throw new BadRequestException('请选择一种运输因子来源')
    if (dto.factorUnit != null && dto.factorUnit !== factorUnit) {
      throw new BadRequestException('不能直接修改运输因子单位，请重新选择因子')
    }
    if (dto.standardNo != null) {
      const standard = this.standards.getTransportFactor(dto.standardNo)
      vehicleName = standard.name
      energyType = standard.energyType
      emissionFactor = standard.emissionFactorKgPerTonneKm
      standardNo = standard.standardNo
      factorUnit = 'kgCO2e/(t·km)'
    } else if (dto.factorConfigId != null && existing.isCustomMaterial) {
      const config = await this.prisma.transportFactorConfig.findFirst({ where: { id: dto.factorConfigId, projectId } })
      if (!config) throw new NotFoundException('车辆配置不存在，请先在因子配置中添加运输方式')
      vehicleName = config.vehicleName
      energyType = config.energyType
      emissionFactor = config.emissionFactor
      standardNo = config.standardNo ?? null
      factorUnit = 'kgCO2e/(t·km)'
    }

    const quantity = dto.transportQuantity == null ? existing.transportQuantity : Number(dto.transportQuantity)
    const distance = dto.transportDistance == null ? existing.transportDistance : Number(dto.transportDistance)
    const unitPrice =
      dto.transportUnitPrice == null ? existing.transportUnitPrice : Number(dto.transportUnitPrice)
    const updated = await this.prisma.transportRecord.update({
      where: { id: recordId },
      data: {
        ...(dto.dataSource !== undefined ? { dataSource: dto.dataSource } : {}),
        vehicleName,
        energyType,
        emissionFactor,
        standardNo,
        factorUnit,
        transportedMaterial: dto.transportedMaterial ?? existing.transportedMaterial,
        transportQuantity: quantity,
        transportDistance: distance,
        transportUnitPrice: unitPrice,
        emissionAmount: transportEmission(distance, quantity, emissionFactor),
        transportTotalPrice: transportTotalPrice(distance, quantity, unitPrice),
      },
    })
    return updated as unknown as TransportRecord
  }

  async removeTransportRecord(
    projectId: number,
    userId: number,
    recordId: number,
  ): Promise<{ deleted: true }> {
    await this.access.assertOwner(projectId, userId)
    await requireScoped(
      () => this.prisma.transportRecord.findFirst({ where: { id: recordId, projectId } }),
      '运输记录不存在',
    )
    await this.prisma.transportRecord.delete({ where: { id: recordId } })
    return { deleted: true }
  }
}
