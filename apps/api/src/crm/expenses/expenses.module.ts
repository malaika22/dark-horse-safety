import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { ExportService } from '../../common/services/export.service';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [ExpensesController],
  providers: [ExpensesService, CodeGeneratorService, ExportService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
