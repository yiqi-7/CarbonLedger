import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { LedgerService } from './ledger.service'
import { RecordAccessService } from './record-access.service'
import { PrismaService } from '../prisma/prisma.service'
import { CreateBuildMaterialDto, UpdateLedgerStatusDto } from './records.dto'

function fixture() {
  const delegates = Object.fromEntries(['buildMaterial', 'transportRecord', 'constructionRecord', 'recyclingRecord'].map(name => [name, { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 1 }) }]))
  const transaction = vi.fn(async (operations: Promise<unknown>[]) => Promise.all(operations))
  const access = { assertCanRead: vi.fn().mockResolvedValue(undefined), assertOwner: vi.fn().mockResolvedValue(undefined) }
  const service = new LedgerService({ ...delegates, $transaction: transaction } as unknown as PrismaService, access as unknown as RecordAccessService)
  return { service, delegates, transaction, access }
}

describe('LedgerService', () => {
  it('aggregates all four stages in tonnes with statuses and reduction separated', async () => {
    const { service, delegates, access } = fixture()
    const base = { id: 1, projectId: 42, dataSource: '现场台账', reviewStatus: 'DRAFT' }
    delegates.buildMaterial.findMany.mockResolvedValue([{ ...base, materialName: '钢材', quantity: 2, unit: 't', emissionAmount: 4 }])
    delegates.transportRecord.findMany.mockResolvedValue([{ ...base, reviewStatus: 'VERIFIED', transportedMaterial: '钢材', vehicleName: '货车', transportQuantity: 2, emissionAmount: 0.5 }])
    delegates.constructionRecord.findMany.mockResolvedValue([{ ...base, reviewStatus: 'PENDING_REVIEW', machineryName: '吊车', shiftCount: 1, emissionAmount: 1500 }])
    delegates.recyclingRecord.findMany.mockResolvedValue([{ ...base, materialName: '钢材', recyclingQuantity: 1, unit: 't', reductionAmount: 0.8 }])
    const result = await service.list(42, 7)
    expect(access.assertCanRead).toHaveBeenCalledWith(42, 7)
    expect(result.statistics).toEqual({ total: 4, statusCounts: { DRAFT: 2, PENDING_REVIEW: 1, VERIFIED: 1 }, emissionAmount: 6, reductionAmount: 0.8, netEmissionAmount: 5.2, emissionUnit: 'tCO2e' })
    expect(result.records.find(row => row.stage === 'construction')).toMatchObject({ emissionAmount: 1.5, dataSource: '现场台账', emissionUnit: 'tCO2e' })
    for (const model of Object.values(delegates)) expect(model.findMany).toHaveBeenCalledWith({ where: { projectId: 42 }, orderBy: { id: 'asc' } })
  })

  it('denies ledger reads before accessing records', async () => {
    const { service, delegates, transaction, access } = fixture()
    access.assertCanRead.mockRejectedValue(new ForbiddenException())
    await expect(service.list(42, 7)).rejects.toBeInstanceOf(ForbiddenException)
    expect(transaction).not.toHaveBeenCalled()
    expect(delegates.buildMaterial.findMany).not.toHaveBeenCalled()
  })

  it('submits only project drafts in one four-table transaction', async () => {
    const { service, delegates, transaction, access } = fixture()
    expect(await service.submit(42, 7)).toMatchObject({ submitted: 4, byStage: { build: 1, transport: 1, construction: 1, recycling: 1 } })
    expect(access.assertOwner).toHaveBeenCalledWith(42, 7)
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(transaction.mock.calls[0][0]).toHaveLength(4)
    for (const model of Object.values(delegates)) expect(model.updateMany).toHaveBeenCalledWith({ where: { projectId: 42, reviewStatus: 'DRAFT' }, data: { reviewStatus: 'PENDING_REVIEW' } })
  })

  it.each(['submit', 'updateStatus'] as const)('rejects VIEWER writes before %s queries', async method => {
    const { service, delegates, access, transaction } = fixture()
    access.assertOwner.mockRejectedValue(new ForbiddenException('只读成员'))
    const call = method === 'submit' ? service.submit(42, 7) : service.updateStatus(42, 7, 'build', 3, 'VERIFIED')
    await expect(call).rejects.toBeInstanceOf(ForbiddenException)
    expect(transaction).not.toHaveBeenCalled()
    for (const model of Object.values(delegates)) expect(model.updateMany).not.toHaveBeenCalled()
  })

  it.each(['build', 'transport', 'construction', 'recycling'])('scopes %s status writes by project and record', async stage => {
    const { service, delegates } = fixture()
    await expect(service.updateStatus(42, 7, stage, 3, 'VERIFIED')).resolves.toMatchObject({ stage, reviewStatus: 'VERIFIED' })
    const name = { build: 'buildMaterial', transport: 'transportRecord', construction: 'constructionRecord', recycling: 'recyclingRecord' }[stage]!
    expect(delegates[name].updateMany).toHaveBeenCalledWith({ where: { id: 3, projectId: 42 }, data: { reviewStatus: 'VERIFIED' } })
  })

  it('returns not-found for an out-of-project record', async () => {
    const { service, delegates } = fixture()
    delegates.buildMaterial.updateMany.mockResolvedValue({ count: 0 })
    await expect(service.updateStatus(42, 7, 'build', 3, 'VERIFIED')).rejects.toBeInstanceOf(NotFoundException)
  })

  it('rejects invalid stages and statuses without writes', async () => {
    const { service, delegates } = fixture()
    await expect(service.updateStatus(42, 7, 'unknown', 3, 'VERIFIED')).rejects.toThrow('无效的台账阶段')
    await expect(service.updateStatus(42, 7, 'build', 3, 'INVALID' as never)).rejects.toThrow('无效的审核状态')
    expect(delegates.buildMaterial.updateMany).not.toHaveBeenCalled()
  })
})

describe('ledger metadata DTO', () => {
  it('validates inherited source and review status', async () => {
    const errors = await validate(plainToInstance(CreateBuildMaterialDto, { quantity: 1, unitPrice: 1, dataSource: 123, reviewStatus: 'APPROVED' }))
    expect(errors.map(error => error.property)).toEqual(expect.arrayContaining(['dataSource', 'reviewStatus']))
  })
  it('requires a valid explicit status', async () => {
    expect(await validate(plainToInstance(UpdateLedgerStatusDto, {}))).toHaveLength(1)
    expect(await validate(plainToInstance(UpdateLedgerStatusDto, { reviewStatus: 'PENDING_REVIEW' }))).toHaveLength(0)
  })
})
