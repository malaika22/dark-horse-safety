import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../common/record-events.module';
import { JobFlowModule } from '../crm/work-orders/job-flow.service';
import { FormReviewService } from './form-review.service';
import { FormsController } from './forms.controller';
import { FormsService } from './forms.service';

@Module({
  imports: [JobFlowModule, RecordEventsModule],
  controllers: [FormsController],
  providers: [FormsService, FormReviewService],
  exports: [FormReviewService],
})
export class FormsModule {}
