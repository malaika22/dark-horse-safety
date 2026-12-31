import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { describeWithDatabase } from './test-app';
import {
  assertSafeTestEnv,
  assertTestDatabase,
  effectiveEnv,
} from './test-env';

type Step = {
  id: string;
  script: string;
  needs?: string[];
  repeats?: string;
  markers?: Record<string, string>;
};
type Result = {
  unreadable?: true;
  done: string[];
  ran: string[];
  failed: string[];
  waiting: string[];
};
type Options = {
  steps?: Step[];
  readMarkers?: () => Promise<Map<string, string>>;
  mark?: (step: Step) => Promise<unknown>;
  record?: (result: Result) => Promise<unknown>;
  run?: (step: Step) => Promise<number | null>;
  log?: (line: string) => void;
};
const { STEPS, LAST_RUN, runDataSteps } = jest.requireActual<{
  STEPS: Step[];
  LAST_RUN: string;
  runDataSteps: (options?: Options) => Promise<Result>;
}>('../scripts/run-data-steps.cjs');
const { reloadRefused } = jest.requireActual<{
  reloadRefused: (
    marker: object | null,
    laterMarkers: number,
    env: Record<string, string | undefined>,
  ) => boolean;
}>('../scripts/load-handoff.cjs');

/**
 * The markers of the live database on the day the runner was added. Written out, not read from the scripts:
 * changing one of these values in a loader makes that load run again on live, and this test says so.
 */
const LIVE_MARKERS: Record<string, string> = {
  handoff: 'v7.11',
  'handoff-restored': 'time_correction,location',
  supplement: 'v8.7.3',
  'supplement-links': 'customers,quotes,employees,fleet',
  'handoff-v8':
    'customer_merges,contact_merges,expenses,sales_activity,eod,pay_cycles,purchase_orders,yards,extras,locations,emergency,calibration,invoiced_total,work_orders,time_entry_links,ticket_employees,activity_links,rep_owners,crm_backfills,customer_dupes,activity_core,primary_contacts,expense_receipts,dupes_resource,crm_contacts_tz,crm_qa_fixes,crm_recheck_fixes,hr_fixes,hr_recheck_fixes,fleet_fixes,ops_fixes,safety_fixes',
  'customer-dupe-merges': '110',
};

/** A marker table in memory, and steps that end as `exits` says (0 unless listed). */
function bench(markers: Record<string, string> = {}, steps: Step[] = STEPS) {
  const table = new Map(Object.entries(markers));
  const started: string[] = [];
  const lines: string[] = [];
  let writes = 0;
  const exits: Record<string, number | null> = {};
  const skips = new Set<string>();
  let readable = true;
  const options: Options = {
    steps,
    readMarkers: () =>
      readable
        ? Promise.resolve(new Map(table))
        : Promise.reject(Object.assign(new Error('secret'), { code: 'P1001' })),
    mark: (step) => {
      writes++;
      table.set(`step:${step.id}`, '1');
      return Promise.resolve();
    },
    record: () => {
      writes++;
      return Promise.resolve();
    },
    run: (step) => {
      started.push(step.id);
      const code = step.id in exits ? exits[step.id] : 0;
      // What the three older loaders do themselves when they finish.
      if (code === 0 && !skips.has(step.id))
        for (const [id, version] of Object.entries(step.markers ?? {}))
          table.set(id, version);
      return Promise.resolve(code);
    },
    log: (line) => lines.push(line),
  };
  return {
    table,
    started,
    lines,
    exits,
    skips,
    writes: () => writes,
    unreadable: () => (readable = false),
    start: () => {
      started.length = 0;
      lines.length = 0;
      writes = 0;
      return runDataSteps(options);
    },
  };
}

