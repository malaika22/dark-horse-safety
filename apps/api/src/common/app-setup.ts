import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ApiExceptionFilter } from './filters/api-exception.filter';
import { NoNulPipe } from './pipes/no-nul.pipe';
import { UploadsService } from './services/uploads.service';
import { formatValidationErrors } from './validators/validation.util';

/** What every request and response goes through. Shared by main.ts and the tests, so both run the same app. */
export function applyAppSetup(app: NestExpressApplication) {
  // Mobile requests can carry a photo or signature inline as base64.
  app.useBodyParser('json', { limit: '12mb' });
  app.useBodyParser('urlencoded', { limit: '12mb', extended: true });

  app.enableCors({
    // Echo the browser's Origin. A fixed allow-list was leaving
    // Access-Control-Allow-Origin off the response, so every dashboard call
    // failed in the browser before login could run.
    origin: true,
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  });

  app.useStaticAssets(app.get(UploadsService).root(), {
    prefix: '/uploads/',
  });

  app.useGlobalPipes(
    new NoNulPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: false,
      exceptionFactory: (errors) =>
        new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: formatValidationErrors(errors),
        }),
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
}
