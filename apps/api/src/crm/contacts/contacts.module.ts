import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { ExportService } from '../../common/services/export.service';
import { SalesActivitiesModule } from '../sales-activities/sales-activities.module';
import { WorkOrdersModule } from '../work-orders/work-orders.module';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';

@Module({
  imports: [RecordEventsModule, WorkOrdersModule, SalesActivitiesModule],
  controllers: [ContactsController],
  providers: [ContactsService, ExportService, CodeGeneratorService],
  exports: [ContactsService],
})
export class ContactsModule {}
