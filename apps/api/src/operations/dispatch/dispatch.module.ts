import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { DispatchChecksModule } from './checks.service';
import { DispatchController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';
import { DispatchPositions } from './positions.service';

@Module({
  imports: [RecordEventsModule, DispatchChecksModule],
  controllers: [DispatchController],
  providers: [DispatchService, DispatchPositions],
  exports: [DispatchService],
})
export class DispatchModule {}
