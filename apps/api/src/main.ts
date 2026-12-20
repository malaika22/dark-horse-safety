import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ensureMobileTesterData } from './mobile/mobile-tester-seed';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';
import { UploadsService } from './common/services/uploads.service';
import { formatValidationErrors } from './common/validators/validation.util';

function runHandoffScript(fileName: string) {
  return new Promise<void>((resolve) => {
    if (process.env.LOAD_HANDOFF === 'false') {
      resolve();
      return;
    }
    const script = [
      join(__dirname, '..', 'scripts', fileName),
      join(__dirname, '..', '..', 'scripts', fileName),
    ].find((file) => existsSync(file));
    if (!script) {
      console.warn(`${fileName} was not found`);
      resolve();
      return;
    }
    // The free Render instance has 512 MB; a smaller heap makes the loader collect garbage sooner.
    const child = spawn(process.execPath, ['--max-old-space-size=256', script], {
      cwd: join(script, '..', '..'),
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', (code) => {
      console.log(`${fileName} exited ${code}`);
      resolve();
    });
    child.on('error', (error) => {
      console.error(`${fileName} failed to start`, error);
      resolve();
    });
  });
}

async function bootstrap() {
  // Before the app starts: the safety screens read their photo ties once, at startup.
  await runHandoffScript('load-handoff-media-ties.cjs');
  // The loaders run before the API too: running beside it went over the instance's 512 MB and Render restarted it.
  await runHandoffScript('load-handoff.cjs');
  await runHandoffScript('load-handoff-links.cjs');
  // The client's supplement (v7.11) goes in as raw records, after the handoff it extends.
  await runHandoffScript('load-supplement.cjs');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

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

  const uploads = app.get(UploadsService);
  app.useStaticAssets(uploads.root(), {
    prefix: '/uploads/',
  });
  const templateImages = [
    join(process.cwd(), 'assets', 'form-templates'),
    join(__dirname, '..', '..', 'assets', 'form-templates'),
  ].find((dir) => existsSync(dir));
  if (templateImages) {
    app.useStaticAssets(templateImages, { prefix: '/form-templates/' });
  }

  app.useGlobalPipes(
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

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Dark Horse Safety API')
    .setDescription(
      'Admin auth APIs (email/password login, Google OAuth, password reset, invites) and CRM APIs (customers, contacts, locations, pricing/requirements/form/route rules, EOD reports, sales activities, quotes, saved views, lookups). Files are stored under UPLOADS_DIR and served at /uploads/*.',
    )
    .setVersion('1.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'access-token',
    )
    .addTag('health', 'Service health')
    .addTag('auth', 'Authentication & account flows')
    .addTag('crm-dashboard', 'CRM overview dashboard')
    .addTag('crm-customers', 'CRM customers / accounts')
    .addTag('crm-contacts', 'CRM contacts')
    .addTag('crm-locations', 'CRM locations / wells')
    .addTag('crm-pricing-rules', 'CRM pricing rules')
    .addTag('crm-requirements', 'CRM customer requirements')
    .addTag('crm-form-rules', 'CRM required form rules')
    .addTag('crm-route-rules', 'CRM route / GPS rules')
    .addTag('crm-eod-reports', 'CRM EOD reports')
    .addTag('crm-sales-activities', 'CRM sales activities')
    .addTag('crm-quotes', 'CRM quotes')
    .addTag('crm-saved-views', 'CRM saved list views')
    .addTag('crm-lookups', 'CRM form lookups / autocomplete')
    .addTag('crm-uploads', 'File uploads to local storage')
    .addTag('mobile-auth', 'Mobile app: verification codes, reset, session')
    .addTag('mobile-profile', 'Mobile app: profile, home, devices, on-call')
    .addTag('mobile-clock', 'Mobile app: clock, pause, GPS flags, sync')
    .addTag('mobile-jobs', 'Mobile app: jobs, closeout, sales ticket')
    .addTag('mobile-forms', 'Mobile app: safety forms, scope change')
    .addTag('mobile-time', 'Mobile app: timesheet, edits, time off')
    .addTag('mobile-notifications', 'Mobile app: notifications')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
    },
    customSiteTitle: 'Dark Horse Safety API Docs',
  });

  const port = Number(process.env.PORT ?? 3002);
  await app.listen(port, '0.0.0.0');
  console.log(`API running on http://0.0.0.0:${port}`);
  const tester = new PrismaClient();
  void ensureMobileTesterData(tester).finally(() => {
    void tester.$disconnect();
  });
  console.log(`Swagger docs: http://localhost:${port}/docs`);
  console.log(`Uploads dir: ${uploads.root()} (served at /uploads/)`);
}
void bootstrap();
