import 'reflect-metadata'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { AppModule } from '../src/app.module'
import { PrismaService } from '../src/prisma/prisma.service'

describe('four-stage activity ledger (e2e)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let token: string
  let projectId: number
  let otherProjectId: number
  let buildId: number
  const server = () => request(app.getHttpServer())
  const auth = () => ({ Authorization: `Bearer ${token}` })

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api')
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }))
    await app.init()
    prisma = app.get(PrismaService)
    const login = await server().post('/api/auth/login').send({ username: 'admin', password: 'test-admin-password-only' }).expect(200)
    token = login.body.accessToken
    const ownerId = login.body.user.id
    const project = await prisma.project.create({ data: { ownerId, projectName: 'ledger-e2e', buildingArea: 100 } })
    projectId = project.id
    otherProjectId = (await prisma.project.create({ data: { ownerId, projectName: 'ledger-e2e-other', buildingArea: 100 } })).id
    const build = await prisma.buildMaterial.create({ data: { projectId, materialName: '钢材', type: '金属', quantity: 2, unit: 't', emissionFactor: 2, unitPrice: 1, emissionAmount: 4, totalPrice: 2, dataSource: '采购台账' } })
    buildId = build.id
    await prisma.transportRecord.create({ data: { projectId, vehicleName: '货车', transportedMaterial: '钢材', transportQuantity: 2, transportDistance: 10, energyType: '柴油', emissionFactor: 1, transportUnitPrice: 1, emissionAmount: 0.5, transportTotalPrice: 10, dataSource: '运输记录' } })
    await prisma.constructionRecord.create({ data: { projectId, machineryName: '吊车', shiftCount: 1, energyType: '柴油', energyPerShift: 1, emissionFactor: 1, shiftUnitPrice: 1, energyUnit: 'kg', totalEnergy: 1, emissionAmount: 1500, totalPrice: 1, dataSource: '施工日志' } })
    await prisma.recyclingRecord.create({ data: { projectId, materialName: '废钢', materialType: '金属', recyclingQuantity: 1, unit: 't', recyclingFactor: 1, recyclingCoefficient: 1, reductionAmount: 0.8, residualValue: 0, dataSource: '回收凭证' } })
  })

  afterAll(async () => {
    if (prisma && projectId) await prisma.project.deleteMany({ where: { id: { in: [projectId, otherProjectId] } } })
    await app?.close()
  })

  it('returns all four stages with stored sources, default draft statuses and tCO2e statistics', async () => {
    const result = await server().get(`/api/projects/${projectId}/ledger`).set(auth()).expect(200)
    expect(result.body.records.map((row: { stage: string }) => row.stage)).toEqual(['build', 'transport', 'construction', 'recycling'])
    expect(result.body.records.every((row: { reviewStatus: string }) => row.reviewStatus === 'DRAFT')).toBe(true)
    expect(result.body.records[2]).toMatchObject({ dataSource: '施工日志', emissionAmount: 1.5, emissionUnit: 'tCO2e' })
    expect(result.body.statistics).toMatchObject({ total: 4, statusCounts: { DRAFT: 4, PENDING_REVIEW: 0, VERIFIED: 0 }, emissionAmount: 6, reductionAmount: 0.8, netEmissionAmount: 5.2 })
  })

  it('does not update records identified through another project and validates status payloads', async () => {
    await server().patch(`/api/projects/${otherProjectId}/ledger/build/${buildId}/status`).set(auth()).send({ reviewStatus: 'VERIFIED' }).expect(404)
    await expect(prisma.buildMaterial.findUniqueOrThrow({ where: { id: buildId } })).resolves.toMatchObject({ reviewStatus: 'DRAFT' })
    await server().patch(`/api/projects/${projectId}/ledger/build/${buildId}/status`).set(auth()).send({ reviewStatus: 'APPROVED' }).expect(400)
    await server().patch(`/api/projects/${projectId}/ledger/unknown/${buildId}/status`).set(auth()).send({ reviewStatus: 'VERIFIED' }).expect(400)
  })

  it('commits draft submission across four tables, preserves verified rows, and is idempotent', async () => {
    await server().patch(`/api/projects/${projectId}/ledger/build/${buildId}/status`).set(auth()).send({ reviewStatus: 'VERIFIED' }).expect(200)
    const result = await server().post(`/api/projects/${projectId}/ledger/submit`).set(auth()).expect(201)
    expect(result.body).toMatchObject({ submitted: 3, byStage: { build: 0, transport: 1, construction: 1, recycling: 1 } })
    expect((await prisma.buildMaterial.findUniqueOrThrow({ where: { id: buildId } })).reviewStatus).toBe('VERIFIED')
    expect((await prisma.transportRecord.findFirstOrThrow({ where: { projectId } })).reviewStatus).toBe('PENDING_REVIEW')
    expect((await prisma.constructionRecord.findFirstOrThrow({ where: { projectId } })).reviewStatus).toBe('PENDING_REVIEW')
    expect((await prisma.recyclingRecord.findFirstOrThrow({ where: { projectId } })).reviewStatus).toBe('PENDING_REVIEW')
    const repeated = await server().post(`/api/projects/${projectId}/ledger/submit`).set(auth()).expect(201)
    expect(repeated.body.submitted).toBe(0)
  })

  it('persists and returns metadata through record DTOs', async () => {
    const created = await server().post(`/api/projects/${projectId}/recycling-records`).set(auth()).send({ materialName: '玻璃', materialType: '玻璃', recyclingQuantity: 1, recyclingFactor: 1, dataSource: '录入凭证', reviewStatus: 'DRAFT' }).expect(201)
    expect(created.body).toMatchObject({ dataSource: '录入凭证', reviewStatus: 'DRAFT' })
    const updated = await server().patch(`/api/projects/${projectId}/recycling-records/${created.body.id}`).set(auth()).send({ dataSource: '更新凭证', reviewStatus: 'PENDING_REVIEW' }).expect(200)
    expect(updated.body).toMatchObject({ dataSource: '更新凭证', reviewStatus: 'PENDING_REVIEW' })
  })
})
