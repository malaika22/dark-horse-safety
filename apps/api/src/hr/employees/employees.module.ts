import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { AssetsModule } from '../../fleet/assets/assets.module';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({
  imports: [AuthModule, AssetsModule],
  controllers: [EmployeesController],
  providers: [EmployeesService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
