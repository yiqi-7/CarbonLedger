import { Injectable, NotFoundException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { PrismaService } from '../prisma/prisma.service'
import { ProjectsService } from '../projects/projects.service'
import { AnalysisService } from '../analysis/analysis.service'
import { AuditService } from '../audit/audit.service'
import type { ReportSnapshot } from '@carbonledger/shared'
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

  async buildReportSnapshot(projectId: number, userId: number): Promise<ReportSnapshot> {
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


  /** 快照指纹：同一批数据得到同一指纹，数据改动后指纹变化。 */
  private fingerprint(snapshot: ReportSnapshot): string {
    // 指纹只覆盖业务数据：导出的时间戳与操作人每次都变，不能参与计算
    const { savedAt: _savedAt, savedByUserId: _savedBy, ...stable } = snapshot
    return createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 12)
  }

  /**
   * 导出前留存一份快照：报告可据指纹判断对应哪批数据，
   * 数据被修改后仍能核对当初导出的结果（界面上不体现版本概念）。
   */
  private async persistSnapshot(
    projectId: number,
    userId: number,
    snapshot: ReportSnapshot,
    metadata: { reportNumber?: string },
    fingerprint: string,
  ): Promise<void> {
    await this.prisma.reportSnapshot.create({
      data: {
        projectId,
        createdByUserId: userId,
        reportNumber: metadata.reportNumber || '',
        dataFingerprint: fingerprint,
        /* 快照只留痕，不再重复存封面图：图片在 Project 表里，快照里存一份会让每次导出多写几 MB。 */
        snapshot: JSON.stringify(this.stripVolatileImage(snapshot)),
      },
    })
  }

  /** 去掉快照里的封面图 base64，只保留其余报告内容。 */
  private stripVolatileImage(snapshot: ReportSnapshot): ReportSnapshot {
    const project = snapshot.project
    if (!project || !('modelImage' in project) || !project.modelImage) return snapshot
    return { ...snapshot, project: { ...project, modelImage: null } }
  }

  /** 组织一次导出所需的快照、元数据与导出信息。 */
  private async exportContext(projectId: number, userId: number) {
    const [snapshot, metadata] = await Promise.all([
      this.buildReportSnapshot(projectId, userId),
      this.getMetadata(projectId, userId),
    ])
    const fingerprint = this.fingerprint(snapshot)
    await this.persistSnapshot(projectId, userId, snapshot, metadata, fingerprint)
    return {
      snapshot,
      metadata: {
        ...metadata,
        exportedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
        dataFingerprint: fingerprint,
      },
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
    const { snapshot, metadata } = await this.exportContext(projectId, userId)
    const bytes = await this.wordRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'PROJECT', String(projectId), '当前核算 Word')
    return bytes
  }

  async exportCurrentExcel(projectId: number, userId: number): Promise<Buffer> {
    const { snapshot, metadata } = await this.exportContext(projectId, userId)
    const bytes = await this.excelRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'PROJECT', String(projectId), '当前核算 Excel')
    return bytes
  }

  async exportCurrentPdf(projectId: number, userId: number): Promise<Buffer> {
    const { snapshot, metadata } = await this.exportContext(projectId, userId)
    const bytes = await this.pdfRenderer.render(snapshot, metadata)
    await this.audit.record(userId, 'REPORT_EXPORTED', 'PROJECT', String(projectId), '当前核算 PDF')
    return bytes
  }

  /** 导出留痕列表：按时间倒序，供审计核对报告与数据批次。 */
  async listSnapshots(projectId: number, userId: number) {
    await this.projects.assertCanRead(projectId, userId)
    const rows = await this.prisma.reportSnapshot.findMany({
      where: { projectId },
      orderBy: { id: 'desc' },
      take: 50,
      select: { id: true, reportNumber: true, dataFingerprint: true, createdAt: true },
    })
    return rows
  }
}
