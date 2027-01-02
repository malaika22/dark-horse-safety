import { Module } from '@nestjs/common';
import { MailService } from '../auth/mail.service';
import { OfficeAlertsService } from './office-alerts.service';

@Module({ providers: [OfficeAlertsService, MailService], exports: [OfficeAlertsService] })
export class AlertsModule {}
