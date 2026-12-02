import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/prisma/prisma.service'

describe('approval notifications and user profiles (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let adminToken: string
  const password = 'notification-test-password'
  const server = () => request(app.getHttpServer())
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api')
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }))
    await app.init()
    prisma = app.get(PrismaService)
    const login = await server().post('/api/auth/login')
      .send({ username: 'admin', password: 'test-admin-password-only' }).expect(200)
    adminToken = login.body.accessToken
  })

  afterAll(async () => {
    await app?.close()
  })

  async function register(label: string) {
    // Unique per invocation: no dependency on or collision with app.e2e-spec.ts fixtures.
    const username = `notice-${label}-${randomUUID().slice(0, 12)}`
    const profile = { displayName: '通知测试用户', organization: '碳核算测试单位', applicationReason: '验证审批通知', remark: '保留旧备注' }
    const response = await server().post('/api/auth/register').send({ username, password, ...profile }).expect(201)
    expect(response.body).toEqual({ id: expect.any(Number), username, status: 'PENDING' })
    return { id: response.body.id as number, username, profile }
  }

  async function approveAndLogin(label: string) {
    const user = await register(label)
    await server().post(`/api/admin/users/${user.id}/approve`).set(auth(adminToken)).expect(201)
    const login = await server().post('/api/auth/login').send({ username: user.username, password }).expect(200)
    return { ...user, token: login.body.accessToken as string }
  }

  it('persists profile and approval notification through HTTP, tracks only successful login, and prevents duplicate approval', async () => {
    const user = await register('profile')
    await server().post('/api/auth/login').send({ username: user.username, password }).expect(401)
    const pending = await server().get('/api/admin/users/pending').set(auth(adminToken)).expect(200)
    expect(pending.body.find((row: { id: number }) => row.id === user.id)).toMatchObject({ ...user.profile, lastLoginAt: null, status: 'PENDING' })

    const approved = await server().post(`/api/admin/users/${user.id}/approve`).set(auth(adminToken)).expect(201)
    expect(approved.body).toMatchObject({ id: user.id, ...user.profile, lastLoginAt: null, status: 'APPROVED' })
    expect(approved.body).not.toHaveProperty('passwordHash')
    // This reads the real database committed by the approval transaction, not a mock.
    await expect(prisma.notification.count({ where: { userId: user.id, type: 'REGISTER_APPROVED' } })).resolves.toBe(1)
    await server().post(`/api/admin/users/${user.id}/approve`).set(auth(adminToken)).expect(409)
    await expect(prisma.notification.count({ where: { userId: user.id } })).resolves.toBe(1)

    const beforeLogin = Date.now()
    const login = await server().post('/api/auth/login').send({ username: user.username, password }).expect(200)
    expect(login.body.user).toEqual({ id: user.id, username: user.username, role: 'USER' })
    const all = await server().get('/api/admin/users').set(auth(adminToken)).expect(200)
    const summary = all.body.find((row: { id: number }) => row.id === user.id)
    expect(summary).toMatchObject(user.profile)
    expect(new Date(summary.lastLoginAt).getTime()).toBeGreaterThanOrEqual(beforeLogin)
    expect(new Date(summary.lastLoginAt).getTime()).toBeLessThanOrEqual(Date.now())
    await server().post('/api/auth/login').send({ username: user.username, password: 'incorrect-password' }).expect(401)
    const unchanged = await server().get('/api/admin/users').set(auth(adminToken)).expect(200)
    expect(unchanged.body.find((row: { id: number }) => row.id === user.id).lastLoginAt).toBe(summary.lastLoginAt)

    const notifications = await server().get('/api/notifications').set(auth(login.body.accessToken)).expect(200)
    expect(notifications.body).toEqual([expect.objectContaining({ userId: user.id, type: 'REGISTER_APPROVED', readAt: null, title: expect.any(String), content: expect.any(String) })])
  })

  it('commits rejection and its notification together, leaves lastLoginAt null, and rejects a second decision', async () => {
    const user = await register('rejected')
    const rejected = await server().post(`/api/admin/users/${user.id}/reject`).set(auth(adminToken)).expect(201)
    expect(rejected.body).toMatchObject({ ...user.profile, status: 'REJECTED', lastLoginAt: null })
    await expect(prisma.notification.findMany({ where: { userId: user.id } })).resolves.toEqual([
      expect.objectContaining({ userId: user.id, type: 'REGISTER_REJECTED', readAt: null }),
    ])
    await server().post('/api/auth/login').send({ username: user.username, password }).expect(401)
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(stored).toMatchObject({ status: 'REJECTED', lastLoginAt: null })
    await server().post(`/api/admin/users/${user.id}/approve`).set(auth(adminToken)).expect(409)
    await expect(prisma.notification.count({ where: { userId: user.id } })).resolves.toBe(1)
  })

  it('isolates users, returns 404 for foreign IDs, and makes read and read-all idempotent', async () => {
    const owner = await approveAndLogin('owner')
    const other = await approveAndLogin('other')
    const ownList = await server().get('/api/notifications?limit=1').set(auth(owner.token)).expect(200)
    expect(ownList.body).toHaveLength(1)
    const notification = ownList.body[0]
    expect(notification.userId).toBe(owner.id)
    await server().get('/api/notifications').expect(401)
    await server().get('/api/notifications?userId=999').set(auth(owner.token)).expect(400)
    await server().get('/api/notifications?limit=101').set(auth(owner.token)).expect(400)
    const otherList = await server().get('/api/notifications').set(auth(other.token)).expect(200)
    expect(otherList.body).toHaveLength(1)
    expect(otherList.body[0].userId).toBe(other.id)
    const foreign = await server().patch(`/api/notifications/${notification.id}/read`).set(auth(other.token)).expect(404)
    const missing = await server().patch('/api/notifications/2147483647/read').set(auth(other.token)).expect(404)
    expect(foreign.body).toEqual(missing.body)
    const initialCount = await server().get('/api/notifications/unread-count').set(auth(owner.token)).expect(200)
    expect(initialCount.body).toEqual({ count: 1 })

    // Reading all as another user cannot mark this user's notification read.
    const otherReadAll = await server().post('/api/notifications/read-all').set(auth(other.token)).expect(201)
    expect(otherReadAll.body).toEqual({ count: 1 })
    const stillUnread = await server().get('/api/notifications/unread-count').set(auth(owner.token)).expect(200)
    expect(stillUnread.body).toEqual({ count: 1 })
    const marked = await server().patch(`/api/notifications/${notification.id}/read`).set(auth(owner.token)).expect(200)
    expect(marked.body.readAt).toEqual(expect.any(String))
    const repeated = await server().patch(`/api/notifications/${notification.id}/read`).set(auth(owner.token)).expect(200)
    expect(repeated.body.readAt).toBe(marked.body.readAt)
    const emptyCount = await server().get('/api/notifications/unread-count').set(auth(owner.token)).expect(200)
    expect(emptyCount.body).toEqual({ count: 0 })
    const alreadyRead = await server().post('/api/notifications/read-all').set(auth(owner.token)).expect(201)
    expect(alreadyRead.body).toEqual({ count: 0 })
    const otherAgain = await server().post('/api/notifications/read-all').set(auth(other.token)).expect(201)
    expect(otherAgain.body).toEqual({ count: 0 })
    const afterAllRead = await server().get('/api/notifications').set(auth(owner.token)).expect(200)
    expect(afterAllRead.body[0].readAt).toBe(marked.body.readAt)
  })
})
