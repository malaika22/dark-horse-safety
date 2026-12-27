import { Module } from '@nestjs/common';
import { CloseoutsController } from './closeouts.controller';
import { CloseoutsService } from './closeouts.service';
import { MobileSettingsLink } from '../../mobile/mobile-settings-link.service';

@Module({
  controllers: [CloseoutsController],
  providers: [CloseoutsService, MobileSettingsLink],
  exports: [CloseoutsService],
})
export class CloseoutsModule {}
