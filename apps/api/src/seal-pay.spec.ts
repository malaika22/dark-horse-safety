import { randomBytes } from 'crypto';
import { decryptRow } from './hr/employees/restricted.service';

type Json = Record<string, unknown>;
type Sealed = {
  dataset: string;
  recordKey: string;
  keyId: string;
  personKey: string | null;
  iv: Uint8Array;
  tag: Uint8Array;
  data: Uint8Array;
};
type Target = {
  dataset: string;
  object: string | null;
  fields: string[];
  person?: string | null;
};
type Person = {
  id: string;
  code: string;
  displayName: string | null;
  payRate: string | null;
  payHistory: unknown;
};
type State = {
  handoff: { dataset: string; recordKey: string; payload: Json }[];
  cycles: { code: string; totalAmount: string | null }[];
  employees: Person[];
  sealed: Sealed[];
};
type Source = {
  dataset: string;
  key: string;
  personKey: string | null;
  value: Json;
};
type Counts = {
  plainBefore: number;
  sealed?: number;
  stripped?: number;
  fromFiles?: number;
  plainLeft: number;
};
type Step = {
  run(options: {
    db: unknown;
    env: Record<string, string | undefined>;
    log: (line: string) => void;
    files: (datasets: string[]) => Source[];
  }): Promise<Counts>;
  Stop: new (message: string) => Error;
  TARGETS: Target[];
  PAY: string;
  EDITS: string;
  COLUMN_COPY: string;
  employeePay(row: Person): Record<string, string>;
  safeMessage(error: unknown): string;
};
const step = jest.requireActual<Step>('../scripts/seal-pay.cjs');
const helper = jest.requireActual<{
  seal(
    key: Buffer,
    recordKey: string,
    value: Json,
    dataset?: string,
  ): Pick<Sealed, 'iv' | 'tag' | 'data'>;
}>('../scripts/v8-steps/pay-amounts.cjs');
const { trimPayload } = jest.requireActual<{
  trimPayload: (dataset: string, payload: Json) => Json;
}>('../scripts/handoff-trim.cjs');

// Made-up values a log line or an error must never show.
const AMOUNTS = /7654\.32|81\.25|4321\.09|991\.5|33\.75|66\.5/;
const NAMES = /ZZTEST|QQPERSON/;
const PAY_KEYS = [
  'gross_pay',
  'regular_pay',
  'overtime_pay',
  'pto_pay',
  'unclassified_pay',
  'other_pay',
];

const order = (n: number) => ({
  dataset: 'work_order',
  recordKey: `S${String(n).padStart(4, '0')}`,
  payload: {
    wo_number: `W${n}`,
    payroll_summary: {
      matched: true,
      checks_matched: 2,
      regular_hours: 40,
      gross_pay: 7654.32 + n,
      regular_pay: 4321.09,
      overtime_pay: 0,
      pto_pay: 0,
      unclassified_pay: 0,
      other_pay: 0,
    },
  },
});
const seed = (orders = 3): State => ({
  handoff: [
    ...Array.from({ length: orders }, (_, i) => order(i + 1)),
    {
      dataset: 'payroll_check',
      recordKey: 'ZZTEST, QQPERSON|2026-10-09|0',
      payload: {
        employee_name: 'ZZTEST, QQPERSON',
        check_date: '2026-10-09',
        regular_hours: 80,
        gross_pay: 991.5,
        regular_pay: 991.5,
        overtime_pay: 0,
        pto_pay: 0,
        unclassified_pay: 0,
        other_pay: 0,
      },
    },
    {
      dataset: 'supp_pay_cycles',
      recordKey: 'cycles.csv|2',
      payload: { code: '2026-20', totalHours: 5 },
    },
  ],
  cycles: [
    { code: '2026-20', totalAmount: '81.25' },
    { code: '2099-01', totalAmount: null },
  ],
  employees: [
    {
      id: 'e1',
      code: 'PAY-1',
      displayName: 'ZZTEST, QQPERSON',
      payRate: '33.75',
      payHistory: [],
    },
    {
      id: 'e2',
      code: 'EMP-2',
      displayName: null,
      payRate: null,
      payHistory: [
        { id: 'h1', date: '2026-01-02', by: 'Admin', from: 1, to: 2 },
      ],
    },
    {
      id: 'e3',
      code: 'EMP-3',
      displayName: null,
      payRate: null,
      payHistory: [],
    },
  ],
  sealed: [],
});

