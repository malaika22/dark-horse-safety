import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { TechMessagesController } from './tech-messages.controller';
import { TechMessagesService } from './tech-messages.service';

@Module({ imports: [RecordEventsModule], controllers: [TechMessagesController], providers: [TechMessagesService] })
export class TechMessagesModule {}
