import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { AssetsModule } from '../../fleet/assets/assets.module';
import { RecordEventsModule } from '../../common/record-events.module';
import { EmployeeAccessController } from './employee-access.controller';
import { EmployeeAccessService } from './employee-access.service';
import { EmployeePhoneService } from './employee-phone.service';
import { EmployeeRecordService } from './employee-record.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';
import { RestrictedService } from './restricted.service';

@Module({
  imports: [AuthModule, AssetsModule, RecordEventsModule],
  controllers: [EmployeesController, EmployeeAccessController],
  providers: [EmployeesService, EmployeeRecordService, EmployeePhoneService, RestrictedService, EmployeeAccessService],
  exports: [EmployeesService, EmployeeAccessService],
})
export class EmployeesModule {}
