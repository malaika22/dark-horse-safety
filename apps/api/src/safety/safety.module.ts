import { Module } from '@nestjs/common';
import { SafetyFormsModule } from './forms/safety-forms.module';
import { SafetyRecordsModule } from './records/safety-records.module';

@Module({
  imports: [SafetyFormsModule, SafetyRecordsModule],
  exports: [SafetyFormsModule, SafetyRecordsModule],
})
export class SafetyModule {}
