import type { PrismaService } from '../../prisma/prisma.service';
import {
  appMoves,
  assetChecks,
  assetReasons,
  assetStatus,
  checkoutOff,
  latestEvents,
  mergeCalibrations,
  notRecorded,
  type AssetEvent,
  type AssetFacts,
} from './asset-record';
import { AssetRecordService } from './asset-record.service';
import { AssetsService } from './assets.service';

const NOW = new Date('2026-06-15T18:00:00Z');

const facts = (over: Partial<AssetFacts> = {}): AssetFacts => ({
  code: 'TST-1',
  row: { status: 'READY', statusTone: 'success', exceptions: [], assetLabel: 'HARNESS', blockingDispatch: false },
  inspection: null,
  calibration: null,
  openRepairs: [],
  repairsOnFile: 0,
  missing: null,
  register: null,
  app: { status: '', condition: '', note: null },
  checkout: { to: '', since: '', due: '' },
  rentalOut: null,
  home: null,
  stock: null,
  ...over,
});
const row = (status: string, exceptions: string[], over: Partial<AssetFacts['row']> = {}) =>
  ({ status, statusTone: 'danger', exceptions, assetLabel: 'HARNESS', blockingDispatch: true, ...over }) as AssetFacts['row'];
const failedForm: AssetFacts['inspection'] = {
  id: 'insp-1',
  date: '2026-06-10T00:00:00.000Z',
  form: 'TRUCK INVENTORY',
  result: 'FAILED',
  clientResult: 'OUT OF SERVICE',
  finding: null,
  outOfService: true,
  person: 'TEST PERSON',
};
const passedForm = { ...failedForm, result: 'PASS', clientResult: 'GOOD', outOfService: false };
const calibration: AssetFacts['calibration'] = {
  code: 'CAL-H-TST-1',
  last: '2026-05-01T00:00:00.000Z',
  due: '2026-06-01T00:00:00.000Z',
  result: 'PASS',
  outOfService: false,
  frequencyDays: 31,
  person: null,
};
const register = { condition: 'Out of Service', lastInspected: '2026-06-10', reviewNotes: 'REVIEW THIS', person: null };

describe('assetReasons', () => {
  it('gives the register and the failed form as two reasons, each with its source, date and link', () => {
    const reasons = assetReasons(facts({ row: row('OUT_OF_SERVICE', ['OUT_OF_SERVICE', 'FAILED_INSPECTION']), inspection: failedForm, register }), NOW);
    expect(reasons.map((reason) => reason.key)).toEqual(['REGISTER', 'INSPECTION']);
    expect(reasons[0]).toMatchObject({ source: 'Client asset register', date: '2026-06-10', href: '/fleet/inspections/insp-1', found: 'REVIEW THIS' });
    expect(reasons[1]).toMatchObject({
      source: 'Inspection form: TRUCK INVENTORY',
      href: '/fleet/inspections/insp-1',
      found: 'No finding recorded on the form',
      effect: 'block',
    });
  });

  it("does not link the register to an inspection of another day, and lets a condition set in the app replace the register's", () => {
    const base = { row: row('OUT_OF_SERVICE', ['OUT_OF_SERVICE']), inspection: passedForm, register: { ...register, lastInspected: '2026-01-02' } };
    expect(assetReasons(facts(base), NOW)).toMatchObject([{ key: 'REGISTER', href: null }]);
    expect(assetReasons(facts({ ...base, app: { status: '', condition: 'OUT OF SERVICE', note: null } }), NOW)).toMatchObject([{ key: 'CONDITION', source: 'Asset record' }]);
  });

  it('uses the reason written when it was taken out of service in the app', () => {
    const app = { status: 'OUT OF SERVICE', condition: '', note: { text: 'OUT OF SERVICE · TORN STRAP', at: '2026-06-12T15:00:00.000Z' } };
    expect(assetReasons(facts({ row: row('OUT_OF_SERVICE', ['OUT_OF_SERVICE']), app }), NOW)).toMatchObject([
      { key: 'APP_STATUS', found: 'OUT OF SERVICE · TORN STRAP', date: '2026-06-12T15:00:00.000Z' },
    ]);
  });

  it('words an overdue calibration as a warning and says the due date was worked out', () => {
    const [reason] = assetReasons(facts({ row: row('NEEDS_REVIEW', ['CALIBRATION_EXPIRED']), calibration }), NOW);
    expect(reason).toMatchObject({ key: 'CALIBRATION_OVERDUE', effect: 'warn', date: calibration.due, href: '/fleet/calibration/CAL-H-TST-1' });
    expect(reason.title).toContain('a warning');
    expect(reason.found).toContain('usual 31 days');
  });

  it('lists every open repair, and the missing case with its search link', () => {
    const reasons = assetReasons(
      facts({
        code: 'TST 1/A',
        row: row('CHECKED_OUT', ['MISSING', 'OPEN_REPAIR']),
        missing: { date: '2026-06-02T00:00:00.000Z', truck: 'TST-TRUCK', person: null },
        openRepairs: [
          { id: 'r1', code: 'REP-1', issue: 'BUCKLE', date: '2026-06-01' },
          { id: 'r2', code: 'REP-2', issue: 'STRAP', date: '2026-05-01' },
        ],
      }),
      NOW,
    );
    expect(reasons.map((reason) => reason.href)).toEqual(['/fleet/unaccounted?q=TST%201%2FA', '/fleet/repair-requests/r1', '/fleet/repair-requests/r2']);
  });

  it('gives a ready asset no reasons', () => {
    expect(assetReasons(facts({ inspection: passedForm }), NOW)).toEqual([]);
  });
});

