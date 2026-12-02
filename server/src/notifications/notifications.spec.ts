import 'reflect-metadata'
import { NotFoundException, ValidationPipe } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../prisma/prisma.service'
import { ListNotificationsDto } from './dto'
import { NotificationsController } from './notifications.controller'
import { NotificationsService } from './notifications.service'

function setup() {
  const rows = [
    { id: 1, userId: 7, title: '通过', readAt: null as Date | null, createdAt: new Date('2026-01-01') },
    { id: 2, userId: 8, title: '他人的通知', readAt: null as Date | null, createdAt: new Date('2026-01-02') },
    { id: 3, userId: 7, title: '已读通知', readAt: new Date('2026-01-03') as Date | null, createdAt: new Date('2026-01-03') },
  ]
  const matches = (row: typeof rows[number], where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => row[key as keyof typeof row] === value)
  const notification = {
    findMany: vi.fn().mockImplementation(({ where, take }) => Promise.resolve(rows.filter(row => matches(row, where)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id).slice(0, take))),
    count: vi.fn().mockImplementation(({ where }) => Promise.resolve(rows.filter(row => matches(row, where)).length)),
    updateMany: vi.fn().mockImplementation(({ where, data }) => {
      const matched = rows.filter(row => matches(row, where))
      matched.forEach(row => Object.assign(row, data))
      return Promise.resolve({ count: matched.length })
    }),
    findFirst: vi.fn().mockImplementation(({ where }) => Promise.resolve(rows.find(row => matches(row, where)) ?? null)),
  }
  const service = new NotificationsService({ notification } as unknown as PrismaService)
  return { rows, notification, service, controller: new NotificationsController(service) }
}

const currentUser = { userId: 7, username: 'user', role: 'USER' as const }

describe('personal notifications', () => {
  it('lists only current user notifications newest first with a bounded limit', async () => {
    const { controller, notification } = setup()
    await expect(controller.list(currentUser, { limit: 1 })).resolves.toEqual([expect.objectContaining({ id: 3, userId: 7 })])
    expect(notification.findMany).toHaveBeenCalledWith({ where: { userId: 7 }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 })
  })

  it('counts only the current user unread notifications', async () => {
    const { controller, notification } = setup()
    await expect(controller.unreadCount(currentUser)).resolves.toEqual({ count: 1 })
    expect(notification.count).toHaveBeenCalledWith({ where: { userId: 7, readAt: null } })
  })

  it('marks an owned notification read and preserves its timestamp on repeated requests', async () => {
    const { controller, notification, rows } = setup()
    const before = Date.now()
    await controller.markRead(currentUser, 1)
    const firstReadAt = rows[0].readAt
    expect(firstReadAt).toBeInstanceOf(Date)
    expect(firstReadAt!.getTime()).toBeGreaterThanOrEqual(before)
    await expect(controller.markRead(currentUser, 1)).resolves.toMatchObject({ id: 1, readAt: firstReadAt })
    expect(rows[0].readAt).toBe(firstReadAt)
    expect(notification.updateMany).toHaveBeenCalledWith({ where: { id: 1, userId: 7, readAt: null }, data: { readAt: expect.any(Date) } })
  })

  it.each([2, 999])('foreign or missing notification %s returns the same 404 without touching other users', async id => {
    const { controller, rows, notification } = setup()
    await expect(controller.markRead(currentUser, id)).rejects.toBeInstanceOf(NotFoundException)
    expect(rows[1].readAt).toBeNull()
    expect(notification.findFirst).toHaveBeenCalledWith({ where: { id, userId: 7 } })
  })

  it('marks only own unread notifications and returns zero on repeat', async () => {
    const { controller, rows } = setup()
    const existingReadAt = rows[2].readAt
    await expect(controller.markAllRead(currentUser)).resolves.toEqual({ count: 1 })
    expect(rows[0].readAt).toBeInstanceOf(Date)
    expect(rows[1].readAt).toBeNull()
    expect(rows[2].readAt).toBe(existingReadAt)
    await expect(controller.markAllRead(currentUser)).resolves.toEqual({ count: 0 })
  })
})

describe('notification list query validation', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true })
  const validate = (query: Record<string, unknown>) => pipe.transform(query, { type: 'query', metatype: ListNotificationsDto })

  it('defaults to 50 and transforms a valid limit', async () => {
    await expect(validate({})).resolves.toEqual({ limit: 50 })
    await expect(validate({ limit: '100' })).resolves.toEqual({ limit: 100 })
  })

  it.each(['0', '101', '-1', '1.5', 'abc'])('rejects invalid limit %s', async limit => {
    await expect(validate({ limit })).rejects.toThrow()
  })

  it('rejects caller-supplied ownership overrides', async () => {
    await expect(validate({ userId: '8' })).rejects.toThrow()
  })
})
