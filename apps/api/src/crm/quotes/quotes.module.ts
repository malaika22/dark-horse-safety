import { Module } from '@nestjs/common';
import { MailService } from '../../auth/mail.service';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { ExportService } from '../../common/services/export.service';
import { RecordEventsModule } from '../../common/record-events.module';
import { JobFlowModule } from '../work-orders/job-flow.service';
import { WorkOrdersModule } from '../work-orders/work-orders.module';
import { QuoteLinkService } from './quote-link.service';
import { QuoteScheduleService } from './quote-schedule.service';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';

@Module({
  imports: [WorkOrdersModule, JobFlowModule, RecordEventsModule],
  controllers: [QuotesController],
  providers: [QuotesService, QuoteScheduleService, QuoteLinkService, ExportService, CodeGeneratorService, MailService],
  exports: [QuotesService],
})
export class QuotesModule {}
