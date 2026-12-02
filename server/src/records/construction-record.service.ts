import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import {
  CONSTRUCTION_ENERGY_TYPES,
  constructionEmission,
  constructionTotalEnergy,
  constructionTotalPrice,
} from '@carbonledger/shared'
import type { ConstructionEnergyType, ConstructionRecord } from '@carbonledger/shared'
import type { CreateConstructionRecordDto, UpdateConstructionRecordDto } from './records.dto'
import { RecordAccessService } from './record-access.service'
import { StandardsService } from '../standards/standards.service'
import type {
  ImportedConstructionRecordsInput,
  ImportedRecordsWriteResult,
} from './import-inputs'

/**
 * 施工记录的数据库与领域操作。
 * RecordsService 保留原有 public API，并通过本服务委托施工流程。
 */
@Injectable()
export class ConstructionRecordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RecordAccessService,
    private readonly standards: StandardsService,
  ) {}

  async listConstructionRecords(projectId: number, userId: number): Promise<ConstructionRecord[]> {
    await this.access.assertCanRead(projectId, userId)
    return this.prisma.constructionRecord.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    }) as unknown as ConstructionRecord[]
  }

  /**
   * Authorized internal import entry point. ImportExportService performs ownership
   * authorization once; all writes remain project scoped here.
   */
  async importConstructionRecords(
    projectId: number,
    input: ImportedConstructionRecordsInput,
  ): Promise<ImportedRecordsWriteResult> {
    const existing = await this.prisma.constructionRecord.findMany({ where: { projectId } })
    const existingKeys = new Set(existing.map(record => record.machineryName))
    const toInsert = input.records.filter(record => !existingKeys.has(record.machineryName))

    if (toInsert.length > 0) {
      await this.prisma.constructionRecord.createMany({
        data: toInsert.map(record => {
          const energy = CONSTRUCTION_ENERGY_TYPES[record.energyType as ConstructionEnergyType]
          const totalEnergy = constructionTotalEnergy(record.shiftCount, record.energyPerShift)
          return {
            projectId,
            machineryName: record.machineryName,
            shiftCount: record.shiftCount,
            energyType: record.energyType,
            energyPerShift: record.energyPerShift,
            emissionFactor: record.emissionFactor,
            shiftUnitPrice: record.shiftUnitPrice,
            isCustomMaterial: false,
            standardMachineryNo: null,
            standardSpecification: '',
            energyUnit: energy.unit,
            totalEnergy,
            emissionAmount: constructionEmission(totalEnergy, record.emissionFactor),
            totalPrice: constructionTotalPrice(record.shiftCount, record.shiftUnitPrice),
          }
        }),
      })
    }
    return {
      imported: toInsert.length,
      skippedRows: input.skippedRows + (input.records.length - toInsert.length),
    }
  }

  async createConstructionRecord(
    projectId: number,
    userId: number,
    dto: CreateConstructionRecordDto,
  ): Promise<ConstructionRecord> {
    await this.access.assertOwner(projectId, userId)
    const selected = dto.standardMachineryNo != null
      ? this.standards.getDefaultMachineryEnergy(dto.standardMachineryNo, dto.energyType)
      : null
    const standard = selected?.machinery ?? null
    if (!selected && !dto.machineryName?.trim()) throw new BadRequestException('机械名称不能为空')
    const energyType = selected?.energyType ?? dto.energyType
    if (!energyType || !CONSTRUCTION_ENERGY_TYPES[energyType]) throw new BadRequestException('请选择有效的施工能源类型')
    const energyPerShift = selected?.energyPerShift ?? Number(dto.energyPerShift)
    if (energyPerShift == null || !Number.isFinite(energyPerShift) || energyPerShift <= 0) {
      throw new BadRequestException('单位台班能源用量无效，请仅选择标准表中有数值的能源类型')
    }
    const energy = CONSTRUCTION_ENERGY_TYPES[energyType as ConstructionEnergyType]
    const emissionFactor = dto.emissionFactor == null ? energy.emissionFactor : Number(dto.emissionFactor)
    const shiftCount = Number(dto.shiftCount)
    const shiftUnitPrice = Number(dto.shiftUnitPrice)
    const totalEnergy = constructionTotalEnergy(shiftCount, energyPerShift)

    const created = await this.prisma.constructionRecord.create({
      data: {
        projectId,
        ...(dto.dataSource !== undefined ? { dataSource: dto.dataSource } : {}),
        ...(dto.reviewStatus !== undefined ? { reviewStatus: dto.reviewStatus } : {}),
        machineryName: standard ? `${standard.name} ${standard.spec}`.trim() : dto.machineryName!.trim(),
        standardMachineryNo: standard?.standardNo ?? null,
        standardSpecification: standard ? `${standard.specType} ${standard.spec}`.trim() : '',
        shiftCount,
        energyType,
        energyPerShift,
        emissionFactor,
        shiftUnitPrice,
        isCustomMaterial: !standard,
        energyUnit: energy.unit,
        totalEnergy,
        emissionAmount: constructionEmission(totalEnergy, emissionFactor),
        totalPrice: constructionTotalPrice(shiftCount, shiftUnitPrice),
      },
    })
    return created as unknown as ConstructionRecord
  }

  async updateConstructionRecord(
    projectId: number,
    userId: number,
    recordId: number,
    dto: UpdateConstructionRecordDto,
  ): Promise<ConstructionRecord> {
    await this.access.assertOwner(projectId, userId)
    const existing = await this.prisma.constructionRecord.findFirst({
      where: { id: recordId, projectId },
    })
    if (!existing) throw new NotFoundException('施工记录不存在')

    // 旧版：导入行仅台班数与单价可编辑；自定义行可编辑机械名/台班数/能源/能耗/单价
    const selectedNo = dto.standardMachineryNo ?? (dto.energyType != null ? existing.standardMachineryNo : null)
    const selected = selectedNo != null ? this.standards.getDefaultMachineryEnergy(selectedNo, dto.energyType) : null
    const standard = selected?.machinery ?? null
    const editableCustom = existing.isCustomMaterial && existing.standardMachineryNo == null
    const energyType = (selected?.energyType ?? (editableCustom ? dto.energyType ?? existing.energyType : existing.energyType)) as ConstructionEnergyType
    const energy = CONSTRUCTION_ENERGY_TYPES[energyType]
    if (!energy) throw new BadRequestException('请选择有效的施工能源类型')
    const machineryName = standard
      ? `${standard.name} ${standard.spec}`.trim()
      : editableCustom
        ? (dto.machineryName ?? existing.machineryName)
        : existing.machineryName
    const energyPerShift = selected?.energyPerShift ?? (editableCustom
      ? (dto.energyPerShift ?? existing.energyPerShift)
      : existing.energyPerShift)
    const shiftCount = dto.shiftCount == null ? existing.shiftCount : Number(dto.shiftCount)
    const shiftUnitPrice =
      dto.shiftUnitPrice == null ? existing.shiftUnitPrice : Number(dto.shiftUnitPrice)
    const emissionFactor =
      standard
        ? energy.emissionFactor
        : editableCustom && dto.energyType && dto.energyType !== existing.energyType
          ? energy.emissionFactor
          : existing.emissionFactor
    if (!machineryName.trim()) throw new BadRequestException('机械名称不能为空')
    const totalEnergy = constructionTotalEnergy(shiftCount, energyPerShift)

    const updated = await this.prisma.constructionRecord.update({
      where: { id: recordId },
      data: {
        ...(dto.dataSource !== undefined ? { dataSource: dto.dataSource } : {}),
        ...(dto.reviewStatus !== undefined ? { reviewStatus: dto.reviewStatus } : {}),
        machineryName,
        standardMachineryNo: standard?.standardNo ?? existing.standardMachineryNo,
        standardSpecification: standard ? `${standard.specType} ${standard.spec}`.trim() : existing.standardSpecification,
        shiftCount,
        energyType,
        energyPerShift,
        emissionFactor,
        shiftUnitPrice,
        energyUnit: energy.unit,
        totalEnergy,
        emissionAmount: constructionEmission(totalEnergy, emissionFactor),
        totalPrice: constructionTotalPrice(shiftCount, shiftUnitPrice),
      },
    })
    return updated as unknown as ConstructionRecord
  }

  async removeConstructionRecord(
    projectId: number,
    userId: number,
    recordId: number,
  ): Promise<{ deleted: true }> {
    await this.access.assertOwner(projectId, userId)
    const existing = await this.prisma.constructionRecord.findFirst({
      where: { id: recordId, projectId },
    })
    if (!existing) throw new NotFoundException('施工记录不存在')
    await this.prisma.constructionRecord.delete({ where: { id: recordId } })
    return { deleted: true }
  }
}
