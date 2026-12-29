import { ConflictException } from '@nestjs/common';
import {
  SafetyRecordsService,
  applyLiveSafetyRecords,
  bbsRows,
} from './safety-records.service';
import { SafetyOpsService, applyLiveSafetyOps } from './safety-ops.service';
import { today } from './safety-input';
import type { BbsRecord } from './safety-records.data';
import type { ToolboxTalk } from './safety-ops.data';

const card = (
  id: string,
  dateOn: string,
  atRisk: boolean,
  extra: Partial<BbsRecord> = {},
) =>
  ({
    id,
    dateOn,
    date: '',
    atRisk,
    observer: 'A. LEE',
    technician: '',
    well: '',
    behavior: 'OBSERVATION',
    closed: !atRisk,
    retrain: false,
    follow: { type: 'NONE', assignedTo: '', dueDate: '', note: '' },
    ...extra,
  }) as BbsRecord;

describe('BBS list', () => {
  const month = today().slice(0, 7);
  const rows = [
    card('B', '2023-09-27', true),
    card('A', '2026-09-03', false),
    card('C', `${month}-01`, true),
    card('D', '2020-10-30', true),
  ];

  it('sorts on the real date both ways, with an id tie-break', () => {
    expect(bbsRows({}, rows).map((row) => row.id)).toEqual([
      'C',
      'A',
      'B',
      'D',
    ]);
    expect(
      bbsRows({ sort: 'newest', dir: 'asc' }, rows).map((row) => row.id),
    ).toEqual(['D', 'B', 'A', 'C']);
    expect(bbsRows({ sort: 'oldest' }, rows).map((row) => row.id)).toEqual([
      'D',
      'B',
      'A',
      'C',
    ]);
    expect(
      bbsRows({ sort: 'at-risk' }, [
        card('Y', '2026-01-01', true),
        card('X', '2026-01-01', true),
      ]).map((row) => row.id),
    ).toEqual(['Y', 'X']);
  });

  it('"At-risk this month" keeps only this yard month', () => {
    expect(bbsRows({ view: 'at-risk' }, rows).map((row) => row.id)).toEqual([
      'C',
    ]);
  });

  it('counts a follow-up only on cards made in the app', () => {
    const client = { readOnlyReason: 'Client history' };
    const mixed = [
      card('APP-OPEN', '2026-01-04', true),
      card('APP-DONE', '2026-01-03', true, { closed: true }),
      card('CLIENT-RISK', '2026-01-02', true, client),
      card('CLIENT-SAFE', '2026-01-01', false, client),
    ];
    const ids = (query: Record<string, string>) =>
      bbsRows(query, mixed).map((row) => row.id);
    expect(ids({ chip: 'follow-up' })).toEqual(['APP-OPEN']);
    expect(ids({ view: 'follow-ups' })).toEqual(['APP-OPEN']);
    expect(ids({ chip: 'closed' })).toEqual(['APP-DONE']);
    expect(ids({ chip: 'at-risk' })).toEqual([
      'APP-OPEN',
      'APP-DONE',
      'CLIENT-RISK',
    ]);
    applyLiveSafetyRecords({ observations: mixed });
    expect(new SafetyRecordsService().observations({}).summary).toMatchObject({
      followUp: 1,
      closed: 1,
    });
  });

  it('pages the whole list and reports the total', () => {
    applyLiveSafetyRecords({
      observations: Array.from({ length: 30 }, (_, i) =>
        card(`N${String(i).padStart(2, '0')}`, '2026-01-01', false),
      ),
    });
    const service = new SafetyRecordsService();
    const page2 = service.observations({ page: '2', pageSize: '24' });
    expect([page2.total, page2.items.length, page2.page]).toEqual([30, 6, 2]);
  });

  it('refuses changes to client cards and records who changed an app card', () => {
    applyLiveSafetyRecords({
      observations: [
        card('CLIENT', '2026-01-01', true, {
          readOnlyReason: 'Client history: read-only.',
        }),
      ],
    });
    const service = new SafetyRecordsService();
    expect(() => service.closeObservation('CLIENT', 'R. C.')).toThrow(
      ConflictException,
    );
    expect(() =>
      service.createObservation(
        { technician: 'b', behavior: 'x', date: '2020-01-01' },
        'R. C.',
      ),
    ).toThrow(ConflictException);
    const made = service.createObservation(
      { technician: 'Bo Ray', behavior: 'Line of fire', atRisk: true },
      'R. C.',
    );
    expect([made.observer, made.dateOn]).toEqual(['R. C.', today()]);
    const followed = service.assignFollowUp(
      made.id,
      { type: 'COACHING', assignedTo: 'K. B.' },
      'R. C.',
    );
    expect(followed.follow.assignedTo).toBe('K. B.');
    expect(followed.history?.[0].meta).toMatch(/^R\. C\. · /);
    service.closeObservation(made.id, 'R. C.');
    expect(() => service.closeObservation(made.id, 'R. C.')).toThrow(
      ConflictException,
    );
  });
});

describe('toolbox talks', () => {
  const roster = {
    id: 'TT-2025-0001',
    dateOn: '2025-01-14',
    topic: 'SAFETY MEETING',
    facilitator: 'K. B.',
    location: '—',
    signed: 2,
    expected: 0,
    status: 'COMPLETE',
    missing: false,
    absences: 0,
    requiredByOperator: false,
    inPacket: false,
    readOnlyReason: 'Client history: read-only.',
    attendance: [
      { name: 'A', signed: true },
      { name: 'B', signed: true },
    ],
  } as ToolboxTalk;

  it('shows no attendance rate without an expected count, and refuses edits to client rosters', () => {
    applyLiveSafetyOps({ talks: [roster] });
    const service = new SafetyOpsService();
    expect(service.talks({}).summary.rate).toBeNull();
    expect(() => service.addAttendee(roster.id, 'C', 'R. C.')).toThrow(
      ConflictException,
    );
    expect(() => service.completeTalk(roster.id, 'R. C.')).toThrow(
      ConflictException,
    );
  });

  it('needs a name, adds no signature, and completes once with attendees', () => {
    applyLiveSafetyOps({ talks: [] });
    const service = new SafetyOpsService();
    expect(() =>
      service.createTalk({ topic: 'LOTO', date: '2020-01-01' }, 'R. C.'),
    ).toThrow(ConflictException);
    const talk = service.createTalk({ topic: 'LOTO', expected: 2 }, 'R. C.');
    expect(() => service.completeTalk(talk.id, 'R. C.')).toThrow(
      ConflictException,
    );
    expect(() => service.addAttendee(talk.id, '  ', 'R. C.')).toThrow();
    const added = service.addAttendee(talk.id, 'Bo Ray', 'R. C.');
    expect(added.attendance[0]).toMatchObject({
      name: 'BO RAY',
      signed: false,
      gps: '—',
      method: 'ADDED BY R. C.',
    });
    expect(service.talks({}).summary).toMatchObject({
      rate: 50,
      signed: 1,
      expected: 2,
    });
    const done = service.completeTalk(talk.id, 'R. C.');
    expect([done.status, done.missing, done.absences]).toEqual([
      'COMPLETE',
      true,
      1,
    ]);
    expect(() => service.completeTalk(talk.id, 'R. C.')).toThrow(
      ConflictException,
    );
  });
});
