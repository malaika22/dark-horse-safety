import { Module } from '@nestjs/common';
import { NetSuiteCustomerMappingModule } from '../netsuite-customer-mapping/netsuite-customer-mapping.module';
import { SalesActivitiesModule } from '../sales-activities/sales-activities.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [NetSuiteCustomerMappingModule, SalesActivitiesModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
