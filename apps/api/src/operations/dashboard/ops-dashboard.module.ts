import { Module } from '@nestjs/common';
import { WorkOrdersModule } from '../../crm/work-orders/work-orders.module';
import { AssetsModule } from '../../fleet/assets/assets.module';
import { SafetyRecordsModule } from '../../safety/records/safety-records.module';
import { ReviewModule } from '../review/review.module';
import { OpsDashboardController } from './ops-dashboard.controller';
import { OpsDashboardService } from './ops-dashboard.service';

@Module({
  imports: [WorkOrdersModule, AssetsModule, SafetyRecordsModule, ReviewModule],
  controllers: [OpsDashboardController],
  providers: [OpsDashboardService],
})
export class OpsDashboardModule {}
