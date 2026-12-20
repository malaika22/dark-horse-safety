import { Module } from '@nestjs/common';
import { MailService } from '../../auth/mail.service';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { AccountabilityController } from './accountability.controller';
import { AccountabilityService } from './accountability.service';

@Module({
  controllers: [AccountabilityController],
  providers: [AccountabilityService, MailService, CodeGeneratorService],
})
export class AccountabilityModule {}
