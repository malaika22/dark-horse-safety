import { Module } from '@nestjs/common';
import { JobFlowModule } from '../../crm/work-orders/job-flow.service';
import { CloseoutsController } from './closeouts.controller';
import { CloseoutsService } from './closeouts.service';
import { MobileSettingsLink } from '../../mobile/mobile-settings-link.service';

@Module({
  imports: [JobFlowModule],
  controllers: [CloseoutsController],
  providers: [CloseoutsService, MobileSettingsLink],
  exports: [CloseoutsService],
})
export class CloseoutsModule {}
