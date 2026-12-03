import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ProjectsService } from '../projects/projects.service'
import { AnalysisService } from '../analysis/analysis.service'
import { AuditService } from '../audit/audit.service'
import type { CalcVersionSnapshot } from '@carbonledger/shared'
import { parseSnapshotOrThrow } from '../versions/snapshot'
import { ExcelReportRenderer } from './excel-report.renderer'
import { PdfReportRenderer } from './pdf-report.renderer'
import { WordReportRenderer, type WordReportMetadata } from './word-report.renderer'

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly analysis: AnalysisService,
    private readonly audit: AuditService,
    private readonly excelRenderer: ExcelReportRenderer,
    private readonly pdfRenderer: PdfReportRenderer,
    private readonly wordRenderer: WordReportRenderer,
  ) {}

  async getSnapshot(projectId: number, userId: number, versionId: number): Promise<CalcVersionSnapshot> {
    await this.projects.assertCanRead(projectId, userId)
    const version = await this.prisma.calcVersion.findFirst({ where: { id: versionId, projectId } })
    if (!version) throw new NotFoundException('核算版本不存在')
    const snapshot = parseSnapshotOrThrow(version.snapshot)
    return { ...snapshot, name: version.name ?? snapshot.name }
  }

  async currentSnapshot(projectId: number, userId: number): Promise<CalcVersionSnapshot> {
    const bundle = await this.analysis.buildBundle(projectId, userId)
    return {
      versionNumber: 0,
      savedAt: new Date().toISOString(),
      savedByUserId: userId,
      project: bundle.projectInfo,
      factors: bundle.factors,
      buildMaterials: bundle.buildMaterials,
      transportRecords: bundle.transportRecords,
      constructionRecords: bundle.constructionRecords,
      recyclingRecords: bundle.recyclingRecords,
      summary: bundle.summary,
    }
  }

  async getMetadata(projectId: number, userId: number) {
    await this.projects.assertCanRead(projectId, userId)
    const project = await this.prisma.project.findUnique({ where: { id: projectId } })
    if (!project) throw new NotFoundException('项目不存在')
    return {
      reportNumber: project.reportNumber || `GB/T51366-2019-${project.projectName}`,
      compilingOrganization: project.compilingOrganization,
      commissioningOrganization: project.commissioningOrganization,
      baselineStart: project.reportBaselineStart || project.startDate,
      baselineEnd: project.reportBaselineEnd || project.plannedCompletionDate,
      issueDate: project.reportIssueDate,
      compiler: project.reportCompiler,
      reviewer: project.reportReviewer,
      approver: project.reportApprover,
    }
  }

  async updateMetadata(projectId: number, userId: number, dto: Partial<WordReportMetadata>) {
    await this.projects.assertOwner(projectId, userId)
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        ...(dto.reportNumber !== undefined ? { reportNumber: dto.reportNumber } : {}),
        ...(dto.compilingOrganization !== undefined ? { compilingOrganization: dto.compilingOrganization } : {}),
        ...(dto.commissioningOrganization !== undefined ? { commissioningOrganization: dto.commissioningOrganization } : {}),
        ...(dto.baselineStart !== undefined ? { reportBaselineStart: dto.baselineStart } : {}),
        ...(dto.baselineEnd !== undefined ? { reportBaselineEnd: dto.baselineEnd } : {}),
        ...(dto.issueDate !== undefined ? { reportIssueDate: dto.issueDate } : {}),
        ...(dto.compiler !== undefined ? { reportCompiler: dto.compiler } : {}),
        ...(dto.reviewer !== undefined ? { reportReviewer: dto.reviewer } : {}),
        ...(dto.approver !== undefined ? { reportApprover: dto.approver } : {}),
      },
    })
    await this.audit.record(userId, 'REPORT_METADATA_UPDATED', 'PROJECT', String(projectId), updated.reportNumber)
    return this.getMetadata(projectId, userId)
  }

  async exportCurrentWord(projectId: number, userId: number): Promise<Buffer> {
    const [snapshot, metadata] = await Promise.all([
      this.currentSnapshot(projectId, userId),
      this.getMetadata(projectId, userId),
    ])
    const bytes = await this.wordRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'PROJECT', String(projectId), '当前核算 Word')
    return bytes
  }

  async exportCurrentExcel(projectId: number, userId: number): Promise<Buffer> {
    const [snapshot, metadata] = await Promise.all([
      this.currentSnapshot(projectId, userId),
      this.getMetadata(projectId, userId),
    ])
    const bytes = await this.excelRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'PROJECT', String(projectId), '当前核算 Excel')
    return bytes
  }

  async exportCurrentPdf(projectId: number, userId: number): Promise<Buffer> {
    const [snapshot, metadata] = await Promise.all([
      this.currentSnapshot(projectId, userId),
      this.getMetadata(projectId, userId),
    ])
    const bytes = await this.pdfRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'PROJECT', String(projectId), '当前核算 PDF')
    return bytes
  }

  async exportExcel(projectId: number, userId: number, versionId: number): Promise<Buffer> {
    const [snapshot, metadata] = await Promise.all([
      this.getSnapshot(projectId, userId, versionId),
      this.getMetadata(projectId, userId),
    ])
    const bytes = await this.excelRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'VERSION', String(versionId), '版本 Excel')
    return bytes
  }

  async exportPdf(projectId: number, userId: number, versionId: number): Promise<Buffer> {
    const [snapshot, metadata] = await Promise.all([
      this.getSnapshot(projectId, userId, versionId),
      this.getMetadata(projectId, userId),
    ])
    const bytes = await this.pdfRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'VERSION', String(versionId), '版本 PDF')
    return bytes
  }
}
