import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { ExportService } from '../../common/services/export.service';
import { PriceListController } from './price-list.controller';
import { PriceListService } from './price-list.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [PriceListController],
  providers: [PriceListService, ExportService],
})
export class PriceListModule {}
