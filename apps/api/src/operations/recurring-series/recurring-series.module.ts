import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { WorkOrdersModule } from '../../crm/work-orders/work-orders.module';
import { RecurringSeriesController } from './recurring-series.controller';
import { RecurringSeriesService } from './recurring-series.service';

@Module({
  imports: [RecordEventsModule, WorkOrdersModule],
  controllers: [RecurringSeriesController],
  providers: [RecurringSeriesService],
})
export class RecurringSeriesModule {}
