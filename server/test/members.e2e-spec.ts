import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/prisma/prisma.service'

/** Real HTTP tests exercise the production controllers, authorization and database. */
describe('Project membership permissions (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  const ids: number[] = []
  const tokens: string[] = []
  let projectId: number
  let versionId: number
  const api = () => request(app.getHttpServer())
  const auth = (index: number) => `Bearer ${tokens[index]}`
  const path = (suffix = '') => `/api/projects/${projectId}${suffix}`

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api')
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }))
    await app.init()
    prisma = app.get(PrismaService)
    const jwt = app.get(JwtService)
    for (const [index, status] of ['APPROVED', 'APPROVED', 'APPROVED', 'PENDING', 'APPROVED'].entries()) {
      const user = await prisma.user.create({ data: { username: `membership-e2e-${index}`, passwordHash: 'unused', status } })
      ids.push(user.id)
      tokens.push(await jwt.signAsync({ sub: user.id, username: user.username, role: 'USER' }))
    }
    const created = await api().post('/api/projects').set('Authorization', auth(0)).send({ projectName: '成员权限测试', buildingArea: 100 }).expect(201)
    projectId = created.body.id
    const version = await api().post(path('/versions')).set('Authorization', auth(0)).send({ name: '权限快照' }).expect(201)
    versionId = version.body.id
  })

  afterAll(async () => {
    if (prisma) {
      await prisma.project.deleteMany({ where: { ownerId: { in: ids } } })
      await prisma.user.deleteMany({ where: { id: { in: ids } } })
    }
    await app?.close()
  })

  it('only owner adds approved users, rejects duplicate/owner/invalid roles, and lists safe user data', async () => {
    for (const [index, role] of [[1, 'EDITOR'], [2, 'VIEWER']] as const) {
      await api().post(path('/members')).set('Authorization', auth(0)).send({ userId: ids[index], role }).expect(201)
    }
    await api().post(path('/members')).set('Authorization', auth(0)).send({ userId: ids[1], role: 'EDITOR' }).expect(409)
    await api().post(path('/members')).set('Authorization', auth(0)).send({ userId: ids[3], role: 'VIEWER' }).expect(400)
    await api().post(path('/members')).set('Authorization', auth(0)).send({ userId: ids[0], role: 'EDITOR' }).expect(400)
    await api().post(path('/members')).set('Authorization', auth(0)).send({ userId: ids[4], role: 'OWNER' }).expect(400)
    const members = await api().get(path('/members')).set('Authorization', auth(0)).expect(200)
    expect(members.body).toHaveLength(2)
    expect(members.body[0].user.passwordHash).toBeUndefined()
  })

  it('viewer reads workspace, all records/factors, versions and report exports; catalog exposes role', async () => {
    const catalog = await api().get('/api/projects').set('Authorization', auth(2)).expect(200)
    expect(catalog.body.find((p: { id: number }) => p.id === projectId)).toMatchObject({ accessRole: 'VIEWER' })
    for (const suffix of ['', '/analysis', '/analysis/workspace', '/build-materials', '/transport-records', '/construction-records', '/recycling-records', '/build-factors', '/transport-factors', '/versions', `/versions/${versionId}`, '/reports/metadata', '/reports/current/excel', `/reports/${versionId}/excel`, '/exports/build-materials']) {
      await api().get(path(suffix)).set('Authorization', auth(2)).expect(200)
    }
    await api().get(path()).set('Authorization', auth(4)).expect(403)
  })

  it('viewer cannot mutate project, factors, records, versions, reports, image or import', async () => {
    for (const [suffix, body] of [
      ['', { projectName: '不可写' }], ['/workflow-status', { status: 'IN_REVIEW' }],
      ['/reports/metadata', { compiler: '不可写' }], [`/versions/${versionId}`, { name: '不可写' }],
    ] as const) await api().patch(path(suffix)).set('Authorization', auth(2)).send(body).expect(403)
    await api().post(path('/versions')).set('Authorization', auth(2)).send({}).expect(403)
    for (const suffix of ['/build-materials/999', '/transport-records/999', '/construction-records/999', '/recycling-records/999', '/build-factors/999', '/transport-factors/999', `/versions/${versionId}`, '/model-image', '']) {
      await api().delete(path(suffix)).set('Authorization', auth(2)).expect(403)
    }
    await api().post(path('/factors/seed')).set('Authorization', auth(2)).send({}).expect(403)
    for (const suffix of ['build-materials', 'transport-records', 'construction-records']) {
      await api().post(path(`/imports/${suffix}`)).set('Authorization', auth(2))
        .attach('file', Buffer.from('not a workbook'), 'input.xlsx').expect(403)
    }
  })

  it('editor writes business data but cannot delete project or manage membership', async () => {
    await api().patch(path()).set('Authorization', auth(1)).send({ projectName: 'editor更新' }).expect(200)
    await api().post(path('/build-factors')).set('Authorization', auth(1))
      .send({ category: '测试', name: '测试材料', emissionFactor: 1, materialUnit: 'kg' }).expect(201)
    await api().post(path('/versions')).set('Authorization', auth(1)).send({ name: 'editor快照' }).expect(201)
    await api().delete(path()).set('Authorization', auth(1)).expect(403)
    for (const index of [1, 2, 4]) {
      await api().get(path('/members')).set('Authorization', auth(index)).expect(403)
      await api().post(path('/members')).set('Authorization', auth(index)).send({ userId: ids[4], role: 'VIEWER' }).expect(403)
      await api().patch(path(`/members/${ids[2]}`)).set('Authorization', auth(index)).send({ role: 'EDITOR' }).expect(403)
      await api().delete(path(`/members/${ids[2]}`)).set('Authorization', auth(index)).expect(403)
    }
  })

  it('role changes apply immediately and removed members lose all project access', async () => {
    await api().patch(path(`/members/${ids[2]}`)).set('Authorization', auth(0)).send({ role: 'EDITOR' }).expect(200)
    await api().patch(path()).set('Authorization', auth(2)).send({ projectName: '晋升editor' }).expect(200)
    await api().patch(path(`/members/${ids[2]}`)).set('Authorization', auth(0)).send({ role: 'VIEWER' }).expect(200)
    await api().patch(path()).set('Authorization', auth(2)).send({ projectName: '降级不可写' }).expect(403)
    await api().delete(path(`/members/${ids[2]}`)).set('Authorization', auth(0)).expect(200)
    await api().get(path('/analysis/workspace')).set('Authorization', auth(2)).expect(403)
    const catalog = await api().get('/api/projects').set('Authorization', auth(2)).expect(200)
    expect(catalog.body.some((p: { id: number }) => p.id === projectId)).toBe(false)
    await api().delete(path(`/members/${ids[2]}`)).set('Authorization', auth(0)).expect(404)
  })
})
