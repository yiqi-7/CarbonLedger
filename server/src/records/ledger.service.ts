import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { RecordAccessService } from './record-access.service'
import { REVIEW_STATUSES, type ReviewStatus } from './records.dto'

export const LEDGER_STAGES = ['build', 'transport', 'construction', 'recycling'] as const
export type LedgerStage = (typeof LEDGER_STAGES)[number]

export interface LedgerRecord {
  id: number
  projectId: number
  stage: LedgerStage
  name: string
  quantity: number
  unit: string
  dataSource: string
  reviewStatus: string
  emissionAmount: number
  emissionUnit: 'tCO2e'
  isReduction: boolean
}

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService, private readonly access: RecordAccessService) {}

  async list(projectId: number, userId: number) {
    await this.access.assertCanRead(projectId, userId)
    const [build, transport, construction, recycling] = await this.prisma.$transaction([
      this.prisma.buildMaterial.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      this.prisma.transportRecord.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      this.prisma.constructionRecord.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      this.prisma.recyclingRecord.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
    ])
    const records: LedgerRecord[] = [
      ...build.map(row => ({ ...this.metadata(row, 'build'), name: row.materialName, quantity: row.quantity, unit: row.unit, emissionAmount: row.emissionAmount, isReduction: false })),
      ...transport.map(row => ({ ...this.metadata(row, 'transport'), name: `${row.transportedMaterial} · ${row.vehicleName}`, quantity: row.transportQuantity, unit: 't', emissionAmount: row.emissionAmount, isReduction: false })),
      ...construction.map(row => ({ ...this.metadata(row, 'construction'), name: row.machineryName, quantity: row.shiftCount, unit: '台班', emissionAmount: row.emissionAmount / 1000, isReduction: false })),
      ...recycling.map(row => ({ ...this.metadata(row, 'recycling'), name: row.materialName, quantity: row.recyclingQuantity, unit: row.unit, emissionAmount: row.reductionAmount, isReduction: true })),
    ]
    const statusCounts = { DRAFT: 0, PENDING_REVIEW: 0, VERIFIED: 0 }
    for (const row of records) {
      if (REVIEW_STATUSES.includes(row.reviewStatus as ReviewStatus)) statusCounts[row.reviewStatus as ReviewStatus]++
    }
    const emissions = records.filter(row => !row.isReduction).reduce((sum, row) => sum + row.emissionAmount, 0)
    const reductions = records.filter(row => row.isReduction).reduce((sum, row) => sum + row.emissionAmount, 0)
    return { projectId, records, statistics: { total: records.length, statusCounts, emissionAmount: emissions, reductionAmount: reductions, netEmissionAmount: emissions - reductions, emissionUnit: 'tCO2e' as const } }
  }

  async updateStatus(projectId: number, userId: number, stage: string, recordId: number, reviewStatus: ReviewStatus) {
    await this.access.assertOwner(projectId, userId)
    if (!REVIEW_STATUSES.includes(reviewStatus)) throw new BadRequestException('无效的审核状态')
    const args = { where: { id: recordId, projectId }, data: { reviewStatus } }
    // The project predicate is part of the write, preventing cross-project record updates.
    const result = await this.updateStageStatus(stage, args)
    if (!result.count) throw new NotFoundException('台账记录不存在')
    return { id: recordId, projectId, stage, reviewStatus }
  }

  async submit(projectId: number, userId: number) {
    await this.access.assertOwner(projectId, userId)
    const args = { where: { projectId, reviewStatus: 'DRAFT' }, data: { reviewStatus: 'PENDING_REVIEW' } }
    const counts = await this.prisma.$transaction([
      this.prisma.buildMaterial.updateMany(args),
      this.prisma.transportRecord.updateMany(args),
      this.prisma.constructionRecord.updateMany(args),
      this.prisma.recyclingRecord.updateMany(args),
    ])
    return { projectId, submitted: counts.reduce((sum, result) => sum + result.count, 0), reviewStatus: 'PENDING_REVIEW' as const, byStage: Object.fromEntries(LEDGER_STAGES.map((stage, index) => [stage, counts[index].count])) }
  }

  private metadata(row: { id: number; projectId: number; dataSource: string; reviewStatus: string }, stage: LedgerStage) {
    return { id: row.id, projectId: row.projectId, stage, dataSource: row.dataSource, reviewStatus: row.reviewStatus, emissionUnit: 'tCO2e' as const }
  }

  private updateStageStatus(stage: string, args: { where: { id: number; projectId: number }; data: { reviewStatus: string } }) {
    switch (stage) {
      case 'build': return this.prisma.buildMaterial.updateMany(args)
      case 'transport': return this.prisma.transportRecord.updateMany(args)
      case 'construction': return this.prisma.constructionRecord.updateMany(args)
      case 'recycling': return this.prisma.recyclingRecord.updateMany(args)
      default: throw new BadRequestException('无效的台账阶段')
    }
  }
}
