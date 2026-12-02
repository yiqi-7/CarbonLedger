import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ListNotificationsDto } from './dto'

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: number, query: ListNotificationsDto) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    })
  }

  async unreadCount(userId: number): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({ where: { userId, readAt: null } })
    return { count }
  }

  async markRead(userId: number, id: number) {
    // Include ownership in both writes and reads. Foreign IDs behave exactly like missing IDs.
    await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    })
    const notification = await this.prisma.notification.findFirst({ where: { id, userId } })
    if (!notification) throw new NotFoundException('通知不存在')
    return notification
  }

  markAllRead(userId: number): Promise<{ count: number }> {
    return this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    })
  }
}
