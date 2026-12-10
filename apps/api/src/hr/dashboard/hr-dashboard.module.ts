import { Module } from '@nestjs/common';
import { HrDashboardController } from './hr-dashboard.controller';
import { HrCockpitService } from './hr-cockpit.service';
import { HrDashboardService } from './hr-dashboard.service';

@Module({
  controllers: [HrDashboardController],
  providers: [HrDashboardService, HrCockpitService],
  exports: [HrDashboardService],
})
export class HrDashboardModule {}
