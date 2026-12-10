import { Module } from '@nestjs/common';
import { CompliancePacketsModule } from './packets/compliance-packets.module';
import { SafetyFormsModule } from './forms/safety-forms.module';
import { SafetyRecordsModule } from './records/safety-records.module';

@Module({
  imports: [SafetyFormsModule, SafetyRecordsModule, CompliancePacketsModule],
  exports: [SafetyFormsModule, SafetyRecordsModule],
})
export class SafetyModule {}