const holder = (target: Target, payload: Json) =>
  (target.object ? payload[target.object] : payload) as Json | undefined;
const hasPay = (target: Target, payload: Json) =>
  target.fields.some((field) => holder(target, payload)?.[field] !== undefined);

/**
 * The step's database in memory. A transaction works on a copy that replaces the state only when it ends well, as
 * a real one does. `faults` break it on purpose.
 */
function memoryDb(
  start: State,
  faults: {
    crashAtTransaction?: number;
    damage?: (row: Sealed) => Sealed;
    limitBytes?: number;
  } = {},
) {
  let state = structuredClone(start);
  const counters = { transactions: 0, writes: 0, vacuumed: [] as string[] };
  const on = (s: State) => ({
    sealed: (dataset: string, keys: string[]) =>
      Promise.resolve(
        s.sealed.filter(
          (row) => row.dataset === dataset && keys.includes(row.recordKey),
        ),
      ),
    createSealed: (rows: Sealed[]) => {
      counters.writes += rows.length;
      s.sealed.push(...rows.map((row) => faults.damage?.(row) ?? row));
      return Promise.resolve();
    },
    putSealed: (row: Sealed, exists: boolean) => {
      counters.writes += 1;
      if (exists)
        s.sealed = s.sealed.filter(
          (old) =>
            !(old.dataset === row.dataset && old.recordKey === row.recordKey),
        );
      s.sealed.push(faults.damage?.(row) ?? row);
      return Promise.resolve();
    },
    lockPlain: (target: Target, after: string, limit: number) =>
      Promise.resolve(
        s.handoff
          .filter(
            (row) =>
              row.dataset === target.dataset &&
              row.recordKey > after &&
              hasPay(target, row.payload),
          )
          .sort((a, b) => a.recordKey.localeCompare(b.recordKey))
          .slice(0, limit)
          .map((row) => ({
            recordKey: row.recordKey,
            personKey: target.person
              ? (row.payload[target.person] as string)
              : null,
            plain: Object.fromEntries(
              target.fields
                .filter(
                  (field) => holder(target, row.payload)?.[field] !== undefined,
                )
                .map((field) => [field, holder(target, row.payload)?.[field]]),
            ),
          })),
      ),
    stripPlain: (target: Target, keys: string[]) => {
      const rows = s.handoff.filter(
        (row) => row.dataset === target.dataset && keys.includes(row.recordKey),
      );
      for (const row of rows)
        for (const field of target.fields)
          delete holder(target, row.payload)?.[field];
      counters.writes += rows.length;
      return Promise.resolve(rows.length);
    },
    lockCycles: (limit: number) =>
      Promise.resolve(
        s.cycles
          .filter((cycle) => cycle.totalAmount != null)
          .slice(0, limit)
          .map((cycle) => ({
            code: cycle.code,
            amount: cycle.totalAmount,
            recordKey:
              s.handoff.find(
                (row) =>
                  row.dataset === 'supp_pay_cycles' &&
                  row.payload.code === cycle.code,
              )?.recordKey ?? null,
          })),
      ),
    stripCycles: (codes: string[]) => {
      const rows = s.cycles.filter(
        (cycle) => codes.includes(cycle.code) && cycle.totalAmount != null,
      );
      for (const row of rows) row.totalAmount = null;
      counters.writes += rows.length;
      return Promise.resolve(rows.length);
    },
    lockEmployees: (limit: number) =>
      Promise.resolve(
        s.employees
          .filter((row) => Object.keys(step.employeePay(row)).length)
          .slice(0, limit),
      ),
    stripEmployees: (ids: string[]) => {
      const rows = s.employees.filter((row) => ids.includes(row.id));
      for (const row of rows) {
        row.payRate = null;
        row.payHistory = (row.payHistory as Json[]).map((h) => ({
          id: h.id,
          date: h.date,
          by: h.by,
          label: 'Pay rate changed',
        }));
      }
      counters.writes += rows.length;
      return Promise.resolve(rows.length);
    },
  });
  const db = {
    ...on(state),
    transaction: async <T>(work: (tx: ReturnType<typeof on>) => Promise<T>) => {
      counters.transactions += 1;
      if (counters.transactions === faults.crashAtTransaction)
        throw Object.assign(new Error('lost at db.example.com 7654.32'), {
          code: 'P1017',
        });
      const copy = structuredClone(state);
      const result = await work(on(copy));
      state = copy;
      return result;
    },
    keyGroups: () => {
      const groups = new Map<string, number>();
      for (const row of state.sealed)
        groups.set(row.keyId, (groups.get(row.keyId) ?? 0) + 1);
      return Promise.resolve([...groups].map(([keyId, n]) => ({ keyId, n })));
    },
    sampleSealed: () => Promise.resolve(state.sealed.slice(0, 5)),
    plainCounts: () => {
      const rows: Record<string, number> = {};
      for (const target of step.TARGETS)
        rows[`HandoffRecord ${target.dataset}`] = state.handoff.filter(
          (row) =>
            row.dataset === target.dataset && hasPay(target, row.payload),
        ).length;
      rows['PayCycle.totalAmount'] = state.cycles.filter(
        (cycle) => cycle.totalAmount != null,
      ).length;
      rows['Employee pay'] = state.employees.filter(
        (row) => Object.keys(step.employeePay(row)).length,
      ).length;
      return Promise.resolve({
        rows,
        rewriteBytes: 1000,
        databaseBytes: 900,
        limitBytes: faults.limitBytes ?? 0,
      });
    },
    unsealedKeys: (dataset: string) => {
      const target = step.TARGETS.find((t) => t.dataset === dataset)!;
      return Promise.resolve(
        state.handoff
          .filter(
            (row) =>
              row.dataset === dataset &&
              !hasPay(target, row.payload) &&
              !state.sealed.some(
                (sealed) =>
                  sealed.dataset === step.PAY &&
                  sealed.recordKey === `${dataset}|${row.recordKey}`,
              ),
          )
          .map((row) => row.recordKey),
      );
    },
    vacuum: (table: string) => {
      counters.vacuumed.push(table);
      return Promise.resolve();
    },
  };
  // The methods outside a transaction read the current state.
  return { db, counters, state: () => state };
}

