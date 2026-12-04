import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ProjectsService } from './projects.service'
import { LegacyConfigService } from './legacy-config.service'
import { BuildFactorDto, TransportFactorDto } from './project.dto'
import { StandardsService } from '../standards/standards.service'
import type { TransportEnergyType } from '@carbonledger/shared'

/**
 * 项目因子配置：建材因子与运输因子的读写，以及从旧版内置配置初始化。
 * 权限判定仍然委托给 ProjectsService，避免两处各写一套规则。
 */
@Injectable()
export class ProjectFactorsService {
  private readonly logger = new Logger(ProjectFactorsService.name)
  private readonly standards = new StandardsService()

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly legacyConfig: LegacyConfigService,
  ) {}

  // ---------- 建材因子 ----------

  async listBuildFactors(projectId: number, userId: number) {
    await this.projects.assertCanRead(projectId, userId)
    return this.prisma.buildFactorConfig.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    })
  }

  async createBuildFactor(projectId: number, userId: number, dto: BuildFactorDto) {
    await this.projects.assertOwner(projectId, userId)
    return this.prisma.buildFactorConfig.create({ data: this.buildFactorData(projectId, dto) })
  }

  async updateBuildFactor(projectId: number, userId: number, factorId: number, dto: BuildFactorDto) {
    await this.projects.assertOwner(projectId, userId)
    await this.requireBuildFactor(projectId, factorId)
    return this.prisma.buildFactorConfig.update({
      where: { id: factorId },
      data: this.buildFactorData(projectId, dto),
    })
  }

  async removeBuildFactor(projectId: number, userId: number, factorId: number) {
    await this.projects.assertOwner(projectId, userId)
    await this.requireBuildFactor(projectId, factorId)
    await this.prisma.buildFactorConfig.delete({ where: { id: factorId } })
    return { deleted: true }
  }

  // ---------- 运输因子 ----------

  async listTransportFactors(projectId: number, userId: number) {
    await this.projects.assertCanRead(projectId, userId)
    return this.prisma.transportFactorConfig.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    })
  }

  async createTransportFactor(projectId: number, userId: number, dto: TransportFactorDto) {
    await this.projects.assertOwner(projectId, userId)
    return this.prisma.transportFactorConfig.create({
      data: { projectId, ...this.resolveTransportFactor(dto) },
    })
  }

  async updateTransportFactor(
    projectId: number,
    userId: number,
    factorId: number,
    dto: TransportFactorDto,
  ) {
    await this.projects.assertOwner(projectId, userId)
    await this.requireTransportFactor(projectId, factorId)
    return this.prisma.transportFactorConfig.update({
      where: { id: factorId },
      data: this.resolveTransportFactor(dto),
    })
  }

  async removeTransportFactor(projectId: number, userId: number, factorId: number) {
    await this.projects.assertOwner(projectId, userId)
    await this.requireTransportFactor(projectId, factorId)
    await this.prisma.transportFactorConfig.delete({ where: { id: factorId } })
    return { deleted: true }
  }

  // ---------- 初始化 ----------

  /** 用旧版内置因子配置初始化项目因子；新建项目自动调用，也可手动重装。 */
  async seedFactors(projectId: number, userId: number, overwrite = false) {
    await this.projects.assertOwner(projectId, userId)
    const existingBuild = await this.prisma.buildFactorConfig.count({ where: { projectId } })
    const existingTransport = await this.prisma.transportFactorConfig.count({ where: { projectId } })
    if (!overwrite && (existingBuild > 0 || existingTransport > 0)) {
      return { seeded: false, buildFactors: existingBuild, transportFactors: existingTransport }
    }
    if (overwrite) {
      await this.prisma.buildFactorConfig.deleteMany({ where: { projectId } })
      await this.prisma.transportFactorConfig.deleteMany({ where: { projectId } })
    }
    const buildFactors = this.legacyConfig.getBuildFactors()
    const transportFactors = this.legacyConfig.getTransportFactors()
    if (buildFactors.length > 0) {
      await this.prisma.buildFactorConfig.createMany({
        data: buildFactors.map(factor => ({ projectId, ...factor })),
      })
    }
    if (transportFactors.length > 0) {
      await this.prisma.transportFactorConfig.createMany({
        data: transportFactors.map(factor => ({ projectId, ...factor })),
      })
    }
    this.logger.log(
      `项目 ${projectId} 已装载旧版因子：建材 ${buildFactors.length} 条、运输 ${transportFactors.length} 条`,
    )
    return {
      seeded: true,
      buildFactors: buildFactors.length,
      transportFactors: transportFactors.length,
    }
  }

  // ---------- 内部 ----------

  private buildFactorData(projectId: number, dto: BuildFactorDto) {
    return {
      projectId,
      category: dto.category,
      name: dto.name,
      emissionFactor: Number(dto.emissionFactor),
      materialUnit: dto.materialUnit,
      recyclingFactor: Number(dto.recyclingFactor ?? 0),
      recyclingCoefficient: Number(dto.recyclingCoefficient ?? 0),
    }
  }

  private async requireBuildFactor(projectId: number, factorId: number) {
    const existing = await this.prisma.buildFactorConfig.findFirst({ where: { id: factorId, projectId } })
    if (!existing) throw new NotFoundException('建材因子配置不存在')
    return existing
  }

  private async requireTransportFactor(projectId: number, factorId: number) {
    const existing = await this.prisma.transportFactorConfig.findFirst({ where: { id: factorId, projectId } })
    if (!existing) throw new NotFoundException('运输因子配置不存在')
    return existing
  }

  private resolveTransportFactor(dto: TransportFactorDto) {
    if (dto.standardNo != null) {
      const standard = this.standards.getTransportFactor(dto.standardNo)
      return {
        vehicleName: standard.name,
        energyType: standard.energyType,
        standardNo: standard.standardNo,
        source: standard.source,
        emissionFactor: standard.emissionFactorKgPerTonneKm,
      }
    }
    if (
      !dto.vehicleName?.trim() ||
      !dto.energyType ||
      dto.emissionFactor == null ||
      !Number.isFinite(Number(dto.emissionFactor)) ||
      Number(dto.emissionFactor) <= 0
    ) {
      throw new BadRequestException('自定义运输因子需要车辆名称、能源类型和正数排放因子')
    }
    return {
      vehicleName: dto.vehicleName.trim(),
      energyType: this.assertEnergyType(dto.energyType),
      standardNo: null,
      source: 'CUSTOM',
      emissionFactor: Number(dto.emissionFactor),
    }
  }

  private assertEnergyType(value: string): TransportEnergyType {
    if (!['柴油', '汽油', '电力', '内燃', '其他'].includes(value)) {
      throw new BadRequestException('运输能源类型无效')
    }
    return value as TransportEnergyType
  }
}
