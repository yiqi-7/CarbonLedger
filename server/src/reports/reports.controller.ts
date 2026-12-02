import { Body, Controller, Get, Param, ParseIntPipe, Patch, Res } from '@nestjs/common'
import { IsOptional, IsString, MaxLength } from 'class-validator'
import type { Response } from 'express'
import { ReportsService } from './reports.service'
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator'

function sendFile(response: Response, filename: string, contentType: string, bytes: Buffer): void {
  response
    .status(200)
    .header('Content-Type', contentType)
    .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`)
    .send(bytes)
}

class ReportMetadataDto {
  @IsOptional() @IsString() @MaxLength(120) reportNumber?: string
  @IsOptional() @IsString() @MaxLength(200) compilingOrganization?: string
  @IsOptional() @IsString() @MaxLength(200) commissioningOrganization?: string
  @IsOptional() @IsString() @MaxLength(40) baselineStart?: string
  @IsOptional() @IsString() @MaxLength(40) baselineEnd?: string
  @IsOptional() @IsString() @MaxLength(40) issueDate?: string
  @IsOptional() @IsString() @MaxLength(120) compiler?: string
  @IsOptional() @IsString() @MaxLength(120) reviewer?: string
  @IsOptional() @IsString() @MaxLength(120) approver?: string
}

@Controller('projects/:projectId/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('metadata')
  metadata(@CurrentUser() user: AuthUser, @Param('projectId', ParseIntPipe) projectId: number) {
    return this.reports.getMetadata(projectId, user.userId)
  }

  @Patch('metadata')
  updateMetadata(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseIntPipe) projectId: number,
    @Body() dto: ReportMetadataDto,
  ) {
    return this.reports.updateMetadata(projectId, user.userId, dto)
  }

  @Get('current/word')
  async currentWord(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseIntPipe) projectId: number,
    @Res() response: Response,
  ) {
    const bytes = await this.reports.exportCurrentWord(projectId, user.userId)
    sendFile(response, '建筑碳排放及成本计算分析报告.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes)
  }

  @Get('current/excel')
  async currentExcel(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseIntPipe) projectId: number,
    @Res() response: Response,
  ) {
    const bytes = await this.reports.exportCurrentExcel(projectId, user.userId)
    sendFile(response, 'CarbonLedger-当前核算.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes)
  }

  @Get('current/pdf')
  async currentPdf(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseIntPipe) projectId: number,
    @Res() response: Response,
  ) {
    const bytes = await this.reports.exportCurrentPdf(projectId, user.userId)
    sendFile(response, 'CarbonLedger-当前核算.pdf', 'application/pdf', bytes)
  }

  @Get(':versionId/excel')
  async excel(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseIntPipe) projectId: number,
    @Param('versionId', ParseIntPipe) versionId: number,
    @Res() response: Response,
  ) {
    const bytes = await this.reports.exportExcel(projectId, user.userId, versionId)
    sendFile(
      response,
      `CarbonLedger-v${versionId}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes,
    )
  }

  @Get(':versionId/pdf')
  async pdf(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseIntPipe) projectId: number,
    @Param('versionId', ParseIntPipe) versionId: number,
    @Res() response: Response,
  ) {
    const bytes = await this.reports.exportPdf(projectId, user.userId, versionId)
    sendFile(response, `CarbonLedger-v${versionId}.pdf`, 'application/pdf', bytes)
  }
}