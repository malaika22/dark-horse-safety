import { Module } from '@nestjs/common';
import { SalesActivitiesModule } from '../sales-activities/sales-activities.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [SalesActivitiesModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
