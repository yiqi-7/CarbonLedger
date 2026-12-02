import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AuditService } from '../audit/audit.service'
import { ProjectsService } from './projects.service'
import { CreateProjectMemberDto, UpdateProjectMemberDto } from './members.dto'

const memberSelect = {
  id: true, projectId: true, userId: true, role: true, createdAt: true, updatedAt: true,
  user: { select: { id: true, username: true, displayName: true, organization: true } },
} as const

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
  ) {}

  async list(projectId: number, actorId: number) {
    await this.projects.assertProjectOwner(projectId, actorId)
    return this.prisma.projectMember.findMany({ where: { projectId }, select: memberSelect, orderBy: { id: 'asc' } })
  }

  private async assertEligible(projectId: number, userId: number, role: string) {
    if (!['EDITOR', 'VIEWER'].includes(role)) throw new BadRequestException('成员角色必须为 EDITOR 或 VIEWER')
    const [project, user] = await Promise.all([
      this.prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { status: true } }),
    ])
    if (project?.ownerId === userId) throw new BadRequestException('项目所有者无需添加为成员')
    if (!user || user.status !== 'APPROVED') throw new BadRequestException('只能添加审核通过的用户')
  }

  async create(projectId: number, actorId: number, dto: CreateProjectMemberDto) {
    await this.projects.assertProjectOwner(projectId, actorId)
    await this.assertEligible(projectId, dto.userId, dto.role)
    try {
      const member = await this.prisma.projectMember.create({ data: { projectId, userId: dto.userId, role: dto.role }, select: memberSelect })
      await this.audit.record(actorId, 'PROJECT_MEMBER_ADDED', 'PROJECT', String(projectId), `${dto.userId}:${dto.role}`)
      return member
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('该用户已是项目成员')
      }
      throw error
    }
  }

  async update(projectId: number, actorId: number, userId: number, dto: UpdateProjectMemberDto) {
    await this.projects.assertProjectOwner(projectId, actorId)
    await this.assertEligible(projectId, userId, dto.role)
    await this.findMember(projectId, userId)
    const member = await this.prisma.projectMember.update({ where: { projectId_userId: { projectId, userId } }, data: { role: dto.role }, select: memberSelect })
    await this.audit.record(actorId, 'PROJECT_MEMBER_UPDATED', 'PROJECT', String(projectId), `${userId}:${dto.role}`)
    return member
  }

  async remove(projectId: number, actorId: number, userId: number) {
    await this.projects.assertProjectOwner(projectId, actorId)
    await this.findMember(projectId, userId)
    await this.prisma.projectMember.delete({ where: { projectId_userId: { projectId, userId } } })
    await this.audit.record(actorId, 'PROJECT_MEMBER_REMOVED', 'PROJECT', String(projectId), String(userId))
    return { deleted: true }
  }

  private async findMember(projectId: number, userId: number) {
    const member = await this.prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } }, select: { id: true } })
    if (!member) throw new NotFoundException('项目成员不存在')
    return member
  }
}
