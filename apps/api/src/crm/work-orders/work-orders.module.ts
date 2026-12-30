import { Module } from '@nestjs/common';
import { MailService } from '../../auth/mail.service';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { DispatchChecksModule } from '../../operations/dispatch/checks.service';
import { JobEditModule } from './job-edit.service';
import { ReadinessModule } from '../../fleet/readiness/readiness.module';
import { JobFlowModule } from './job-flow.service';
import { WorkOrdersController } from './work-orders.controller';
import { WorkOrdersService } from './work-orders.service';

@Module({
  imports: [RecordEventsModule, JobFlowModule, DispatchChecksModule, JobEditModule, ReadinessModule],
  controllers: [WorkOrdersController],
  providers: [WorkOrdersService, CodeGeneratorService, MailService],
  exports: [WorkOrdersService],
})
export class WorkOrdersModule {}
