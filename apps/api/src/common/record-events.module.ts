import { Module } from '@nestjs/common';
import { RecordEventsController } from './record-events.controller';
import { RecordEventsService } from './services/record-events.service';

@Module({
  controllers: [RecordEventsController],
  providers: [RecordEventsService],
  exports: [RecordEventsService],
})
export class RecordEventsModule {}
