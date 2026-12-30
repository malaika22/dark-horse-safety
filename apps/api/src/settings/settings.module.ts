import { Module } from '@nestjs/common';
import { EmployeesModule } from '../hr/employees/employees.module';
import { LoginsController } from './logins.controller';
import { LoginsService } from './logins.service';
import { OverrideLogService } from './override-log.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [EmployeesModule],
  controllers: [LoginsController, SettingsController],
  providers: [LoginsService, OverrideLogService, SettingsService],
})
export class SettingsModule {}
