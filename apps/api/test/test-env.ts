import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { parseEnv } from 'util';

type Env = Record<string, string | undefined>;

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const DATABASE_NAME = /^(dhs_reset_test|ci(_\w+)?)$/;
const OUTSIDE_SERVICE = /^(RESEND_|SMTP_|R2_|FIREBASE_)/;

/** The settings the API would end up with: ConfigModule fills in from these files whatever the shell left out. */
export function effectiveEnv(): Env {
  const api = join(__dirname, '..');
  const files = [join(api, '..', '..', '.env'), join(api, '.env')]
    .filter((file) => existsSync(file))
    .map((file) => parseEnv(readFileSync(file, 'utf8')));
  return Object.assign({}, ...files, process.env) as Env;
}

export function outsideServiceKeys(env: Env) {
  return Object.keys(env).filter(
    (key) => OUTSIDE_SERVICE.test(key) && env[key]?.trim(),
  );
}

/** Throws unless these settings can only reach a throwaway database on this machine. Names settings, never their values. */
export function assertSafeTestEnv(env: Env = effectiveEnv()) {
  const problems: string[] = [];
  for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
    let url: URL;
    try {
      url = new URL(env[key] ?? '');
    } catch {
      problems.push(`${key} is missing or not a URL`);
      continue;
    }
    if (!/^postgres(ql)?:$/.test(url.protocol))
      problems.push(`${key} is not a Postgres address`);
    // A `host` parameter overrides the host in the address.
    const overridden = [...url.searchParams.keys()].some((name) =>
      /^host/i.test(name),
    );
    if (!LOCAL_HOSTS.includes(url.hostname) || overridden)
      problems.push(`${key} does not point at this machine`);
    if (!DATABASE_NAME.test(url.pathname.slice(1)))
      problems.push(`${key} does not name a test database`);
  }
  if (env.LOAD_HANDOFF !== 'false')
    problems.push('LOAD_HANDOFF must be "false"');
  for (const key of outsideServiceKeys(env))
    problems.push(`${key} must be empty`);
  if (problems.length)
    throw new Error(`Refusing to run tests here: ${problems.join('; ')}.`);
}

/** The same check asked of the database itself, for a local port that leads somewhere else. */
export async function assertTestDatabase(prisma: {
  $queryRaw(sql: TemplateStringsArray): PromiseLike<unknown>;
}) {
  const [row] =
    (await prisma.$queryRaw`SELECT current_database()::text AS name`) as {
      name: string;
    }[];
  if (!DATABASE_NAME.test(row.name))
    throw new Error('Refusing to run tests here: not a test database.');
}

/** For tests that need the app but no database: nothing it could reach is left configured. */
export function useNoDatabase() {
  for (const key of outsideServiceKeys(effectiveEnv())) process.env[key] = '';
  process.env.DATABASE_URL = 'postgresql://none@127.0.0.1:1/none';
  process.env.DIRECT_URL = process.env.DATABASE_URL;
  process.env.LOAD_HANDOFF = 'false';
  // The server refuses to start without these two, and a clean checkout (the PR check) has no .env.
  process.env.JWT_SECRET = 'x'.repeat(32);
  process.env.ADMIN_EMAIL = 'qa-admin@qa.invalid';
}
