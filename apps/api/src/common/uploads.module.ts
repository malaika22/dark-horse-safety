import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { InlineUploadInterceptor } from './inline-upload.interceptor';
import { MediaController } from './media.controller';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './services/uploads.service';

@Global()
@Module({
  controllers: [UploadsController, MediaController],
  providers: [
    UploadsService,
    { provide: APP_INTERCEPTOR, useClass: InlineUploadInterceptor },
  ],
  exports: [UploadsService],
})
export class UploadsModule {}
