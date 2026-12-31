import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { ExportService } from '../../common/services/export.service';
import { SalesActivitiesModule } from '../sales-activities/sales-activities.module';
import { WorkOrdersModule } from '../work-orders/work-orders.module';
import { LocationsController } from './locations.controller';
import { LocationsService } from './locations.service';

@Module({
  imports: [RecordEventsModule, WorkOrdersModule, SalesActivitiesModule],
  controllers: [LocationsController],
  providers: [LocationsService, ExportService, CodeGeneratorService],
  exports: [LocationsService],
})
export class LocationsModule {}
