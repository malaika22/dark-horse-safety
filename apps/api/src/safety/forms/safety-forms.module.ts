import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { SafetyFormsController } from './safety-forms.controller';
import { SafetyFormsService } from './safety-forms.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [SafetyFormsController],
  providers: [SafetyFormsService],
  exports: [SafetyFormsService],
})
export class SafetyFormsModule {}
