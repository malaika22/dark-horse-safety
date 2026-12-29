import { ConflictException } from '@nestjs/common';
import { dashboardFigures, lastRecordable } from './safety-live.sync';
import {
  SafetyRecordsService,
  applyLiveSafetyRecords,
} from './safety-records.service';
import { eventDay, oshaRate, today } from './safety-input';
import type { BbsRecord, IncidentRecord } from './safety-records.data';
import type { OshaFacts } from './safety-library.data';

const now = new Date('2026-12-28T18:00:00Z');
const counts = {
  hoursRolling: 26966,
  cycle: 'C1',
  bbsTechs: 0,
  activeTechs: 0,
  inspectionsDone: 0,
  inspectionsDue: 0,
  trained: 0,
  cycleWorkOrders: 0,
  docsMissing: 0,
};

const incident = (
  id: string,
  when: string,
  extra: Partial<IncidentRecord> = {},
  osha: Record<string, unknown> = {},
) =>
  ({
    id,
    date: '',
    location: 'YARD',
    well: 'YARD',
    status: 'RECORDED',
    open: false,
    recordable: false,
    detail: {
      when,
      what: 'Cut on hand',
      headline: id,
      people: [{ name: 'Pat Doe', role: 'EMPLOYEE' }],
      audit: [],
      osha: { recordable: 'UNKNOWN', daysAway: 0, daysRestricted: 0, ...osha },
    },
    ...extra,
  }) as unknown as IncidentRecord;

const card = (id: string, dateOn: string, labels: string[]) =>
  ({
    id,
    dateOn,
    atRisk: true,
    behavior: 'OBSERVATION',
    scorecard: [
      {
        group: 'G',
        rows: labels.map((label) => ({ label, result: 'AT-RISK' })),
      },
    ],
  }) as unknown as BbsRecord;

describe('OSHA helpers', () => {
  it('rates cases per 200,000 hours, and gives no rate without hours', () => {
    expect(oshaRate(2, 26966)).toBe(14.8);
    expect(oshaRate(0, 26966)).toBe(0);
    expect(oshaRate(1, 0)).toBeNull();
  });

  it('reads the yard day: date-only values keep their day, times move to Texas', () => {
    expect(eventDay('2026-09-03')).toBe('2026-09-03');
    expect(eventDay('2026-09-03T00:00:00.000Z')).toBe('2026-09-03');
    expect(eventDay('2026-09-04T03:00:00Z')).toBe('2026-09-03');
    expect(eventDay('SEP 3, 9:41 AM')).toBeNull();
  });
});

describe('dashboardFigures record', () => {
  it('counts recordables in the same rolling 12 months as the hours, and YTD separately', () => {
    const rows = [
      incident(
        'OLD',
        '2025-06-01',
        { recordable: true },
        { recordable: 'YES', daysRestricted: 3 },
      ),
      incident(
        'NEW',
        '2026-02-01',
        { recordable: true },
        { recordable: 'YES' },
      ),
      incident(
        'LAST',
        '2025-12-30',
        { recordable: true },
        { recordable: 'YES', daysAway: 2 },
      ),
    ];
    const record = dashboardFigures(rows, [], [], [], counts, now).record;
    expect([record.recordables, record.ytd, record.dartCases]).toEqual([
      2, 1, 1,
    ]);
    expect(record.trir).toBe(oshaRate(2, 26966));
    expect(record.dart).toBe(oshaRate(1, 26966));
    expect(record.daysSince).toBe(330);
    expect(record.since).toBe('FEB 1, 2026 · NEW');
  });

  it('shows no rate while incidents are unclassified, or when there are no hours', () => {
    const unclassified = dashboardFigures(
      [incident('A', '2026-09-03')],
      [],
      [],
      [],
      counts,
      now,
    ).record;
    expect([
      unclassified.trir,
      unclassified.dart,
      unclassified.unclassified,
    ]).toEqual([null, null, 1]);
    const classified = dashboardFigures(
      [incident('A', '2026-09-03', {}, { recordable: 'NO' })],
      [],
      [],
      [],
      counts,
      now,
    ).record;
    expect(classified.trir).toBe(0);
    const noHours = dashboardFigures(
      [],
      [],
      [],
      [],
      { ...counts, hoursRolling: 0 },
      now,
    ).record;
    expect([noHours.trir, noHours.hours]).toEqual([null, null]);
  });

  it('never calls an imported incident closed', () => {
    const rows = [
      incident('A', '2026-03-01'),
      incident('B', '2026-04-01', { open: true, status: 'OPEN' }),
      incident('C', '2026-05-01', { status: 'CLOSED' }),
    ];
    expect(dashboardFigures(rows, [], [], [], counts, now).incidents).toEqual({
      logged: 3,
      open: 1,
      recordable: 0,
      closed: 1,
      noStatus: 1,
    });
  });

  it('groups the last 30 yard days of at-risk cards by the items ticked', () => {
    const cards = [
      card('1', '2026-12-27', ['PROPER PPE', 'EYE / HEAD']),
      card('2', '2026-11-29', ['PROPER PPE']),
      card('3', '2026-11-28', ['WORK PERMIT / JSA']),
    ];
    const bbs = dashboardFigures([], cards, [], [], counts, now).behaviours;
    expect(bbs).toEqual({
      from: '2026-11-29',
      to: '2026-12-28',
      cards: 2,
      items: [
        { name: 'PROPER PPE', count: 2 },
        { name: 'EYE / HEAD', count: 1 },
      ],
    });
  });
});

