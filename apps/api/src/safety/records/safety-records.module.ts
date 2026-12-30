import { Module } from '@nestjs/common';
import { SafetyRecordsController } from './safety-records.controller';
import { SafetyRecordsService } from './safety-records.service';
import { SafetyOpsService } from './safety-ops.service';
import { ReportsHubService } from './reports-hub.service';
import { SafetyLiveSync } from './safety-live.sync';
import { JsaDetailsService } from './jsa-details';
import { BbsDetailsService } from './bbs-details';
import { FiledFormsService } from './filed-forms';

@Module({
  controllers: [SafetyRecordsController],
  providers: [SafetyRecordsService, SafetyOpsService, ReportsHubService, SafetyLiveSync, JsaDetailsService, BbsDetailsService, FiledFormsService],
  exports: [SafetyOpsService],
})
export class SafetyRecordsModule {}
