import { Module } from '@nestjs/common';
import { RecordEventsModule } from '../../common/record-events.module';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { FormRulesController } from './form-rules.controller';
import { FormRulesService } from './form-rules.service';

@Module({
  imports: [RecordEventsModule],
  controllers: [FormRulesController],
  providers: [FormRulesService, CodeGeneratorService],
})
export class FormRulesModule {}
