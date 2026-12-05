import { Module } from '@nestjs/common';
import { SafetyRecordsController } from './safety-records.controller';
import { SafetyRecordsService } from './safety-records.service';
import { SafetyOpsService } from './safety-ops.service';
import { ReportsHubService } from './reports-hub.service';
import { SafetyLiveSync } from './safety-live.sync';

@Module({
  controllers: [SafetyRecordsController],
  providers: [SafetyRecordsService, SafetyOpsService, ReportsHubService, SafetyLiveSync],
})
export class SafetyRecordsModule {}