describe('assetStatus and checkoutOff', () => {
  it('names a missing asset missing, though the lists file it under checked out', () => {
    expect(assetStatus(facts({ row: row('CHECKED_OUT', ['MISSING']) })).label).toBe('Missing');
    expect(assetStatus(facts({ row: row('CHECKED_OUT', []) })).label).toBe('Checked out');
  });

  it('says why check-out is off', () => {
    expect(checkoutOff(facts())).toBeNull();
    expect(checkoutOff(facts({ row: row('OUT_OF_SERVICE', ['OUT_OF_SERVICE', 'FAILED_INSPECTION']) }))).toBe('out of service, inspection failed');
    expect(checkoutOff(facts({ row: row('NEEDS_REVIEW', ['CALIBRATION_EXPIRED']) }))).toBe('a gas monitor past its calibration date');
  });
});

describe('assetChecks', () => {
  const byKey = (over: Partial<AssetFacts>) => Object.fromEntries(assetChecks(facts(over), NOW).map((check) => [check.key, check]));

  it('says "not recorded", and why, when nothing on file answers a check', () => {
    const checks = byKey({});
    expect(checks.calibration).toMatchObject({ state: 'none', answer: 'Not recorded', source: 'No calibration form names this asset', href: null });
    expect(checks.inspection).toMatchObject({ state: 'none', source: 'No inspection form names this asset' });
    expect(checks.service).toMatchObject({ state: 'none', source: 'Not in the client asset register' });
    expect(checks.repair).toMatchObject({ state: 'pass', answer: 'None open', source: 'Repair requests (0 on record)' });
    expect(checks.stock).toBeUndefined();
  });

  it('gives each answer the record it came from', () => {
    const checks = byKey({ inspection: passedForm, calibration, home: 'TST-TRUCK', openRepairs: [{ id: 'r1', code: 'REP-1', issue: 'BUCKLE', date: '2026-06-01' }] });
    expect(checks.calibration).toMatchObject({ state: 'warn', answer: 'Overdue', href: '/fleet/calibration/CAL-H-TST-1' });
    expect(checks.inspection).toMatchObject({ state: 'pass', answer: 'Passed', source: 'Latest inspection: TRUCK INVENTORY', href: '/fleet/inspections/insp-1' });
    expect(checks.repair).toMatchObject({ state: 'warn', source: 'Repair request REP-1', href: '/fleet/repair-requests/r1' });
    expect(checks.checkout).toMatchObject({ state: 'pass', answer: 'In', detail: 'On TST-TRUCK' });
  });

  it('never passes a calibration without a due date', () => {
    expect(byKey({ calibration: { ...calibration, due: null } }).calibration).toMatchObject({ state: 'none', answer: 'No recorded due date' });
  });

  it('shows who has it, a missing case, and a rental form with no return', () => {
    expect(byKey({ checkout: { to: 'TEST PERSON', since: '2026-06-01', due: '' } }).checkout).toMatchObject({ answer: 'Checked out', person: 'TEST PERSON' });
    expect(byKey({ missing: { date: '2026-06-02', truck: null, person: null } }).checkout).toMatchObject({ state: 'fail', answer: 'Missing' });
    expect(byKey({ rentalOut: { date: '2026-06-03', number: '123', href: null } }).checkout).toMatchObject({ state: 'warn', source: 'Rental form 123' });
  });
});

