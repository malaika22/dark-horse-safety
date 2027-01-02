import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ReadinessModule } from '../readiness/readiness.module';
import { EquipmentRulesController } from './equipment-rules.controller';
import { EquipmentRulesService } from './equipment-rules.service';

@Module({
  imports: [PrismaModule, ReadinessModule],
  controllers: [EquipmentRulesController],
  providers: [EquipmentRulesService],
  exports: [EquipmentRulesService],
})
export class EquipmentRulesModule {}
