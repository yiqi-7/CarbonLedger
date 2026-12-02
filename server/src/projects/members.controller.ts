import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common'
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator'
import { CreateProjectMemberDto, UpdateProjectMemberDto } from './members.dto'
import { MembersService } from './members.service'

@Controller('projects/:projectId/members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('projectId', ParseIntPipe) projectId: number) {
    return this.members.list(projectId, user.userId)
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Param('projectId', ParseIntPipe) projectId: number, @Body() dto: CreateProjectMemberDto) {
    return this.members.create(projectId, user.userId, dto)
  }

  @Patch(':userId')
  update(@CurrentUser() user: AuthUser, @Param('projectId', ParseIntPipe) projectId: number, @Param('userId', ParseIntPipe) userId: number, @Body() dto: UpdateProjectMemberDto) {
    return this.members.update(projectId, user.userId, userId, dto)
  }

  @Delete(':userId')
  remove(@CurrentUser() user: AuthUser, @Param('projectId', ParseIntPipe) projectId: number, @Param('userId', ParseIntPipe) userId: number) {
    return this.members.remove(projectId, user.userId, userId)
  }
}
