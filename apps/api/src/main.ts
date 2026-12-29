import { existsSync } from 'fs';
import { join } from 'path';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { applyAppSetup } from './common/app-setup';
import { UploadsService } from './common/services/uploads.service';

/**
 * The data steps (scripts/run-data-steps.cjs): one read of the markers, then a child process only for a step that is
 * not done. A failure in there is logged and the server starts anyway.
 */
async function runDataSteps() {
  if (process.env.LOAD_HANDOFF === 'false') return;
  const fileName = 'run-data-steps.cjs';
  const script = [
    join(__dirname, '..', 'scripts', fileName),
    join(__dirname, '..', '..', 'scripts', fileName),
  ].find((file) => existsSync(file));
  if (!script) {
    console.warn(`${fileName} was not found`);
    return;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const runner = require(script) as { runDataSteps(): Promise<unknown> };
    await runner.runDataSteps();
  } catch (error) {
    console.error('Data steps could not run', error);
  }
}

async function bootstrap() {
  // Before the app starts: the safety screens read their photo ties once, at startup, and a loader running beside
  // the API went over the instance's 512 MB.
  await runDataSteps();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  applyAppSetup(app);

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

  const uploads = app.get(UploadsService);
  const port = Number(process.env.PORT ?? 3002);
  await app.listen(port, '0.0.0.0');
  console.log(`API running on http://0.0.0.0:${port}`);
  console.log(`Swagger docs: http://localhost:${port}/docs`);
  console.log(`Uploads dir: ${uploads.root()} (served at /uploads/)`);
}
void bootstrap();
