import type { PrismaService } from '../../prisma/prisma.service';
import {
  appMoves,
  assetChecks,
  assetReasons,
  assetStatus,
  checkoutOff,
  inspectionHistory,
  latestEvents,
  mergeCalibrations,
  notRecorded,
  sightings,
  whereabouts,
  type AssetEvent,
  type AssetFacts,
} from './asset-record';
import { AssetRecordService } from './asset-record.service';
import { AssetsService } from './assets.service';

const NOW = new Date('2026-06-15T18:00:00Z');

const facts = (over: Partial<AssetFacts> = {}): AssetFacts => ({
  code: 'TST-1',
  row: { status: 'READY', statusTone: 'success', exceptions: [] },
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
  seen: null,
  stock: null,
  ...over,
});
const reported = { date: '2026-06-02', truck: null, person: null, unconfirmed: false, lastInventory: null };
const row = (status: string, exceptions: string[]): AssetFacts['row'] => ({ status, statusTone: 'danger', exceptions });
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

  it('lets a failed calibration, or one marked out of service, stop use on any asset', () => {
    const failed = facts({ row: row('NEEDS_REVIEW', ['CALIBRATION_FAILED']), calibration: { ...calibration, due: null, result: 'FAILED' } });
    expect(assetReasons(failed, NOW)).toMatchObject([{ key: 'CALIBRATION_FAILED', effect: 'block', title: 'Failed its last calibration' }]);
    const out = facts({ row: row('NEEDS_REVIEW', ['CALIBRATION_FAILED']), calibration: { ...calibration, due: null, outOfService: true } });
    expect(assetReasons(out, NOW)).toMatchObject([{ effect: 'block', title: 'Calibration record marked out of service' }]);
    expect(assetChecks(out, NOW)[0]).toMatchObject({ state: 'fail', answer: 'Marked out of service' });
  });

  it('says when a missing asset was seen on another truck', () => {
    const missing = { ...reported, truck: 'TST-1' };
    const seen = { truck: 'TST-2', date: '2026-06-01', form: 'TRUCK INVENTORY' };
    const found = (over: Partial<AssetFacts>) => assetReasons(facts({ row: row('CHECKED_OUT', ['MISSING']), missing, ...over }), NOW)[0].found;
    expect(found({ seen })).toBe('It may be on TST-2: the truck inventory of 2026-06-01 lists it there');
    expect(found({ seen: { ...seen, truck: 'TST-1' } })).toBeNull();
  });

  it('calls an asset the register could not confirm "not confirmed", never missing', () => {
    const asset = facts({
      row: { ...row('NEEDS_REVIEW', ['UNCONFIRMED']), statusTone: 'warning' },
      missing: { ...reported, truck: 'TST-1', unconfirmed: true, lastInventory: '2026-06-20' },
      seen: { truck: 'TST-2', date: '2026-06-01', form: 'TRUCK INVENTORY' },
    });
    expect(assetStatus(asset)).toEqual({ key: 'UNCONFIRMED', label: 'Not confirmed', tone: 'warning' });
    expect(assetReasons(asset, NOW)).toMatchObject([{
      key: 'UNCONFIRMED', title: 'Location not confirmed', source: 'Client asset register',
      found: "It wasn't on TST-1's last inventory (2026-06-20). The truck inventory of 2026-06-01 lists it on TST-2",
    }]);
    expect(checkoutOff(asset)).toBe('location not confirmed');
    expect(assetChecks(asset, NOW).find((check) => check.key === 'checkout')).toMatchObject({ state: 'warn', answer: 'Location not confirmed' });
  });

  it('lists every open repair, and the missing case with its search link', () => {
    const reasons = assetReasons(
      facts({
        code: 'TST 1/A',
        row: row('CHECKED_OUT', ['MISSING', 'OPEN_REPAIR']),
        missing: { ...reported, date: '2026-06-02T00:00:00.000Z', truck: 'TST-TRUCK' },
        openRepairs: [
          { id: 'r1', code: 'REP-1', issue: 'BUCKLE', date: '2026-06-01' },
          { id: 'r2', code: 'REP-2', issue: 'STRAP', date: '2026-05-01' },
        ],
      }),
      NOW,
    );
    expect(reasons.map((reason) => reason.href)).toEqual(['/fleet/assets?tab=missing&q=TST%201%2FA', '/fleet/repair-requests/r1', '/fleet/repair-requests/r2']);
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
    expect(checkoutOff(facts({ row: row('NEEDS_REVIEW', ['CALIBRATION_FAILED', 'CALIBRATION_EXPIRED']) }))).toBe('calibration failed');
    expect(checkoutOff(facts({ row: row('CHECKED_OUT', ['MISSING']) }))).toBe('missing');
  });

  it('leaves check-out open when only the calibration is overdue', () => {
    expect(checkoutOff(facts({ row: row('NEEDS_REVIEW', ['CALIBRATION_EXPIRED']) }))).toBeNull();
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
    expect(byKey({ missing: reported }).checkout).toMatchObject({ state: 'fail', answer: 'Missing' });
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

describe('where it is, and its inspections added up', () => {
  const line = (date: string, on_truck: string | null, submission_number: string) => ({ date, on_truck, submission_number, source_form: 'TRUCK INVENTORY' });
  const seen = sightings([line('2026-05-01', 'TST-2', '5'), line('2026-02-01', 'TST-1', '2'), line('2026-04-01', 'tst-2', '4'), line('2026-06-01', null, '6'), line('2026-01-01', 'TST-2', '1')]);

  it('counts from the first form of the current stay, and says when that is not the truck it is listed on', () => {
    expect(whereabouts('TST-1', seen, null)).toEqual({
      listed: 'TST-1', seenOn: 'TST-2', since: '2026-04-01', times: 2, differs: true, last: { date: '2026-05-01', form: 'TRUCK INVENTORY', number: '5' },
    });
  });

  it('lets a later move made in the app win, and an earlier one lose', () => {
    expect(whereabouts('TST-3', seen, { to: 'TST-3', date: '2026-05-02T10:00:00.000Z' })).toMatchObject({ seenOn: 'TST-3', differs: false, last: null });
    expect(whereabouts('TST-3', seen, { to: 'TST-3', date: '2026-04-02T10:00:00.000Z' })).toMatchObject({ seenOn: 'TST-2', differs: true });
  });

  it('says nothing when no form and no list names a truck', () => {
    expect(whereabouts(null, [], null)).toBeNull();
    expect(whereabouts('TST-1', [], null)).toMatchObject({ listed: 'TST-1', seenOn: null, differs: false });
  });

  it('adds inspections up by year and names who did the last ones', () => {
    const at = (day: string, result: string, inspectorName: string | null) => ({ inspectedAt: new Date(day), result, inspectorName });
    expect(inspectionHistory([at('2026-03-01', 'PASS', 'TEST ONE'), at('2026-02-01', 'FAILED', 'Test One'), at('2025-02-01', 'NOT_DONE', null), { inspectedAt: null, result: 'PASS', inspectorName: 'TEST TWO' }])).toEqual({
      results: { PASS: 2, FAILED: 1, NOT_DONE: 1 },
      years: [{ year: '2026', passed: 1, failed: 1, other: 0 }, { year: '2025', passed: 0, failed: 0, other: 1 }],
      people: [{ person: 'TEST ONE', date: '2026-03-01T00:00:00.000Z', count: 2 }, { person: 'TEST TWO', date: null, count: 1 }],
    });
  });
});

describe('check-out', () => {
  const service = (row: Record<string, unknown>) => {
    const assets = new AssetsService({} as PrismaService);
    const profile = { checkedOutTo: '', noteLog: [] as Array<{ text: string }>, name: 'TST' };
    const saved = jest.fn();
    Object.assign(assets, {
      catalog: jest.fn().mockResolvedValue([{ assetCode: 'TST-1', exceptions: [], ...row }]),
      readProfile: jest.fn().mockResolvedValue(profile),
      writeProfile: saved,
      detail: jest.fn().mockResolvedValue({}),
    });
    return { assets, saved, profile };
  };

  it('lets an overdue monitor out, and keeps that it was overdue', async () => {
    const { assets, saved, profile } = service({ assetLabel: 'GAS MONITOR', exceptions: ['CALIBRATION_EXPIRED'], calibrationDueOn: '2026-05-01' });
    await assets.checkout('TST-1', 'TEST PERSON');
    expect(saved).toHaveBeenCalledTimes(1);
    expect(profile.checkedOutTo).toBe('TEST PERSON');
    expect(profile.noteLog).toMatchObject([{ text: 'Checked out to TEST PERSON with its calibration overdue (was due 2026-05-01)' }]);
  });

  it('adds no note when nothing is overdue, or when only the return date changes', async () => {
    const fine = service({});
    await fine.assets.checkout('TST-1', 'TEST PERSON');
    expect(fine.profile.noteLog).toEqual([]);
    const again = service({ exceptions: ['CALIBRATION_EXPIRED'] });
    again.profile.checkedOutTo = 'TEST PERSON';
    await again.assets.checkout('TST-1', 'TEST PERSON', '2026-07-01');
    expect(again.profile.noteLog).toEqual([]);
  });

  it('refuses a failed calibration and a missing asset', async () => {
    const failed = service({ exceptions: ['CALIBRATION_FAILED'], blockingDispatch: true });
    await expect(failed.assets.checkout('TST-1', 'TEST PERSON')).rejects.toThrow("TST-1 can't be checked out: calibration failed");
    await expect(service({ exceptions: ['MISSING'], blockingDispatch: true }).assets.checkout('TST-1', 'TEST PERSON')).rejects.toThrow('missing');
    await expect(service({ exceptions: ['UNCONFIRMED'], blockingDispatch: true }).assets.checkout('TST-1', 'TEST PERSON')).rejects.toThrow('location not confirmed');
    expect(failed.saved).not.toHaveBeenCalled();
  });
});

describe('AssetRecordService', () => {
  it('pages the jobs in the database, newest first, and searches code, customer and site', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'wo-1', code: '900', status: 'COMPLETE', serviceDate: new Date('2026-06-01T00:00:00Z'), customer: { id: 'c1', name: 'TEST CO' }, location: null },
    ]);
    const count = jest.fn().mockResolvedValue(61);
    const service = new AssetRecordService({ workOrder: { findMany, count }, dispatchAssignment: { count: () => Promise.resolve(0) }, employee: { findMany: () => Promise.resolve([]) }, $queryRaw: () => Promise.resolve([]) } as unknown as PrismaService, {} as AssetsService);
    const { data } = await service.jobs(' tst-1 ', { page: 3, pageSize: 25, q: 'test' });
    expect(data).toMatchObject({ total: 61, page: 3, pageSize: 25, items: [{ id: 'wo-1', date: '2026-06-01T00:00:00.000Z', customer: { name: 'TEST CO' } }] });
    const [args] = findMany.mock.calls[0] as [{ skip: number; take: number; where: { AND: [unknown, { OR: unknown[] }] }; orderBy: unknown[] }];
    expect(args).toMatchObject({ skip: 50, take: 25 });
    expect(args.orderBy[0]).toEqual({ serviceDate: { sort: 'desc', nulls: 'last' } });
    expect(args.where.AND[0]).toEqual({ archivedAt: null, assets: { some: { assetCode: 'TST-1' } } });
    expect(args.where.AND[1].OR).toHaveLength(3);
    expect(count).toHaveBeenCalledWith({ where: args.where });
  });

  it('shows only pictures from the line that carries the asset number', async () => {
    const form = (row: number, number: string, date: string, file: string) => ({
      recordKey: `x\\TRUCK_INVENTORY.csv|${row}`,
      payload: { form_name: 'TRUCK INVENTORY', submission_number: number, submission_date: date, fields: { PHOTO: `https://www.gocanvas.com/values/${file}` } },
    });
    const findMany = jest.fn().mockResolvedValue([form(5, 'A', '2026-01-02', '11'), form(9, 'B', '2026-03-02', '22'), form(30, 'OTHER', '2026-04-02', '33')]);
    const $queryRaw = jest.fn().mockResolvedValue([
      { key: 'x\\TRUCK_INVENTORY.csv|4', number: 'A' },
      { key: 'x\\TRUCK_INVENTORY.csv|8', number: 'B' },
      { key: 'x\\TRUCK_INVENTORY.csv|29', number: 'C' },
      // On two lines of one form: neither is taken.
      { key: 'x\\TRUCK_INVENTORY.csv|40', number: 'D' },
      { key: 'x\\TRUCK_INVENTORY.csv|41', number: 'D' },
    ]);
    const service = new AssetRecordService({ $queryRaw, handoffRecord: { findMany } } as unknown as PrismaService, {} as AssetsService);
    const photos = ['11', '22', '33', '44'].map((id) => ({ url: `https://r2.example/media/${id}.jpg`, kind: null, formName: null, columnName: 'PHOTO' }));
    const pictures = await (service as unknown as { ownPictures: (code: string, photos: unknown, vehicle: boolean) => Promise<unknown> }).ownPictures('TST-1', photos, false);
    expect(pictures).toEqual([
      { url: 'https://r2.example/media/22.jpg', form: 'TRUCK INVENTORY', date: '2026-03-02', number: 'B' },
      { url: 'https://r2.example/media/11.jpg', form: 'TRUCK INVENTORY', date: '2026-01-02', number: 'A' },
    ]);
    const [args] = findMany.mock.calls[0] as [{ where: { recordKey: { in: string[] } } }];
    expect(args.where.recordKey.in.map((key) => key.split('|')[1])).toEqual(['5', '9', '30']);
  });

  it('pages the other pictures on its forms without its own', async () => {
    const service = new AssetRecordService({} as PrismaService, { readProfile: () => Promise.resolve({ category: 'FALL PROTECTION' }) } as unknown as AssetsService);
    const photo = (id: string) => ({ url: `https://r2.example/media/${id}.jpg`, kind: null, formName: 'TRUCK INVENTORY', columnName: 'PHOTO' });
    Object.assign(service, { photosOf: () => Promise.resolve(['33', '22', '11'].map(photo)), ownPictures: () => Promise.resolve([{ url: photo('22').url }]) });
    const { data } = await service.photos('TST-1', { page: 1, pageSize: 1 });
    expect(data.total).toBe(2);
    expect(data.items.map((item) => item.url)).toEqual([photo('33').url]);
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
