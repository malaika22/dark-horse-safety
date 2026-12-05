import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';
import { UploadsService } from './common/services/uploads.service';
import { formatValidationErrors } from './common/validators/validation.util';
import { PrismaService } from './prisma/prisma.service';

/** Fill an empty hosted database once the port is open, so a long seed cannot fail the health check. */
function scheduleMobileSeed(app: NestExpressApplication) {
  if (process.env.SEED_ON_BOOT === 'false') return;
  const candidates = [
    join(__dirname, '..', 'scripts', 'seed-if-empty.cjs'),
    join(__dirname, '..', '..', 'scripts', 'seed-if-empty.cjs'),
  ];
  const script = candidates.find((file) => existsSync(file));
  if (!script) {
    console.warn('seed-if-empty.cjs was not found; mobile test data was not checked');
    return;
  }
  void (async () => {
    try {
      const prisma = app.get(PrismaService);
      const emp = await prisma.employee.findUnique({ where: { code: 'EMP-4602' }, select: { id: true } });
      const [jobs, forms, cycles, edits] = await Promise.all([
        emp ? prisma.dispatchAssignment.count({ where: { employeeId: emp.id } }) : Promise.resolve(0),
        prisma.safetyForm.count({ where: { code: 'SF-MOBILE-JSA', status: 'ACTIVE' } }),
        prisma.payCycle.count(),
        emp ? prisma.timeEditRequest.count({ where: { employeeId: emp.id, status: 'PENDING' } }) : Promise.resolve(0),
      ]);
      if (emp && jobs >= 3 && forms > 0 && cycles > 0 && edits > 0) {
        console.log(`Mobile test data present (jobs=${jobs})`);
        return;
      }
      console.log(`Mobile test data missing (jobs=${jobs}, forms=${forms}, payCycles=${cycles}). Seeding.`);
    } catch (error) {
      console.error('Mobile fixture check failed; skipping seed.', error);
      return;
    }
    const child = spawn(process.execPath, [script], {
      cwd: join(script, '..', '..'),
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', (code) => console.log(`Mobile seed process exited ${code}`));
    child.on('error', (error) => console.error('Mobile seed process failed to start', error));
  })();
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Mobile requests can carry a photo or signature inline as base64.
  app.useBodyParser('json', { limit: '12mb' });
  app.useBodyParser('urlencoded', { limit: '12mb', extended: true });

  app.enableCors({
    origin: process.env.CORS_ORIGIN?.split(',') ?? ['http://localhost:3000'],
    credentials: true,
  });

  const uploads = app.get(UploadsService);
  app.useStaticAssets(uploads.root(), {
    prefix: '/uploads/',
  });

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

  const port = process.env.PORT ?? 3002;
  await app.listen(port);
  scheduleMobileSeed(app);
  console.log(`API running on http://localhost:${port}`);
  console.log(`Swagger docs: http://localhost:${port}/docs`);
  console.log(`Uploads dir: ${uploads.root()} (served at /uploads/)`);
}
void bootstrap();