const key = randomBytes(32);
const env = { RESTRICTED_DATA_KEY: key.toString('base64') };
const noFiles = () => [] as Source[];
const said: string[] = [];
const log = (line: string) => void said.push(line);
const run = (
  bench: ReturnType<typeof memoryDb>,
  more: Partial<Parameters<Step['run']>[0]> = {},
) => step.run({ db: bench.db, env, log, files: noFiles, ...more });
/** A failed run's message, as the script prints it. */
const stopped = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).not.toBeNull();
  const message = step.safeMessage(error);
  said.push(message);
  return { error, message };
};
/** Every sealed row, opened with the server's own reader (restricted.service.ts). */
const opened = (state: State, withKey = key) =>
  Object.fromEntries(
    state.sealed.map((row) => [
      `${row.dataset} ${row.recordKey}`,
      decryptRow(withKey, row),
    ]),
  );
const payLeft = (state: State) =>
  JSON.stringify([state.handoff, state.cycles, state.employees]).match(
    /gross_pay|regular_pay|overtime_pay|pto_pay|unclassified_pay|other_pay|"from"|"to"|81\.25|33\.75/g,
  );

describe('pay sealing step', () => {
  it('seals, opens, compares and only then strips, and keeps everything that is not pay', async () => {
    const bench = memoryDb(seed());
    const counts = await run(bench);
    const after = bench.state();

    expect(counts).toMatchObject({
      plainBefore: 7,
      sealed: 7,
      stripped: 7,
      plainLeft: 0,
    });
    expect(payLeft(after)).toBeNull();
    expect(after.handoff[0].payload).toEqual({
      wo_number: 'W1',
      payroll_summary: { matched: true, checks_matched: 2, regular_hours: 40 },
    });
    expect(after.handoff[3].payload).toEqual({
      employee_name: 'ZZTEST, QQPERSON',
      check_date: '2026-10-09',
      regular_hours: 80,
    });
    expect(after.employees[1].payHistory).toEqual([
      { id: 'h1', date: '2026-01-02', by: 'Admin', label: 'Pay rate changed' },
    ]);

    // What the server's reader gets back is what was plain.
    const before = seed();
    const sealed = opened(after);
    expect(sealed[`${step.PAY} work_order|S0002`]).toEqual(
      Object.fromEntries(
        PAY_KEYS.map((field) => [
          field,
          (before.handoff[1].payload.payroll_summary as Json)[field],
        ]),
      ),
    );
    expect(
      sealed[`${step.PAY} payroll_check|ZZTEST, QQPERSON|2026-10-09|0`],
    ).toMatchObject({ gross_pay: 991.5 });
    expect(sealed[`${step.PAY} supp_pay_cycles|cycles.csv|2`]).toEqual({
      totalAmount: 81.25,
    });
    expect(sealed[`${step.EDITS} PAY-1`]).toEqual({
      pay_rate_from_checks: '33.75',
    });
    expect(sealed[`${step.EDITS} EMP-2`]).toEqual({
      pay_history_amounts: JSON.stringify(before.employees[1].payHistory),
    });
    expect(
      after.sealed.find((row) => row.recordKey.startsWith('payroll_check'))
        ?.personKey,
    ).toBe('ZZTEST, QQPERSON');
    expect(bench.counters.vacuumed.sort()).toEqual([
      'Employee',
      'HandoffRecord',
      'PayCycle',
    ]);
  });

  it.each([
    [
      'cannot be opened',
      (row: Sealed) => ({
        ...row,
        data: Uint8Array.from(row.data, (byte, i) => (i ? byte : byte ^ 1)),
      }),
    ],
    [
      'opens to another value',
      (row: Sealed) => ({
        ...row,
        ...helper.seal(key, row.recordKey, { gross_pay: 66.5 }, row.dataset),
      }),
    ],
  ])('strips nothing when what it reads back %s', async (_, damage) => {
    const bench = memoryDb(seed(), { damage });
    const { error, message } = await stopped(run(bench));
    expect(error).toBeInstanceOf(step.Stop);
    expect(message).toMatch(/read back/);
    // The failed batch is rolled back: nothing sealed, nothing stripped.
    expect(bench.state()).toEqual(seed());
    expect(bench.counters.vacuumed).toEqual([]);
  });

  it.each([
    ['missing', {}],
    ['empty', { RESTRICTED_DATA_KEY: '' }],
    ['not a key', { RESTRICTED_DATA_KEY: 'bm90IGEga2V5' }],
  ])('seals and strips nothing with a key that is %s', async (_, noKey) => {
    const bench = memoryDb(seed());
    const { error, message } = await stopped(run(bench, { env: noKey }));
    expect(error).toBeInstanceOf(step.Stop);
    expect(message).toMatch(/RESTRICTED_DATA_KEY .* 7 rows hold plain pay/);
    expect(bench.state()).toEqual(seed());
    expect(bench.counters).toMatchObject({ transactions: 0, writes: 0 });
  });

  it('notices rows sealed with another key before it writes anything', async () => {
    const first = memoryDb(seed());
    await run(first, {
      env: { RESTRICTED_DATA_KEY: randomBytes(32).toString('base64') },
    });
    // Some plain pay is back (a half-way state), under a different key in the environment.
    const half = { ...seed(), sealed: first.state().sealed };
    const bench = memoryDb(half);
    const { error, message } = await stopped(run(bench));
    expect(error).toBeInstanceOf(step.Stop);
    expect(message).toMatch(/7 sealed rows were written with another key/);
    expect(bench.state()).toEqual(half);
    expect(bench.counters).toMatchObject({ transactions: 0, writes: 0 });
  });

  it('stops when a sampled sealed row does not open, even with the right key id', async () => {
    const done = memoryDb(seed());
    await run(done);
    const sealed = done
      .state()
      .sealed.map((row, i) =>
        i ? row : { ...row, tag: Uint8Array.from(row.tag, (byte) => byte ^ 1) },
      );
    const bench = memoryDb({ ...seed(), sealed });
    const { message } = await stopped(run(bench));
    expect(message).toMatch(/1 of 5 sampled sealed rows cannot be opened/);
    expect(bench.counters).toMatchObject({ transactions: 0, writes: 0 });
  });

  it('stops when a sealed copy is already there and differs from the plain one', async () => {
    const recordKey = 'work_order|S0001';
    const row: Sealed = {
      dataset: step.PAY,
      recordKey,
      keyId: (await sealedBy(key)).keyId,
      personKey: null,
      ...helper.seal(key, recordKey, { gross_pay: 66.5 }),
    };
    const start = { ...seed(), sealed: [row] };
    const bench = memoryDb(start);
    const { message } = await stopped(run(bench));
    expect(message).toMatch(/a sealed copy differs from the plain copy/);
    expect(bench.state()).toEqual(start);
  });

  it('changes nothing on a second run', async () => {
    const bench = memoryDb(seed());
    await run(bench);
    const after = structuredClone(bench.state());
    const writes = bench.counters.writes;
    bench.counters.vacuumed.length = 0;

    expect(await run(bench)).toMatchObject({
      plainBefore: 0,
      sealed: 0,
      stripped: 0,
      plainLeft: 0,
    });
    expect(bench.state()).toEqual(after);
    expect(bench.counters.writes).toBe(writes);
    expect(bench.counters.vacuumed).toEqual([]);
  });

  it('finishes a run that was stopped half way, with the same result as one clean run', async () => {
    const clean = memoryDb(seed(450));
    await run(clean);

    // 450 work orders are three batches; the connection is lost at the second.
    const bench = memoryDb(seed(450), { crashAtTransaction: 2 });
    const { error, message } = await stopped(run(bench));
    expect(error).not.toBeInstanceOf(step.Stop);
    expect(message).toBe('database error P1017');
    const half = bench.state();
    const target = step.TARGETS.find((t) => t.dataset === 'work_order')!;
    const plainOrders = half.handoff.filter((row) =>
      hasPay(target, row.payload),
    );
    expect(plainOrders).toHaveLength(250);
    // Every row is in exactly one state: still plain, or sealed and stripped.
    expect(half.sealed).toHaveLength(200);
    for (const row of plainOrders)
      expect(
        half.sealed.some((s) => s.recordKey === `work_order|${row.recordKey}`),
      ).toBe(false);

    expect(await run(bench)).toMatchObject({
      plainBefore: 254,
      stripped: 254,
      plainLeft: 0,
    });
    const [{ sealed: a, ...restA }, { sealed: b, ...restB }] = [
      bench.state(),
      clean.state(),
    ];
    expect(restA).toEqual(restB);
    expect(a).toHaveLength(b.length);
    expect(opened(bench.state())).toEqual(opened(clean.state()));
  });

  it('keeps a rate typed in the app, and the column value beside it', async () => {
    const start = seed();
    start.employees[0].code = 'EMP-9';
    const typed = { pay_rate: '40', personal_phone: '555' };
    start.sealed.push({
      dataset: step.EDITS,
      recordKey: 'EMP-9',
      personKey: null,
      keyId: (await sealedBy(key)).keyId,
      ...helper.seal(key, 'EMP-9', typed, step.EDITS),
    });
    const bench = memoryDb(start);
    await run(bench);
    expect(opened(bench.state())[`${step.EDITS} EMP-9`]).toEqual({
      ...typed,
      [`pay_rate${step.COLUMN_COPY}`]: '33.75',
    });
    expect(bench.state().employees[0].payRate).toBeNull();
  });

  it('stops before it writes when the rewrite would take the database past 85%', async () => {
    const bench = memoryDb(seed(), { limitBytes: 2000 });
    const { message } = await stopped(run(bench));
    expect(message).toMatch(/not enough room/);
    expect(bench.state()).toEqual(seed());
  });

  describe('a database loaded with the pay already left out', () => {
    const trimmed = (): State => {
      const start = seed();
      for (const row of start.handoff)
        row.payload = trimPayload(row.dataset, row.payload);
      return { ...start, cycles: [], employees: [] };
    };
    const files = (datasets: string[]): Source[] =>
      seed()
        .handoff.filter((row) => datasets.includes(row.dataset))
        .map((row) => ({
          dataset: row.dataset,
          key: row.recordKey,
          personKey: null,
          value: Object.fromEntries(
            PAY_KEYS.map((field) => [
              field,
              ((row.payload.payroll_summary as Json) ?? row.payload)[field],
            ]).filter(([, value]) => value !== undefined),
          ) as Json,
        }))
        .filter((source) => Object.keys(source.value).length);

    it('has no pay in its plain rows: the loaders leave the six amounts out', () => {
      expect(payLeft(trimmed())).toBeNull();
      expect(trimmed().handoff[0].payload.payroll_summary).toEqual({
        matched: true,
        checks_matched: 2,
        regular_hours: 40,
      });
      // Nothing to drop: the same object, so a reload does not rewrite the row.
      const stripped = trimmed().handoff[0].payload;
      expect(trimPayload('work_order', stripped)).toBe(stripped);
      const none = { wo_number: 'W', payroll_summary: null };
      expect(trimPayload('work_order', none)).toBe(none);
    });

    it('seals the amounts from the repo files', async () => {
      const bench = memoryDb(trimmed());
      expect(await run(bench, { files })).toMatchObject({
        plainBefore: 0,
        stripped: 0,
        fromFiles: 4,
        plainLeft: 0,
      });
      expect(
        opened(bench.state())[`${step.PAY} work_order|S0003`],
      ).toMatchObject({
        gross_pay: 7654.32 + 3,
      });
      expect(await run(bench, { files })).toMatchObject({ fromFiles: 0 });
    });

    it('says so and fails without a key, so the amounts are sealed at the first start that has one', async () => {
      const bench = memoryDb(trimmed());
      const { error, message } = await stopped(run(bench, { files, env: {} }));
      expect(error).toBeInstanceOf(step.Stop);
      expect(message).toMatch(/4 amounts of the client's files are not sealed/);
      expect(bench.state()).toEqual(trimmed());
      expect(await run(bench, { files })).toMatchObject({ fromFiles: 4 });
    });
  });

  it('never shows an amount, a name or the key in a log line or an error', () => {
    expect(said.length).toBeGreaterThan(20);
    for (const line of said) {
      expect(line).not.toMatch(AMOUNTS);
      expect(line).not.toMatch(NAMES);
      expect(line).not.toContain(env.RESTRICTED_DATA_KEY);
      expect(line).not.toContain('example.com');
    }
  });
});

/** The key id the step gives rows sealed with `withKey`. */
async function sealedBy(withKey: Buffer) {
  const bench = memoryDb({
    ...seed(),
    handoff: [order(1)],
    cycles: [],
    employees: [],
  });
  await step.run({
    db: bench.db,
    env: { RESTRICTED_DATA_KEY: withKey.toString('base64') },
    log: () => undefined,
    files: noFiles,
  });
  return bench.state().sealed[0];
}
