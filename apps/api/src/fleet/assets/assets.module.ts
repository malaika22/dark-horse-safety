import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AssetRecordController } from './asset-record.controller';
import { AssetRecordService } from './asset-record.service';
import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';

@Module({
  imports: [PrismaModule],
  controllers: [AssetsController, AssetRecordController],
  providers: [AssetsService, AssetRecordService],
  exports: [AssetsService],
})
export class AssetsModule {}
