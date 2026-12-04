import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

export interface AuditEntry {
  id: number
  userId: number | null
  action: string
  targetType: string
  targetId: string
  detail: string
  result: string
  createdAt: Date
}

/** 关键操作审计（不记录密码、令牌等敏感信息，不记录核算明细） */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name)

  constructor(private readonly prisma: PrismaService) {}

  async record(
    userId: number | null,
    action: string,
    targetType: string,
    targetId = '',
    detail = '',
    result: 'SUCCESS' | 'FAILED' = 'SUCCESS',
  ): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: { userId, action, targetType, targetId, detail: detail.slice(0, 500), result },
      })
    } catch (error) {
      // 审计失败不应阻断业务，但必须留下日志
      this.logger.error(`Failed to write audit log: ${action}`, error as Error)
    }
  }

  /** 分页读取审计日志：管理端表格按页展示，避免一次拉全表。 */
  async list(options: { page?: number; pageSize?: number; limit?: number } = {}) {
    const requested = options.pageSize ?? options.limit ?? 20
    const pageSize = Math.min(Math.max(Math.trunc(requested) || 20, 1), 200)
    const page = Math.max(Math.trunc(options.page ?? 1) || 1, 1)
    const [total, logs] = await Promise.all([
      this.prisma.auditLog.count(),
      this.prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ])
    // Resolve operator names in one query so the admin log view shows who acted.
    const userIds = [...new Set(logs.map(log => log.userId).filter((id): id is number => id != null))]
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, displayName: true } })
      : []
    const byId = new Map(users.map(user => [user.id, user]))
    const items = logs.map(log => ({ ...log, actor: log.userId == null ? null : byId.get(log.userId) ?? null }))
    return { items, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) }
  }
}