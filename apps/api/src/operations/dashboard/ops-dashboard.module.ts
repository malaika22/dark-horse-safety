import { Module } from '@nestjs/common';
import { OpsDashboardController } from './ops-dashboard.controller';
import { OpsCockpitService } from './ops-cockpit.service';
import { OpsDashboardService } from './ops-dashboard.service';

@Module({
  controllers: [OpsDashboardController],
  providers: [OpsDashboardService, OpsCockpitService],
  exports: [OpsDashboardService],
})
export class OpsDashboardModule {}
