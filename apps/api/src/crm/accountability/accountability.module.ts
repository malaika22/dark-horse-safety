import { Module } from '@nestjs/common';
import { MailService } from '../../auth/mail.service';
import { AccountabilityController } from './accountability.controller';
import { AccountabilityService } from './accountability.service';

@Module({
  controllers: [AccountabilityController],
  providers: [AccountabilityService, MailService],
})
export class AccountabilityModule {}