describe('data steps runner', () => {
  it('loads a new database fully, in order, then starts nothing and writes nothing', async () => {
    const db = bench();
    const first = await db.start();
    expect(db.started).toEqual([
      'media-ties',
      'handoff',
      'links',
      'supplement',
      'v8',
      'links-after-v8',
      'pay-sealed',
      'job-contacts',
      'job-po',
      'ready-forms',
      'time-jobs',
      'expense-people',
      'field-forms',
    ]);
    expect(first).toMatchObject({ failed: [], waiting: [] });

    const second = await db.start();
    expect(db.started).toEqual([]);
    expect(db.writes()).toBe(0);
    expect(second.done).toHaveLength(13);
    expect(db.lines).toEqual([
      'Data steps: nothing to do, all 13 steps are done',
    ]);
  });

  it('does not mark a failed step, holds back what needs it, and tries again at the next start', async () => {
    const db = bench();
    db.exits.handoff = 1;
    const first = await db.start();
    // The ready-made forms need none of the client's records.
    expect(db.started).toEqual(['media-ties', 'handoff', 'ready-forms', 'field-forms']);
    expect(first).toMatchObject({
      ran: ['media-ties', 'ready-forms', 'field-forms'],
      failed: ['handoff'],
      waiting: [
        'links',
        'supplement',
        'v8',
        'links-after-v8',
        'pay-sealed',
        'job-contacts',
        'job-po',
        'time-jobs',
        'expense-people',
      ],
    });
    expect(db.table.has('handoff')).toBe(false);
    expect(db.lines.join('\n')).toContain('Data step handoff: FAILED (exit 1)');

    delete db.exits.handoff;
    await db.start();
    expect(db.started).toEqual([
      'handoff',
      'links',
      'supplement',
      'v8',
      'links-after-v8',
      'pay-sealed',
      'job-contacts',
      'job-po',
      'time-jobs',
      'expense-people',
    ]);
  });

  it('counts a step that ends well without its marker as failed', async () => {
    const db = bench();
    // A loader that skipped itself: it ends with 0 and writes nothing.
    db.skips.add('handoff');
    expect(await db.start()).toMatchObject({
      failed: ['handoff'],
      waiting: [
        'links',
        'supplement',
        'v8',
        'links-after-v8',
        'pay-sealed',
        'job-contacts',
        'job-po',
        'time-jobs',
        'expense-people',
      ],
    });
    expect(db.lines.join('\n')).toContain('it ended without its marker');
  });

  it('runs nothing when the markers cannot be read, and logs no error text', async () => {
    const db = bench();
    db.unreadable();
    expect(await db.start()).toEqual({ unreadable: true });
    expect(db.started).toEqual([]);
    expect(db.writes()).toBe(0);
    expect(db.lines).toEqual([
      'Data steps: the step markers could not be read (P1001), so nothing was run',
    ]);
  });

  it('stops when the markers cannot be read after a step', async () => {
    const db = bench();
    db.exits['media-ties'] = 1;
    const run = db.start();
    db.unreadable();
    // The first read is already under way; the read after the first step fails.
    expect(await run).toMatchObject({ failed: ['media-ties'], ran: [] });
    expect(db.started).toEqual(['media-ties']);
  });

  it("on today's live markers starts no base, supplement or v8 load: only the photo-tie and links loaders, which never had a marker, the pay sealing, the two job detail steps, the ready-made forms and the people of the expenses", async () => {
    const db = bench(LIVE_MARKERS);
    const first = await db.start();
    // One run of the links loader: v8 was done before it, so it also counts as the run after v8.
    expect(db.started).toEqual([
      'media-ties',
      'links',
      'pay-sealed',
      'job-contacts',
      'job-po',
      'ready-forms',
      'time-jobs',
      'expense-people',
      'field-forms',
    ]);
    expect(first.done).toEqual([
      'handoff',
      'supplement',
      'v8',
      'links-after-v8',
    ]);
    expect(first.ran).toEqual([
      'media-ties',
      'links',
      'pay-sealed',
      'job-contacts',
      'job-po',
      'ready-forms',
      'time-jobs',
      'expense-people',
      'field-forms',
    ]);
    expect(db.table.has('step:links-after-v8')).toBe(true);

    await db.start();
    expect(db.started).toEqual([]);
    expect(db.writes()).toBe(0);
  });

  it('runs a new step alone', async () => {
    const db = bench(
      {
        ...LIVE_MARKERS,
        'step:media-ties': '1',
        'step:links': '1',
        'step:links-after-v8': '1',
        'step:pay-sealed': '1',
        'step:job-contacts': '1',
        'step:job-po': '1',
        'step:ready-forms': '1',
        'step:time-jobs': '1',
        'step:expense-people': '1',
        'step:field-forms': '1',
      },
      [...STEPS, { id: 'new-step', script: 'new.cjs', needs: ['v8'] }],
    );
    expect(await db.start()).toMatchObject({ ran: ['new-step'], failed: [] });
    expect(db.started).toEqual(['new-step']);
    expect(db.table.get('step:new-step')).toBe('1');
  });

  it('runs an older load again only when its own marker is behind, as that script would', async () => {
    const db = bench({
      ...LIVE_MARKERS,
      'step:media-ties': '1',
      'step:links': '1',
      'step:links-after-v8': '1',
      'step:pay-sealed': '1',
      'step:job-contacts': '1',
      'step:job-po': '1',
      'step:ready-forms': '1',
      'step:time-jobs': '1',
      'step:expense-people': '1',
      'step:field-forms': '1',
      'supplement-links': 'customers,quotes',
    });
    await db.start();
    expect(db.started).toEqual(['supplement']);
  });

  it('has no loader that deletes by the code patterns the app gives new records', () => {
    for (const { script } of STEPS) {
      const source = readFileSync(
        join(__dirname, '..', 'scripts', script),
        'utf8',
      );
      expect(source).not.toMatch(/startsWith: '(WO|CUST|EMP)-'/);
    }
  });

  it('tries the pay sealing again at every start until it ends well, and starts the server either way', async () => {
    const live = {
      ...LIVE_MARKERS,
      'step:media-ties': '1',
      'step:links': '1',
      'step:links-after-v8': '1',
      'step:job-contacts': '1',
      'step:job-po': '1',
      'step:ready-forms': '1',
      'step:time-jobs': '1',
      'step:expense-people': '1',
      'step:field-forms': '1',
    };
    const db = bench(live);
    // No key on the server: the script exits with 1.
    db.exits['pay-sealed'] = 1;
    for (let start = 0; start < 2; start++) {
      expect(await db.start()).toMatchObject({
        failed: ['pay-sealed'],
        ran: [],
      });
      expect(db.started).toEqual(['pay-sealed']);
      expect(db.table.has('step:pay-sealed')).toBe(false);
    }
    delete db.exits['pay-sealed'];
    expect(await db.start()).toMatchObject({ ran: ['pay-sealed'], failed: [] });
    await db.start();
    expect(db.started).toEqual([]);
  });

  it('refuses to load the base handoff again by itself on a database loaded before', () => {
    expect(reloadRefused(null, 0, {})).toBe(false);
    expect(reloadRefused({ version: 'v7.10' }, 0, {})).toBe(true);
    expect(reloadRefused(null, 2, {})).toBe(true);
    expect(reloadRefused(null, 2, { HANDOFF_RELOAD: '1' })).toBe(false);
  });
});

