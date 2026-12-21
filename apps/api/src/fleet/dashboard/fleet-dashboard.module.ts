import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AssetsModule } from '../assets/assets.module';
import { CalibrationModule } from '../calibration/calibration.module';
import { CustomerOwnedModule } from '../customer-owned/customer-owned.module';
import { InspectionsModule } from '../inspections/inspections.module';
import { RepairRequestsModule } from '../repair-requests/repair-requests.module';
import { TrucksModule } from '../trucks/trucks.module';
import { FleetDashboardController } from './fleet-dashboard.controller';
import { FleetDashboardService } from './fleet-dashboard.service';

@Module({
  imports: [
    PrismaModule,
    AssetsModule,
    RepairRequestsModule,
    CalibrationModule,
    InspectionsModule,
    CustomerOwnedModule,
    TrucksModule,
  ],
  controllers: [FleetDashboardController],
  providers: [FleetDashboardService],
  exports: [FleetDashboardService],
})
export class FleetDashboardModule {}
