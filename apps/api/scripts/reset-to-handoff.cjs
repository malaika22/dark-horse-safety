/**
 * Empty the database except logins, so the next start loads only the client handoff.
 *
 *   node apps/api/scripts/reset-to-handoff.cjs                               # dry run: what would happen
 *   node apps/api/scripts/reset-to-handoff.cjs --apply --confirm=<db name>   # back up, then clear
 *   (restart the service: startup loads the whole handoff into the empty tables)
 *   node apps/api/scripts/reset-to-handoff.cjs --relink-users=<backup schema>  # after the reload
 *   node apps/api/scripts/reset-to-handoff.cjs --drop-backup=<backup schema>   # once you are happy
 *
 * The backup is a copy of every cleared table in a `backup_<date>` schema of the same database
 * (the Render shell cannot download a dump file). Kept: logins, roles, invites, saved views and the encrypted
 * restricted supplement (load-restricted-supplement.cjs), so it does not need reloading after a reset.
 */
const { PrismaClient } = require('@prisma/client');

const KEEP = ['_prisma_migrations', 'User', 'AccessRole', 'AccessUser', 'Invite', 'PasswordResetToken', 'MobileOtpCode', 'SavedView', 'RestrictedRecord'];
const FREE_PLAN_BYTES = 1024 ** 3; // Render free Postgres: 1 GB
const q = (name) => `"${name.replace(/"/g, '""')}"`;
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const mb = (bytes) => `${Math.round(Number(bytes) / 1024 ** 2)} MB`;

async function main() {
  const prisma = new PrismaClient();
  try {
    const [{ db, size }] = await prisma.$queryRaw`SELECT current_database() AS db, pg_database_size(current_database()) AS size`;
    const tables = (await prisma.$queryRaw`
      SELECT table_name AS name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`).map((row) => row.name);
    const clear = tables.filter((name) => !KEEP.includes(name));
    const backups = (await prisma.$queryRaw`
      SELECT nspname AS name FROM pg_namespace WHERE nspname LIKE 'backup_%' ORDER BY nspname`).map((row) => row.name);

    const drop = arg('drop-backup');
    if (drop) {
      if (!backups.includes(drop)) throw new Error(`No backup schema ${drop}. Backups: ${backups.join(', ') || 'none'}`);
      await prisma.$executeRawUnsafe(`DROP SCHEMA ${q(drop)} CASCADE`);
      console.log(`Dropped ${drop}.`);
      return;
    }

    const relink = arg('relink-users');
    if (relink) {
      if (!backups.includes(relink)) throw new Error(`No backup schema ${relink}.`);
      // Employee rows are rebuilt by the loader with the same codes; put each login back on its employee.
      const linked = await prisma.$executeRawUnsafe(`
        UPDATE "Employee" e SET "userId" = b."userId"
        FROM ${q(relink)}."Employee" b JOIN "User" u ON u.id = b."userId"
        WHERE b.code = e.code AND b."userId" IS NOT NULL AND e."userId" IS NULL`);
      console.log(`Logins linked back to employees: ${linked}.`);
      return;
    }

    // A kept table pointing at a cleared one would block the clear (or lose logins with CASCADE).
    const blocking = await prisma.$queryRawUnsafe(`
      SELECT f.relname AS from_table, t.relname AS to_table
      FROM pg_constraint c JOIN pg_class f ON f.oid = c.conrelid JOIN pg_class t ON t.oid = c.confrelid
      WHERE c.contype = 'f' AND f.relnamespace = 'public'::regnamespace
        AND f.relname = ANY($1) AND NOT (t.relname = ANY($1))`, KEEP);

    const counts = [];
    for (const name of clear) {
      const [{ n }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${q(name)}`);
      if (n) counts.push([name, n]);
    }
    const kept = [];
    for (const name of KEEP.filter((k) => tables.includes(k))) {
      const [{ n }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${q(name)}`);
      kept.push(`${name} ${n}`);
    }
    console.log(`Database ${db} · ${mb(size)} used of ${mb(FREE_PLAN_BYTES)} on the free plan`);
    console.log(`Kept: ${kept.join(' · ')}`);
    console.log(`Cleared: ${clear.length} tables, ${counts.reduce((s, [, n]) => s + n, 0)} rows`);
    for (const [name, n] of counts.sort((a, b) => b[1] - a[1])) console.log(`  ${name.padEnd(36)} ${n}`);
    if (backups.length) console.log(`Existing backups: ${backups.join(', ')}`);
    if (blocking.length) throw new Error(`Kept tables point at cleared ones: ${blocking.map((b) => `${b.from_table} -> ${b.to_table}`).join(', ')}`);

    if (!process.argv.includes('--apply')) {
      console.log('\nDry run, nothing changed. To clear: --apply --confirm=' + db);
      return;
    }
    if (arg('confirm') !== db) throw new Error(`Pass --confirm=${db} to clear this database.`);
    // The backup roughly doubles the data; stop before the free plan fills up mid-copy.
    if (Number(size) * 2 > FREE_PLAN_BYTES * 0.95) {
      throw new Error(`A backup needs about ${mb(size)} more and would fill the free plan. Drop an old backup first.`);
    }

    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const schema = `backup_${stamp}`;
    console.log(`\nBacking up ${clear.length} tables to ${schema} ...`);
    await prisma.$executeRawUnsafe(`CREATE SCHEMA ${q(schema)}`);
    for (const name of clear) await prisma.$executeRawUnsafe(`CREATE TABLE ${q(schema)}.${q(name)} AS TABLE public.${q(name)}`);
    for (const [name, n] of counts) {
      const [{ copied }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS copied FROM ${q(schema)}.${q(name)}`);
      if (copied !== n) throw new Error(`Backup of ${name} has ${copied} rows, expected ${n}. Nothing was cleared.`);
    }

    console.log('Clearing ...');
    // One statement: every table that references a cleared table is in the list, so no CASCADE is needed.
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${clear.map((name) => `public.${q(name)}`).join(', ')} RESTART IDENTITY`);
    console.log(`Done. Restart the service to load the handoff, then run --relink-users=${schema}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