describeWithDatabase('data steps runner on the test database', () => {
  const env = effectiveEnv();
  const prisma = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  const tag = `QA-S5-${Date.now().toString(36).toUpperCase()}`;
  // Real child processes: a script that does nothing, and one that is not there.
  const steps: Step[] = [
    { id: `${tag}-ok`, script: 'handoff-trim.cjs' },
    { id: `${tag}-fails`, script: 'no-such-step.cjs' },
    { id: `${tag}-after`, script: 'handoff-trim.cjs', needs: [`${tag}-fails`] },
  ];
  const mine = { id: { startsWith: `step:${tag}` } };
  let lastRun: Awaited<ReturnType<typeof prisma.handoffLoad.findUnique>>;

  beforeAll(async () => {
    assertSafeTestEnv();
    await assertTestDatabase(prisma);
    // The runner and its children take the address from the process, as on the server.
    process.env.DATABASE_URL = env.DATABASE_URL;
    process.env.DIRECT_URL = env.DIRECT_URL;
    lastRun = await prisma.handoffLoad.findUnique({ where: { id: LAST_RUN } });
    const customer = await prisma.customer.create({
      data: { code: `CUST-${tag}`, name: tag },
    });
    await prisma.workOrder.create({
      data: { code: `WO-${tag}`, customerId: customer.id },
    });
  });

  afterAll(async () => {
    await prisma.workOrder.deleteMany({ where: { code: `WO-${tag}` } });
    await prisma.customer.deleteMany({ where: { code: `CUST-${tag}` } });
    await prisma.handoffLoad.deleteMany({ where: mine });
    await prisma.handoffLoad.deleteMany({ where: { id: LAST_RUN } });
    if (lastRun)
      await prisma.handoffLoad.create({
        data: { ...lastRun, counts: lastRun.counts as Prisma.InputJsonValue },
      });
    await prisma.$disconnect();
  });

  it('marks what ran, retries what failed, and leaves app-made WO- and CUST- records alone', async () => {
    const others = () =>
      prisma.handoffLoad.findMany({
        where: { NOT: [mine, { id: LAST_RUN }] },
        select: { id: true, version: true, loadedAt: true },
        orderBy: { id: 'asc' },
      });
    const before = await others();
    const log = () => undefined;

    expect(await runDataSteps({ steps, log })).toMatchObject({
      ran: [`${tag}-ok`],
      failed: [`${tag}-fails`],
      waiting: [`${tag}-after`],
    });
    expect(
      (await prisma.handoffLoad.findMany({ where: mine })).map((r) => r.id),
    ).toEqual([`step:${tag}-ok`]);

    const second = await runDataSteps({ steps, log });
    expect(second.done).toEqual([`${tag}-ok`]);
    expect(second.failed).toEqual([`${tag}-fails`]);

    expect(await others()).toEqual(before);
    expect(await prisma.workOrder.count({ where: { code: `WO-${tag}` } })).toBe(
      1,
    );
    expect(
      await prisma.customer.count({ where: { code: `CUST-${tag}` } }),
    ).toBe(1);
  }, 60_000);
});
