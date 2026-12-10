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
import { CreateProjectDto, UpdateProjectDto } from './project.dto'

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
        buildingHeight: dto.buildingHeight ?? '',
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
    const dataUrl = await this.compressModelImage(image)
    return this.prisma.project.update({ where: { id: projectId }, data: { modelImage: dataUrl, modelImageName: filename } })
  }

  /**
   * 封面图统一压缩后再入库：原图直接 base64 存库会让 Project 行与报告快照膨胀到数 MB。
   * 限制最长边 1600px、转 WebP（质量 82），实测 2.3MB 的工程图可压到约 200KB。
   */
  private async compressModelImage(image: Buffer): Promise<string> {
    try {
      const compressed = await sharp(image)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer()
      return `data:image/webp;base64,${compressed.toString('base64')}`
    } catch {
      /* 压缩失败时退回原图，保证功能可用（仍受 10MB 上传上限约束）。 */
      return `data:image/png;base64,${image.toString('base64')}`
    }
  }

  async removeModelImage(projectId: number, userId: number) {
    await this.assertOwner(projectId, userId)
    return this.prisma.project.update({ where: { id: projectId }, data: { modelImage: null, modelImageName: '' } })
  }

  async update(projectId: number, userId: number, dto: UpdateProjectDto) {
    await this.assertOwner(projectId, userId)
    const data: Record<string, unknown> = {}
    const textFields = ['projectName', 'province', 'cityDistrict', 'address', 'floorCount', 'buildingHeight', 'buildingType', 'structureType', 'designLife', 'startDate', 'plannedCompletionDate', 'projectManager', 'accountingStandard', 'accountingPeriod', 'primaryEnergySystems', 'compilingOrganization', 'commissioningOrganization', 'reportNumber', 'reportBaselineStart', 'reportBaselineEnd', 'reportIssueDate'] as const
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

}
