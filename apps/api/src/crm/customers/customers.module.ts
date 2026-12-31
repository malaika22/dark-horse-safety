import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { ExportService } from '../../common/services/export.service';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [CustomersController],
  providers: [CustomersService, ExportService, CodeGeneratorService],
  exports: [CustomersService],
})
export class CustomersModule {}
