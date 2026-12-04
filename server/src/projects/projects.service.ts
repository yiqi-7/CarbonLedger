import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common'
import sharp from 'sharp'
import { PrismaService } from '../prisma/prisma.service'
import { AuditService } from '../audit/audit.service'
import { LegacyConfigService } from './legacy-config.service'
import { BuildFactorDto, CreateProjectDto, TransportFactorDto, UpdateProjectDto } from './project.dto'
import type { TransportEnergyType } from '@carbonledger/shared'
import { StandardsService } from '../standards/standards.service'

/**
 * 项目权限模式：
 * - shared（默认）：任何已审批用户都能读写全部项目；删除项目、管理成员仍限创建者或管理员。
 * - owner：回到按项目成员角色判定（OWNER / EDITOR / VIEWER）。
 * 通过环境变量 PROJECT_ACCESS_MODE 切换，便于以后恢复细粒度权限。
 */
function sharedProjectAccess(): boolean {
  return (process.env.PROJECT_ACCESS_MODE ?? 'shared').toLowerCase() !== 'owner'
}

@Injectable()
export class ProjectsService implements OnModuleInit {
  private readonly logger = new Logger(ProjectsService.name)
  private readonly standards = new StandardsService()

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly legacyConfig: LegacyConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.legacyConfig.load()
  }

  /** Existing mutation callers retain this name; EDITOR may write, VIEWER may not. */
  async assertOwner(projectId: number, userId: number): Promise<void> {
    await this.assertAccess(projectId, userId, 'write')
  }

  async assertCanRead(projectId: number, userId: number): Promise<void> {
    await this.assertAccess(projectId, userId, 'read')
  }

  /** Deleting a project and managing membership always require its actual owner. */
  async assertProjectOwner(projectId: number, userId: number): Promise<void> {
    await this.assertAccess(projectId, userId, 'owner')
  }

  private async assertAccess(projectId: number, userId: number, access: 'read' | 'write' | 'owner'): Promise<void> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { ownerId: true },
    })
    if (!project) throw new NotFoundException('项目不存在')
    if (project.ownerId === userId) return
    if (sharedProjectAccess()) {
      const actor = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { status: true, role: true },
      })
      if (actor?.status !== 'APPROVED') throw new ForbiddenException('账号未通过审批')
      // 共享模式下普通读写对全部已审批用户开放；删除项目与成员管理仍限创建者或管理员
      if (access !== 'owner' || actor.role === 'ADMIN') return
      throw new ForbiddenException('只有项目创建者或管理员可以执行该操作')
    }
    if (access !== 'owner') {
      const member = await this.prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId, userId } },
        select: { role: true, user: { select: { status: true } } },
      })
      if (member?.user.status === 'APPROVED' &&
          (member.role === 'EDITOR' || (access === 'read' && member.role === 'VIEWER'))) return
    }
    throw new ForbiddenException('没有权限访问该项目')
  }

  async list(userId: number) {
    const shared = sharedProjectAccess()
    const projects = await this.prisma.project.findMany({
      where: shared ? {} : { OR: [
        { ownerId: userId },
        { members: { some: { userId, role: { in: ['EDITOR', 'VIEWER'] }, user: { status: 'APPROVED' } } } },
      ] },

      orderBy: { updatedAt: 'desc' },
      include: {
        members: { where: { userId }, select: { role: true } },
        _count: { select: { buildMaterials: true, transportRecords: true, constructionRecords: true, recyclingRecords: true } },
      },
    })
    return projects.map(project => ({
      id: project.id,
      // 共享模式下非创建者拥有编辑权限，返回 EDITOR 以便前端隐藏“删除项目”
      accessRole: project.ownerId === userId ? 'OWNER' : (shared ? 'EDITOR' : project.members[0]?.role),
      projectName: project.projectName,
      province: project.province,
      cityDistrict: project.cityDistrict,
      buildingArea: project.buildingArea,
      buildingType: project.buildingType,
      workflowStatus: project.workflowStatus,
      outputValueWanYuan: project.outputValueWanYuan,
      recordCount: Object.values(project._count).reduce((total, count) => total + count, 0),
      updatedAt: project.updatedAt,
      createdAt: project.createdAt,
      recordCounts: project._count,
    }))
  }

  async create(userId: number, dto: CreateProjectDto) {
    if (!(Number(dto.buildingArea) > 0)) {
      throw new BadRequestException('建筑面积必须大于 0')
    }
    const project = await this.prisma.project.create({
      data: {
        ownerId: userId,
        projectName: dto.projectName,
        province: dto.province ?? '',
        cityDistrict: dto.cityDistrict ?? '',
        address: dto.address ?? '',
        buildingArea: Number(dto.buildingArea),
        aboveGroundArea: dto.aboveGroundArea ?? null,
        belowGroundArea: dto.belowGroundArea ?? null,
        accountingPeriod: dto.accountingPeriod ?? '',
        workflowStatus: dto.workflowStatus ?? 'ACCOUNTING',
        outputValueWanYuan: dto.outputValueWanYuan ?? null,
        primaryEnergySystems: dto.primaryEnergySystems ?? '',
        gridEmissionFactor: dto.gridEmissionFactor ?? null,
        gridEmissionFactorYear: dto.gridEmissionFactorYear ?? null,
        compilingOrganization: dto.compilingOrganization ?? '',
        commissioningOrganization: dto.commissioningOrganization ?? '',
        reportNumber: dto.reportNumber ?? '',
        reportBaselineStart: dto.reportBaselineStart ?? '',
        reportBaselineEnd: dto.reportBaselineEnd ?? '',
        reportIssueDate: dto.reportIssueDate ?? '',
        floorCount: dto.floorCount ?? '',
        buildingType: dto.buildingType ?? '',
        structureType: dto.structureType ?? '',
        designLife: dto.designLife ?? '',
        modelImage: dto.modelImage ?? null,
        modelImageName: dto.modelImageName ?? '',
        startDate: dto.startDate ?? '',
        plannedCompletionDate: dto.plannedCompletionDate ?? '',
        projectManager: dto.projectManager ?? '',
        accountingStandard: dto.accountingStandard ?? 'GB/T 51366-2019',
      },
    })
    // 新建项目时按旧版配置文件初始化项目级因子配置
    await this.seedFactors(project.id, userId)
    await this.audit.record(userId, 'PROJECT_CREATED', 'PROJECT', String(project.id), project.projectName)
    return this.detail(project.id, userId)
  }

  async detail(projectId: number, userId: number) {
    await this.assertCanRead(projectId, userId)
    const project = await this.prisma.project.findUnique({ where: { id: projectId } })
    if (!project) throw new NotFoundException('项目不存在')
    return project
  }

  async updateModelImage(projectId: number, userId: number, image: Buffer, filename: string, mimeType: string) {
    await this.assertOwner(projectId, userId)
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
      throw new BadRequestException('模型图片仅支持 PNG、JPG 或 WEBP')
    }
    if (image.length > 10 * 1024 * 1024) throw new BadRequestException('模型图片不能超过 10MB')
    try {
      const metadata = await sharp(image).metadata()
      const actualMime = metadata.format === 'jpeg' ? 'image/jpeg' : metadata.format ? `image/${metadata.format}` : ''
      if (actualMime !== mimeType) throw new Error('mime mismatch')
    } catch {
      throw new BadRequestException('模型图片内容无效，请上传真实的 PNG、JPG 或 WEBP 图片')
    }
    const dataUrl = `data:${mimeType};base64,${image.toString('base64')}`
    return this.prisma.project.update({ where: { id: projectId }, data: { modelImage: dataUrl, modelImageName: filename } })
  }

  async removeModelImage(projectId: number, userId: number) {
    await this.assertOwner(projectId, userId)
    return this.prisma.project.update({ where: { id: projectId }, data: { modelImage: null, modelImageName: '' } })
  }

  async updateWorkflowStatus(projectId: number, userId: number, status: 'ACCOUNTING' | 'IN_REVIEW' | 'ARCHIVED') {
    await this.assertOwner(projectId, userId)
    const project = await this.prisma.project.update({ where: { id: projectId }, data: { workflowStatus: status } })
    await this.audit.record(userId, 'PROJECT_STATUS_CHANGED', 'PROJECT', String(projectId), status)
    return project
  }

  async update(projectId: number, userId: number, dto: UpdateProjectDto) {
    await this.assertOwner(projectId, userId)
    const data: Record<string, unknown> = {}
    const textFields = ['projectName', 'province', 'cityDistrict', 'address', 'floorCount', 'buildingType', 'structureType', 'designLife', 'startDate', 'plannedCompletionDate', 'projectManager', 'accountingStandard', 'accountingPeriod', 'primaryEnergySystems', 'compilingOrganization', 'commissioningOrganization', 'reportNumber', 'reportBaselineStart', 'reportBaselineEnd', 'reportIssueDate'] as const
    for (const field of textFields) {
      if (dto[field] !== undefined) data[field] = dto[field]
    }
    if (dto.buildingArea !== undefined) {
      if (!(Number(dto.buildingArea) > 0)) throw new BadRequestException('建筑面积必须大于 0')
      data.buildingArea = Number(dto.buildingArea)
    }
    for (const field of ['aboveGroundArea', 'belowGroundArea', 'gridEmissionFactor', 'gridEmissionFactorYear'] as const) {
      if (dto[field] !== undefined) data[field] = dto[field] === null ? null : Number(dto[field])
    }
    if (dto.workflowStatus !== undefined) data.workflowStatus = dto.workflowStatus
    if (dto.outputValueWanYuan !== undefined) data.outputValueWanYuan = dto.outputValueWanYuan
    if (dto.modelImage !== undefined) data.modelImage = dto.modelImage
    if (dto.modelImageName !== undefined) data.modelImageName = dto.modelImageName
    const project = await this.prisma.project.update({ where: { id: projectId }, data })
    await this.audit.record(userId, 'PROJECT_UPDATED', 'PROJECT', String(projectId), project.projectName)
    return project
  }

  /** 立即永久删除（不设回收站），级联删除核算数据、版本、因子配置 */
  async remove(projectId: number, userId: number): Promise<{ deleted: true }> {
    await this.assertProjectOwner(projectId, userId)
    await this.prisma.project.delete({ where: { id: projectId } })
    // 删除事件只保留操作者、动作和项目 ID，不留业务名称或核算内容
    await this.audit.record(userId, 'PROJECT_DELETED', 'PROJECT', String(projectId))
    return { deleted: true }
  }

  // ---------- 因子配置 ----------

  async listBuildFactors(projectId: number, userId: number) {
    await this.assertCanRead(projectId, userId)
    return this.prisma.buildFactorConfig.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    })
  }

  async createBuildFactor(projectId: number, userId: number, dto: BuildFactorDto) {
    await this.assertOwner(projectId, userId)
    return this.prisma.buildFactorConfig.create({
      data: {
        projectId,
        category: dto.category,
        name: dto.name,
        emissionFactor: Number(dto.emissionFactor),
        materialUnit: dto.materialUnit,
        recyclingFactor: Number(dto.recyclingFactor ?? 0),
        recyclingCoefficient: Number(dto.recyclingCoefficient ?? 0),
      },
    })
  }

  async updateBuildFactor(projectId: number, userId: number, factorId: number, dto: BuildFactorDto) {
    await this.assertOwner(projectId, userId)
    const existing = await this.prisma.buildFactorConfig.findFirst({
      where: { id: factorId, projectId },
    })
    if (!existing) throw new NotFoundException('建材因子配置不存在')
    return this.prisma.buildFactorConfig.update({
      where: { id: factorId },
      data: {
        category: dto.category,
        name: dto.name,
        emissionFactor: Number(dto.emissionFactor),
        materialUnit: dto.materialUnit,
        recyclingFactor: Number(dto.recyclingFactor ?? 0),
        recyclingCoefficient: Number(dto.recyclingCoefficient ?? 0),
      },
    })
  }

  async removeBuildFactor(projectId: number, userId: number, factorId: number) {
    await this.assertOwner(projectId, userId)
    const existing = await this.prisma.buildFactorConfig.findFirst({
      where: { id: factorId, projectId },
    })
    if (!existing) throw new NotFoundException('建材因子配置不存在')
    await this.prisma.buildFactorConfig.delete({ where: { id: factorId } })
    return { deleted: true }
  }

  async listTransportFactors(projectId: number, userId: number) {
    await this.assertCanRead(projectId, userId)
    return this.prisma.transportFactorConfig.findMany({
      where: { projectId },
      orderBy: { id: 'asc' },
    })
  }

  async createTransportFactor(projectId: number, userId: number, dto: TransportFactorDto) {
    await this.assertOwner(projectId, userId)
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
    await this.assertOwner(projectId, userId)
    const existing = await this.prisma.transportFactorConfig.findFirst({
      where: { id: factorId, projectId },
    })
    if (!existing) throw new NotFoundException('运输因子配置不存在')
    return this.prisma.transportFactorConfig.update({
      where: { id: factorId },
      data: this.resolveTransportFactor(dto),
    })
  }

  async removeTransportFactor(projectId: number, userId: number, factorId: number) {
    await this.assertOwner(projectId, userId)
    const existing = await this.prisma.transportFactorConfig.findFirst({
      where: { id: factorId, projectId },
    })
    if (!existing) throw new NotFoundException('运输因子配置不存在')
    await this.prisma.transportFactorConfig.delete({ where: { id: factorId } })
    return { deleted: true }
  }

  /** 用旧版配置文件初始化项目级因子（新建项目自动调用；也可手动重新装载） */
  async seedFactors(projectId: number, userId: number, overwrite = false) {
    await this.assertOwner(projectId, userId)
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

  private resolveTransportFactor(dto: TransportFactorDto) {
    if (dto.standardNo != null) {
      const standard = this.standards.getTransportFactor(dto.standardNo)
      return { vehicleName: standard.name, energyType: standard.energyType,
        standardNo: standard.standardNo, source: standard.source,
        emissionFactor: standard.emissionFactorKgPerTonneKm }
    }
    if (!dto.vehicleName?.trim() || !dto.energyType || dto.emissionFactor == null || !Number.isFinite(Number(dto.emissionFactor)) || Number(dto.emissionFactor) <= 0) {
      throw new BadRequestException('自定义运输因子需要车辆名称、能源类型及正数因子')
    }
    return { vehicleName: dto.vehicleName.trim(), energyType: this.assertEnergyType(dto.energyType),
      standardNo: null, source: 'CUSTOM', emissionFactor: Number(dto.emissionFactor) }
  }

  private assertEnergyType(value: string): TransportEnergyType {
    if (!['柴油', '汽油', '电力', '内燃', '其他'].includes(value)) {
      throw new BadRequestException('运输能源类型无效')
    }
    return value as TransportEnergyType
  }
}