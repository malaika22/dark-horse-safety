import { Module } from '@nestjs/common';
import { SafetyRecordsController } from './safety-records.controller';
import { SafetyRecordsService } from './safety-records.service';
import { SafetyOpsService } from './safety-ops.service';
import { ReportsHubService } from './reports-hub.service';

@Module({
  controllers: [SafetyRecordsController],
  providers: [SafetyRecordsService, SafetyOpsService, ReportsHubService],
})
export class SafetyRecordsModule {}
