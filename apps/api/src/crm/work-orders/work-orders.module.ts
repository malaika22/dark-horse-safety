import { Module } from '@nestjs/common';
import { MailService } from '../../auth/mail.service';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { WorkOrdersController } from './work-orders.controller';
import { WorkOrdersService } from './work-orders.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [WorkOrdersController],
  providers: [WorkOrdersService, CodeGeneratorService, MailService],
  exports: [WorkOrdersService],
})
export class WorkOrdersModule {}
