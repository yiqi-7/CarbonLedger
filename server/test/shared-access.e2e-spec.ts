/**
 * 共享项目权限（PROJECT_ACCESS_MODE=shared，当前线上默认）的端到端断言：
 * 已审批用户可以读写任意项目，但删除项目与成员管理仍限创建者或管理员。
 */
process.env.PROJECT_ACCESS_MODE = 'shared'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/prisma/prisma.service'

describe('Shared project access (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  const createdUserIds: number[] = []
  let ownerToken: string
  let peerToken: string
  let projectId: number
  const api = () => request(app.getHttpServer())
  const owner = () => `Bearer ${ownerToken}`
  const peer = () => `Bearer ${peerToken}`

  async function registerAndApprove(username: string): Promise<string> {
    const registered = await api()
      .post('/api/auth/register')
      .send({ username, password: 'secret123', displayName: username, organization: '测试单位', applicationReason: '共享权限验证' })
    expect([200, 201]).toContain(registered.status)
    createdUserIds.push(registered.body.id)
    await api()
      .post(`/api/admin/users/${registered.body.id}/approve`)
      .set('Authorization', owner())
    return (await api().post('/api/auth/login').send({ username, password: 'secret123' })).body.accessToken
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api')
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }))
    await app.init()
    prisma = app.get(PrismaService)

    const admin = await api()
      .post('/api/auth/login')
      .send({ username: process.env.ADMIN_USERNAME ?? 'admin', password: process.env.ADMIN_PASSWORD ?? 'admin' })
    expect([200, 201]).toContain(admin.status)
    ownerToken = admin.body.accessToken

    peerToken = await registerAndApprove(`peer${Date.now() % 100000}`)

    const project = await api()
      .post('/api/projects')
      .set('Authorization', owner())
      .send({ projectName: `共享权限项目${Date.now() % 10000}`, buildingArea: 1200, province: '浙江省', cityDistrict: '杭州市' })
    expect([200, 201]).toContain(project.status)
    projectId = project.body.id
  })

  afterAll(async () => {
    if (projectId) await prisma.project.delete({ where: { id: projectId } }).catch(() => undefined)
    for (const id of createdUserIds) await prisma.user.delete({ where: { id } }).catch(() => undefined)
    await app?.close()
  })

  it('other approved users see the project in their list as editor', async () => {
    const list = await api().get('/api/projects').set('Authorization', peer()).expect(200)
    const entry = list.body.find((item: { id: number }) => item.id === projectId)
    expect(entry).toMatchObject({ accessRole: 'EDITOR' })
  })

  it('other approved users can read and write records', async () => {
    await api().get(`/api/projects/${projectId}/analysis/workspace`).set('Authorization', peer()).expect(200)
    const created = await api()
      .post(`/api/projects/${projectId}/build-materials`)
      .set('Authorization', peer())
      .send({ materialName: '共享验证材料', type: '钢材', quantity: 2, unit: 't', emissionFactor: 2.1, unitPrice: 4000 })
    expect([200, 201]).toContain(created.status)
    expect(created.body.emissionAmount).toBeGreaterThan(0)
  })

  it('project deletion and membership management stay with the creator', async () => {
    await api().get(`/api/projects/${projectId}/members`).set('Authorization', peer()).expect(403)
    await api().delete(`/api/projects/${projectId}`).set('Authorization', peer()).expect(403)
  })

  it('the creator still manages the project', async () => {
    await api().get(`/api/projects/${projectId}/members`).set('Authorization', owner()).expect(200)
  })
})