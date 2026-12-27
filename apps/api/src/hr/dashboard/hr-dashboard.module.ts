import { Module } from '@nestjs/common';
import { HrDashboardController } from './hr-dashboard.controller';
import { HrCockpitService } from './hr-cockpit.service';

@Module({
  controllers: [HrDashboardController],
  providers: [HrCockpitService],
})
export class HrDashboardModule {}
