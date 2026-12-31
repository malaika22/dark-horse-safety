import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { NetSuiteCustomerMappingController } from './netsuite-customer-mapping.controller';
import { NetSuiteCustomerMappingService } from './netsuite-customer-mapping.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [NetSuiteCustomerMappingController],
  providers: [NetSuiteCustomerMappingService],
  exports: [NetSuiteCustomerMappingService],
})
export class NetSuiteCustomerMappingModule {}
