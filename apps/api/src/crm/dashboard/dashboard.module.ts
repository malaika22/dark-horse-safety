import { Module } from '@nestjs/common';
import { SalesActivitiesModule } from '../sales-activities/sales-activities.module';
import { WorkOrdersModule } from '../work-orders/work-orders.module';
import { AlertsModule } from '../../alerts/alerts.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [AlertsModule, SalesActivitiesModule, WorkOrdersModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
