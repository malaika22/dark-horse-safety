import { Module } from '@nestjs/common';
import { CompliancePacketsController } from './compliance-packets.controller';
import { CompliancePacketsService } from './compliance-packets.service';

@Module({
  controllers: [CompliancePacketsController],
  providers: [CompliancePacketsService],
})
export class CompliancePacketsModule {}