describe('OSHA log', () => {
  const facts: OshaFacts = {
    name: null,
    address: null,
    naics: null,
    executive: null,
    employees: null,
    employeesSource: 'NO TIME ENTRIES',
    hours: 26466,
  };
  const year = Number(today().slice(0, 4));
  const service = new SafetyRecordsService(
    ...([] as unknown as ConstructorParameters<typeof SafetyRecordsService>),
  );
  applyLiveSafetyRecords({
    incidents: [
      incident(
        'I-1',
        `${year - 1}-07-04`,
        { recordable: true },
        { recordable: 'YES' },
      ),
      incident(
        'I-2',
        `${year - 1}-08-01`,
        { recordable: true },
        { recordable: 'YES' },
      ),
      incident('I-3', `${year - 1}-09-01`),
    ],
  });

  it('files a case on the log of the year the incident happened, and only recordable incidents', () => {
    const added = service.addOshaCase(
      { incidentId: 'I-1', classification: 'DAYS AWAY', daysAway: 3 },
      'A. ADMIN',
    );
    expect([added.year, added.id, added.description]).toEqual([
      year - 1,
      `${year - 1}-001`,
      'Only admins can see this',
    ]);
    service.addOshaCase(
      {
        incidentId: 'I-2',
        classification: 'RESTRICTED / TRANSFER',
        daysRestricted: 2,
      },
      'A. ADMIN',
    );
    expect(() =>
      service.addOshaCase(
        { incidentId: 'I-3', classification: 'DAYS AWAY' },
        'A. ADMIN',
      ),
    ).toThrow(ConflictException);
    expect(() =>
      service.addOshaCase(
        { incidentId: 'I-1', classification: 'DAYS AWAY' },
        'A. ADMIN',
      ),
    ).toThrow(ConflictException);
  });

  it("rates the year's cases on that year's hours, with DART counting restricted cases", () => {
    const log = service.osha(year - 1, {}, facts);
    expect([
      log.summary.recordables,
      log.summary.dartCases,
      log.summary.trir,
      log.summary.dart,
    ]).toEqual([2, 2, oshaRate(2, 26466), oshaRate(2, 26466)]);
    expect([
      log.company.certifyBy,
      log.company.postWindow,
      log.company.complete,
    ]).toEqual([`FEB 1, ${year}`, `FEB 1 – APR 30, ${year}`, true]);
    expect(
      service.osha(year, {}, { ...facts, hours: 0 }).summary.trir,
    ).toBeNull();
  });

  it('hides privacy names, shows injury text to admins only, and records who changed the case', () => {
    service.markPrivacy(`${year - 1}-001`, { privacy: true }, 'A. ADMIN');
    expect(() =>
      service.markPrivacy(`${year - 1}-001`, { privacy: true }, 'A. ADMIN'),
    ).toThrow(ConflictException);
    const row = service
      .osha(year - 1, {}, facts)
      .items.find((item) => item.id === `${year - 1}-001`)!;
    expect([row.employee, row.description, row.history?.[0]?.text]).toEqual([
      'PRIVACY CASE',
      'Only admins can see this',
      'MARKED PRIVACY CASE',
    ]);
    expect(
      service.osha(year - 1, { q: 'pat' }, facts).items.map((item) => item.id),
    ).toEqual([`${year - 1}-002`]);
    expect(
      service
        .osha(year - 1, {}, facts, true)
        .items.find((item) => item.id === `${year - 1}-002`)?.description,
    ).toBe('Cut on hand');
  });

  it('certifies a finished year once, as the signed-in admin', () => {
    expect(() =>
      service.certify300A(year, { title: 'President' }, 'A. ADMIN'),
    ).toThrow(ConflictException);
    const done = service.certify300A(
      year - 1,
      { title: 'President' },
      'A. ADMIN',
    );
    expect([done.name, done.title]).toEqual(['A. ADMIN', 'PRESIDENT']);
    expect(() =>
      service.certify300A(year - 1, { title: 'President' }, 'B. OTHER'),
    ).toThrow(ConflictException);
  });
});

describe('dashboardFigures documents', () => {
  it('counts documents expiring within 30 yard days (or expired) as of today', () => {
    const docs = [
      { expiresOn: '2027-01-27', expiring: false },
      { expiresOn: '2027-01-28', expiring: true },
      { expiresOn: '2026-12-01', expiring: false },
      { expiresOn: null, expiring: true },
    ];
    expect(
      dashboardFigures([], [], docs as never, [], counts, now).documents
        .expiring,
    ).toBe(2);
  });
});

it('counts the days since the newest recordable incident, and makes none up when there is none', () => {
  const now = new Date('2026-09-10T18:00:00Z');
  const rows = [incident('OLD', '2026-08-01', { recordable: true }), incident('NEW', '2026-09-03', { recordable: true }), incident('NOT', '2026-09-08')];
  expect(lastRecordable(rows, now)).toEqual({ id: 'NEW', day: '2026-09-03', days: 7 });
  expect(lastRecordable([incident('NOT', '2026-09-08')], now)).toBeNull();
});
