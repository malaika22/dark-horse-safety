import { Module } from '@nestjs/common';
import { ExportService } from '../../common/services/export.service';
import { ReviewController } from './review.controller';
import { ReviewService } from './review.service';

@Module({ controllers: [ReviewController], providers: [ReviewService, ExportService], exports: [ReviewService] })
export class ReviewModule {}
