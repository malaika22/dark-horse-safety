import { tmpdir } from 'os';
import { join } from 'path';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module';
import { applyAppSetup } from '../src/common/app-setup';
import { PrismaService } from '../src/prisma/prisma.service';
import { assertSafeTestEnv, assertTestDatabase } from './test-env';

/**
 * At start, services clean up old sample rows, link technicians to employees and create fleet tables.
 * Tests must not touch rows they did not make, so those start-up steps (and the cron jobs) are left out.
 */
export function skipStartupSteps(app: NestExpressApplication) {
  for (const module of app.get(ModulesContainer).values())
    for (const { instance } of module.providers.values()) {
      const provider = instance as { onModuleInit?: unknown } | null;
      if (provider?.onModuleInit) provider.onModuleInit = undefined;
    }
}

/** The app as main.ts builds it, on a free local port. Call useNoDatabase() first, or use createDatabaseTestApp(). */
export async function createTestApp() {
  process.env.UPLOADS_DIR = join(tmpdir(), 'dhs-test-uploads');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error'],
    abortOnError: false,
  });
  applyAppSetup(app);
  skipStartupSteps(app);
  // One local port for the whole file, instead of a new one for each request.
  await app.listen(0, '127.0.0.1');
  return app;
}

/** `describe` for tests that need the database; global-setup.ts says when they are skipped. */
export const describeWithDatabase =
  process.env.QA_DB === '1' ? describe : describe.skip;

/** The app on the test database. Refuses any other. */
export async function createDatabaseTestApp() {
  assertSafeTestEnv();
  const app = await createTestApp();
  await assertTestDatabase(app.get(PrismaService));
  return app;
}
