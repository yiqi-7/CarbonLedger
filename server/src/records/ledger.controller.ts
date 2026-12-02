import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common'
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator'
import { LedgerService } from './ledger.service'
import { UpdateLedgerStatusDto } from './records.dto'

@Controller('projects/:projectId/ledger')
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('projectId', ParseIntPipe) projectId: number) {
    return this.ledger.list(projectId, user.userId)
  }

  @Patch(':stage/:recordId/status')
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('projectId', ParseIntPipe) projectId: number,
    @Param('stage') stage: string,
    @Param('recordId', ParseIntPipe) recordId: number,
    @Body() dto: UpdateLedgerStatusDto,
  ) {
    return this.ledger.updateStatus(projectId, user.userId, stage, recordId, dto.reviewStatus)
  }

  @Post('submit')
  submit(@CurrentUser() user: AuthUser, @Param('projectId', ParseIntPipe) projectId: number) {
    return this.ledger.submit(projectId, user.userId)
  }
}