describe('events, moves and calibrations', () => {
  const event = (id: string, kind: AssetEvent['kind'], date: string): AssetEvent => ({ id, kind, date, title: id, detail: null, person: null, result: null, href: null });

  it('takes the newest five of every kind, leaves out future dates, and puts the rarer event first on one day', () => {
    const events = latestEvents(
      [
        event('job', 'JOB', '2026-06-10T00:00:00.000Z'),
        event('old', 'INSPECTION', '2026-01-01'),
        event('future', 'JOB', '2026-07-01'),
        event('insp', 'INSPECTION', '2026-06-10'),
        event('cal', 'CALIBRATION', '2026-06-10T00:00:00.000Z'),
        event('move', 'MOVE', '2026-06-12'),
        event('undated', 'JOB', ''),
        event('repair', 'REPAIR', '2026-06-10'),
      ],
      '2026-06-15',
    );
    expect(events.map(({ id }) => id)).toEqual(['move', 'repair', 'cal', 'insp', 'job']);
  });

  it('shows a move written on both trucks once, and keeps a later repeat', () => {
    const move = { from: 'T1', to: 'T2', who: 'TEST PERSON', why: 'SWAP' };
    const kept = appMoves([
      { ...move, place: 'T1', when: '2026-06-01T10:00:00.000Z' },
      { ...move, place: 'T2', when: '2026-06-01T10:00:00.040Z' },
      { ...move, place: 'T2', when: '2026-06-09T10:00:00.000Z' },
    ]);
    expect(kept.map(({ when }) => when.slice(0, 10))).toEqual(['2026-06-09', '2026-06-01']);
  });

  it('joins a calibration record with the client line it was made from', () => {
    const lines = mergeCalibrations(
      [{ code: 'CAL-1', date: '2026-05-01T00:00:00.000Z', result: 'PASS', person: null }],
      [
        { date: '2026-05-01', result: 'PASS', technician: 'TEST PERSON', submission_number: '2' },
        { date: '2026-04-01', result: 'FAIL', technician: '', submission_number: '1' },
      ],
    );
    expect(lines).toMatchObject([
      { code: 'CAL-1', person: 'TEST PERSON', number: '2' },
      { code: null, result: 'FAILED', number: '1' },
    ]);
  });

  it('names what nobody recorded', () => {
    expect(notRecorded({ vendor: '', value: null, jobs: 0, model: 'M1' })).toEqual(['vendor', 'value', 'jobs']);
  });
});

describe('AssetRecordService', () => {
  it('pages the jobs in the database, newest first, and searches code, customer and site', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { workOrder: { id: 'wo-1', code: '900', status: 'COMPLETE', serviceDate: new Date('2026-06-01T00:00:00Z'), customer: { id: 'c1', name: 'TEST CO' }, location: null } },
    ]);
    const count = jest.fn().mockResolvedValue(61);
    const service = new AssetRecordService({ workOrderAsset: { findMany, count } } as unknown as PrismaService, {} as AssetsService);
    const { data } = await service.jobs(' tst-1 ', { page: 3, pageSize: 25, q: 'test' });
    expect(data).toMatchObject({ total: 61, page: 3, pageSize: 25, items: [{ id: 'wo-1', date: '2026-06-01T00:00:00.000Z', customer: { name: 'TEST CO' } }] });
    const [args] = findMany.mock.calls[0] as [{ skip: number; take: number; where: { assetCode: string; workOrder: { archivedAt: null; OR: unknown[] } }; orderBy: unknown[] }];
    expect(args).toMatchObject({ skip: 50, take: 25, where: { assetCode: 'TST-1', workOrder: { archivedAt: null } } });
    expect(args.orderBy[0]).toEqual({ workOrder: { serviceDate: { sort: 'desc', nulls: 'last' } } });
    expect(args.where.workOrder.OR).toHaveLength(3);
    expect(count).toHaveBeenCalledWith({ where: args.where });
  });

  it('answers "not found" for "%", which the database reads as any code', async () => {
    const catalog = jest.fn().mockResolvedValue([{ id: 'a', assetCode: 'TST-1' }]);
    const service = new AssetRecordService({} as PrismaService, { catalog, resolveCode: (code: string) => code } as unknown as AssetsService);
    await expect(service.overview('%')).rejects.toMatchObject({ status: 404 });
  });

  it('finds a code that holds a percent sign, typed or encoded', () => {
    const assets = new AssetsService({} as PrismaService);
    const items = [{ assetCode: 'TST%1' }] as Parameters<AssetsService['resolveCode']>[1];
    expect(assets.resolveCode('tst%1', items)).toBe('TST%1');
    expect(assets.resolveCode('TST%251', items)).toBe('TST%1');
  });
});
