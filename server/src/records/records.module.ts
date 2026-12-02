import { LedgerController } from './ledger.controller'
import { LedgerService } from './ledger.service'
import { Module } from '@nestjs/common'
import { RecordsController } from './records.controller'
import { RecordsService } from './records.service'
import { BuildRecordService } from './build-record.service'
import { ConstructionRecordService } from './construction-record.service'
import { RecordAccessService } from './record-access.service'
import { RecyclingRecordService } from './recycling-record.service'
import { RecyclingSyncService } from './recycling-sync.service'
import { TransportRecordService } from './transport-record.service'
import { ProjectsModule } from '../projects/projects.module'
import { StandardsModule } from '../standards/standards.module'

@Module({
  imports: [ProjectsModule, StandardsModule],
  controllers: [RecordsController, LedgerController],
  providers: [
    LedgerService,
    RecordsService,
    BuildRecordService,
    ConstructionRecordService,
    RecordAccessService,
    RecyclingRecordService,
    RecyclingSyncService,
    TransportRecordService,
  ],
  exports: [RecordsService, RecordAccessService],
})
export class RecordsModule {}