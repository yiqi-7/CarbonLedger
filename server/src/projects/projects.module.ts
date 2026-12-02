import { Module } from '@nestjs/common'
import { ProjectsController } from './projects.controller'
import { ProjectsService } from './projects.service'
import { LegacyConfigService } from './legacy-config.service'
import { AuditModule } from '../audit/audit.module'
import { MembersController } from './members.controller'
import { MembersService } from './members.service'

@Module({
  imports: [AuditModule],
  controllers: [ProjectsController, MembersController],
  providers: [ProjectsService, LegacyConfigService, MembersService],
  exports: [ProjectsService, LegacyConfigService],
})
export class ProjectsModule {}