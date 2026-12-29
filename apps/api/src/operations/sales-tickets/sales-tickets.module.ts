import { Module } from '@nestjs/common';
import { JobFlowModule } from '../../crm/work-orders/job-flow.service';
import { SalesTicketsController } from './sales-tickets.controller';
import { SalesTicketsService } from './sales-tickets.service';

@Module({
  imports: [JobFlowModule],
  controllers: [SalesTicketsController],
  providers: [SalesTicketsService],
  exports: [SalesTicketsService],
})
export class SalesTicketsModule {}
