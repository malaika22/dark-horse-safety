import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UnaccountedListQueryDto } from './unaccounted.controller';
import {
  effectiveStatus,
  isUnconfirmed,
  locateDaysLeft,
  missingList,
  reportOpenCase,
  yardQuarter,
  type MissingView,
} from './unaccounted.service';
import type { UnaccountedAsset } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { ruleAppliesTo } from '../equipment-rules/equipment-rules.service';

describe('unaccounted equipment helpers', () => {
  it('takes the quarter from the yard day, not UTC', () => {
    expect(yardQuarter('2026-12-31')).toEqual({
      label: 'Q4 2026',
      from: '2026-10-01',
      to: '2026-12-31',
    });
    expect(yardQuarter('2027-01-01')).toEqual({
      label: 'Q1 2027',
      from: '2027-01-01',
      to: '2027-03-31',
    });
    expect(yardQuarter('2024-02-10').to).toBe('2024-03-31');
    // 7 pm Dec 31 in Texas is already Jan 1 in UTC: still Q4.
    expect(
      yardQuarter(
        new Date('2027-01-01T01:00:00Z').toLocaleDateString('en-CA', {
          timeZone: 'America/Chicago',
        }),
      ).label,
    ).toBe('Q4 2026');
  });

  it('counts the locate window in yard days', () => {
    // Reported 11 pm Texas on Dec 1 (05:00 UTC Dec 2): the window starts on the Texas day Dec 1.
    expect(
      locateDaysLeft(new Date('2026-12-02T05:00:00Z'), 14, '2026-12-01'),
    ).toBe(14);
    expect(
      locateDaysLeft(new Date('2026-12-02T05:00:00Z'), 14, '2026-12-15'),
    ).toBe(0);
    expect(
      locateDaysLeft(new Date('2026-12-02T05:00:00Z'), 14, '2026-12-16'),
    ).toBe(-1);
    // A client date-only value keeps its UTC day.
    expect(
      locateDaysLeft(new Date('2026-08-05T00:00:00Z'), 14, '2026-08-19'),
    ).toBe(0);
  });

  it('works out overdue on read and leaves other statuses alone', () => {
    expect(effectiveStatus('LOCATING', -1)).toBe('OVERDUE');
    expect(effectiveStatus('OVERDUE', 3)).toBe('LOCATING');
    expect(effectiveStatus('CHARGE_PENDING', -9)).toBe('CHARGE_PENDING');
    expect(effectiveStatus('WRITTEN_OFF', -9)).toBe('WRITTEN_OFF');
  });

  it('lists every case not recovered by default, and counts each filter as the rows it gives', () => {
    const line = (entry: string) => [{ at: '', entry }];
    const row = (id: string, status: string, entry: string, lastTruck: string | null = 'TST-T1') =>
      ({ id, status, lastTruck, lastSeenBy: 'A TESTER', history: line(entry) }) as unknown as UnaccountedAsset;
    const rows = [
      row('u1', 'LOCATING', 'CLIENT REGISTER: LAST SEEN 2026-08-01'),
      row('u2', 'LOCATING', 'REPORTED MISSING', 'TST-T2'),
      row('u3', 'WRITTEN_OFF', 'WRITTEN OFF: RUN OVER', null),
      row('u4', 'RECOVERED', 'MARKED RECOVERED'),
    ];
    const ids = (view: MissingView) => missingList(rows, view).rows.map((one) => one.id);
    expect(ids({})).toEqual(['u1', 'u2', 'u3']);
    expect(ids({ status: 'OPEN' })).toEqual(['u2']);
    expect(ids({ status: 'UNCONFIRMED' })).toEqual(['u1']);
    expect(ids({ status: 'ALL' })).toHaveLength(4);
    expect(ids({ truck: 'TST-T1' })).toEqual(['u1']);
    for (const view of [{}, { truck: 'TST-T1' }] as MissingView[])
      for (const choice of missingList(rows, view).choices.status) expect([choice.value, choice.n]).toEqual([choice.value, ids({ ...view, status: choice.value }).length]);
  });
});

describe('not confirmed is not missing', () => {
  const register = {
    at: '2026-08-01T00:00:00.000Z',
    entry: 'CLIENT REGISTER: LAST SEEN 2026-08-01',
  };
  const open = {
    id: 'u1',
    assetCode: 'TST-1',
    status: 'LOCATING',
    lastTruck: 'TST-T1',
    lastHolder: null,
    history: [register],
  } as unknown as UnaccountedAsset;

  it('is only so while the register is the one source and the case is open', () => {
    expect(isUnconfirmed(open)).toBe(true);
    expect(
      isUnconfirmed({
        ...open,
        history: [register, { at: '', entry: 'LOCATE WINDOW EXTENDED 7 DAYS' }],
      }),
    ).toBe(true);
    expect(
      isUnconfirmed({
        ...open,
        history: [register, { at: '', entry: 'REPORTED MISSING' }],
      }),
    ).toBe(false);
    expect(
      isUnconfirmed({
        ...open,
        history: [
          { at: '', entry: 'REPORTED MISSING FROM TST-T1 BY A TESTER' },
        ],
      }),
    ).toBe(false);
    expect(isUnconfirmed({ ...open, status: 'WRITTEN_OFF' })).toBe(false);
    expect(isUnconfirmed({ ...open, history: null })).toBe(false);
  });

  it('turns into a reported case, with its own window and its register lines kept', async () => {
    const update = jest.fn();
    await reportOpenCase(
      { unaccountedAsset: { update } } as unknown as PrismaService,
      open,
      { by: ' FROM TST-T2 BY A TESTER', truck: 'TST-T2' },
    );
    const [{ data }] = update.mock.calls[0] as [
      {
        data: { lastTruck: string; markedMissingAt: Date; history: unknown[] };
      },
    ];
    expect(data).toMatchObject({
      lastTruck: 'TST-T2',
      lastHolder: null,
      locateDays: 14,
    });
    expect(data).not.toHaveProperty('replacementValue');
    expect(data.history).toMatchObject([
      register,
      { entry: 'REPORTED MISSING FROM TST-T2 BY A TESTER' },
    ]);
  });

  it('refuses a second report', async () => {
    const twice = {
      ...open,
      history: [register, { at: '', entry: 'REPORTED MISSING' }],
    };
    await expect(
      reportOpenCase({} as PrismaService, twice, { by: '' }),
    ).rejects.toThrow('already on the unaccounted list');
  });
});

describe('list tabs', () => {
  it('lets the list be asked for each tab the page has', () => {
    const allowed = (status: string) =>
      validateSync(plainToInstance(UnaccountedListQueryDto, { status }))
        .length === 0;
    for (const status of [
      'ALL',
      'UNCONFIRMED',
      'OPEN',
      'CHARGE_PENDING',
      'WRITTEN_OFF',
      'RECOVERED',
    ])
      expect([status, allowed(status)]).toEqual([status, true]);
    expect(allowed('LOST')).toBe(false);
  });
});

describe('equipment rule job type match', () => {
  it('matches one of the work order job types exactly', () => {
    expect(ruleAppliesTo('CONFINED SPACE', 'MAINTENANCE; Confined Space')).toBe(
      true,
    );
    expect(ruleAppliesTo('TRAINING', 'TRAINING & COMPLIANCE')).toBe(false);
    expect(ruleAppliesTo('HOT WORK', null)).toBe(false);
    expect(ruleAppliesTo('SITE SAFETY / STANBY', 'Site Safety / Standby')).toBe(true);
  });
});
