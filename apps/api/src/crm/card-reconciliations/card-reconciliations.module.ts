import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  CardReconciliationsController,
  CustomerCardReconciliationsController,
} from './card-reconciliations.controller';
import { CardReconciliationsService } from './card-reconciliations.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [
    CardReconciliationsController,
    CustomerCardReconciliationsController,
  ],
  providers: [CardReconciliationsService, CodeGeneratorService],
  exports: [CardReconciliationsService],
})
export class CardReconciliationsModule {}
