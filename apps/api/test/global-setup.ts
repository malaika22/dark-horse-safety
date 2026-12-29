import { PrismaClient } from '@prisma/client';
import { assertSafeTestEnv, effectiveEnv } from './test-env';
import { ensureQaUsers } from './test-users';

/** Once per run, before any test file: the test users, so files running side by side share one set of passwords. */
export default async function globalSetup() {
  if (process.env.QA_DB !== '1') {
    process.stdout.write(
      '\nDatabase tests skipped: no test database (set QA_DB=1, see apps/api/test/README.md)\n',
    );
    return;
  }
  assertSafeTestEnv();
  const prisma = new PrismaClient({
    datasourceUrl: effectiveEnv().DATABASE_URL,
  });
  try {
    await ensureQaUsers(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
