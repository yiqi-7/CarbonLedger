import { Module } from '@nestjs/common'
import { ReportsController } from './reports.controller'
import { ReportsService } from './reports.service'
import { ExcelReportRenderer } from './excel-report.renderer'
import { PdfReportRenderer } from './pdf-report.renderer'
import { WordReportRenderer } from './word-report.renderer'
import { ProjectsModule } from '../projects/projects.module'
import { AnalysisModule } from '../analysis/analysis.module'
import { AuditModule } from '../audit/audit.module'

@Module({
  imports: [ProjectsModule, AnalysisModule, AuditModule],
  controllers: [ReportsController],
  providers: [ReportsService, ExcelReportRenderer, PdfReportRenderer, WordReportRenderer],
})
export class ReportsModule {}