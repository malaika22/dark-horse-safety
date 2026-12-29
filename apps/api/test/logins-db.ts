import { Prisma } from '@prisma/client';

export type Row = Record<string, unknown>;
type Args = {
  where?: Row;
  data?: Row;
  select?: Row;
  orderBy?: Row | Row[];
  skip?: number;
  take?: number;
};

export const TABLES = [
  'user',
  'employee',
  'mobileOtpCode',
  'mobileDevice',
  'fieldDevice',
  'passwordResetToken',
  'invite',
  'recordEvent',
  'handoffRecord',
] as const;
type Table = (typeof TABLES)[number];
export type Rows = Record<Table, Row[]>;

const isDate = (value: unknown): value is Date => value instanceof Date;

/** The tables behind a login, in memory, with the few Prisma filters the services on them use. */
export function loginsDb() {
  const db = { rows: emptyRows() };

  const profile = (user: Row) =>
    db.rows.employee.find((e) => e.userId === user.id) ?? null;

  function matches(row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, want]) => {
      if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
      if (key === 'AND') return (want as Row[]).every((w) => matches(row, w));
      if (key === 'NOT') return !matches(row, want as Row);
      if (key === 'employeeProfile') {
        const { is } = want as { is: Row | null };
        const has = profile(row);
        return is ? !!has && matches(has, is) : !has;
      }
      return holds(row[key] ?? null, want);
    });
  }

  let made = 0;
  function table(name: Table) {
    const pick = (row: Row, select?: Row): Row =>
      select
        ? Object.fromEntries(
            Object.entries(select).map(([key, want]) => {
              if (key !== 'employeeProfile') return [key, row[key] ?? null];
              const has = profile(row);
              return [key, has && pick(has, (want as { select: Row }).select)];
            }),
          )
        : { ...row };
    const all = ({ where, select, orderBy, skip = 0, take }: Args = {}) => {
      const found = db.rows[name].filter((row) => matches(row, where));
      // Rows are added oldest first, and every list asks for the newest first.
      if (orderBy) found.reverse();
      return found
        .slice(skip, skip + (take ?? found.length))
        .map((row) => pick(row, select));
    };
    const change = ({ where, data }: Args) => {
      const found = db.rows[name].filter((row) => matches(row, where));
      for (const row of found) Object.assign(row, data);
      return found;
    };
    return {
      findUnique: (args: Args) => Promise.resolve(all(args)[0] ?? null),
      findFirst: (args: Args) => Promise.resolve(all(args)[0] ?? null),
      findMany: (args: Args) => Promise.resolve(all(args)),
      count: (args: Args) => Promise.resolve(all(args).length),
      updateMany: (args: Args) =>
        Promise.resolve({ count: change(args).length }),
      update: (args: Args) => {
        const [row] = change(args);
        return row
          ? Promise.resolve({ ...row })
          : Promise.reject(
              new Prisma.PrismaClientKnownRequestError('gone', {
                code: 'P2025',
                clientVersion: 'x',
              }),
            );
      },
      create: ({ data }: Args) => {
        const row = { id: `new${++made}`, createdAt: new Date(), ...data };
        db.rows[name].push(row);
        return Promise.resolve({ ...row });
      },
    };
  }

  const prisma = {
    ...(Object.fromEntries(TABLES.map((name) => [name, table(name)])) as Record<
      Table,
      ReturnType<typeof table>
    >),
    $queryRaw: () => Promise.resolve([] as unknown[]),
    /** Puts everything back when the work fails, as the database does. */
    $transaction: async (work: unknown): Promise<unknown> => {
      if (typeof work !== 'function') return Promise.all(work as unknown[]);
      const before = Object.fromEntries(
        TABLES.map((name) => [name, db.rows[name].map((row) => ({ ...row }))]),
      ) as Rows;
      try {
        return await (work as (tx: unknown) => Promise<unknown>)(prisma);
      } catch (error) {
        db.rows = before;
        throw error;
      }
    },
  };
  return Object.assign(db, { prisma });
}

export const emptyRows = () =>
  Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Rows;

function holds(has: unknown, want: unknown): boolean {
  if (want === undefined) return true;
  if (want === null || typeof want !== 'object') return has === want;
  const test = want as Row;
  if ('path' in test)
    return (has as Row | null)?.[(test.path as string[])[0]] === test.equals;
  if ('in' in test) return (test.in as unknown[]).includes(has);
  if ('not' in test) return has !== test.not;
  if ('contains' in test)
    return (
      typeof has === 'string' &&
      has.toLowerCase().includes((test.contains as string).toLowerCase())
    );
  if ('gt' in test) return isDate(has) && has > (test.gt as Date);
  if ('lt' in test) return isDate(has) && has < (test.lt as Date);
  if ('lte' in test) return isDate(has) && has <= (test.lte as Date);
  return (
    (has as string | null)?.toLowerCase() ===
    (test.equals as string).toLowerCase()
  );
}
