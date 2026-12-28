import { PayCycleStatus } from '@prisma/client';
import {
  canLock,
  cycleStatus,
  cycleStatusLabel,
  cyclesAfter,
  daysRemaining,
} from './cycle-calendar';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('cyclesAfter', () => {
  it('fills 14-day Sunday–Saturday cycles after the client data, coded by the end-date year', () => {
    const out = cyclesAfter(
      { code: '2026-20', endDate: d('2026-10-03') },
      '2026-12-27',
    );
    expect(out.map((c) => c.code)).toEqual([
      '2026-21',
      '2026-22',
      '2026-23',
      '2026-24',
      '2026-25',
      '2026-26',
      '2027-01',
    ]);
    expect(out[0].startDate.toISOString().slice(0, 10)).toBe('2026-10-04');
    expect(out[6].startDate.toISOString().slice(0, 10)).toBe('2026-12-27');
    expect(out[6].endDate.toISOString().slice(0, 10)).toBe('2027-01-09');
    expect(out[6].cycleNumber).toBe(1);
    for (const c of out) {
      expect(c.startDate.getUTCDay()).toBe(0);
      expect(c.endDate.getUTCDay()).toBe(6);
    }
  });

  it('adds nothing while the last cycle still holds today', () => {
    expect(
      cyclesAfter({ code: '2026-20', endDate: d('2026-10-03') }, '2026-10-03'),
    ).toEqual([]);
  });
});

describe('cycleStatus / daysRemaining (yard day)', () => {
  const c = {
    startDate: d('2026-09-20'),
    endDate: d('2026-10-03'),
    status: PayCycleStatus.OPEN,
    closedAt: null,
  };
  it('counts the last day as open, an unlocked past cycle as ended and the stored lock as locked', () => {
    expect(cycleStatus(c, '2026-10-03')).toBe('OPEN');
    expect(cycleStatus(c, '2026-10-04')).toBe('ENDED');
    expect(cycleStatus(c, '2026-09-19')).toBe('UPCOMING');
    expect(
      cycleStatus({ ...c, status: PayCycleStatus.CLOSED }, '2026-09-25'),
    ).toBe('LOCKED');
    expect(cycleStatus({ ...c, closedAt: new Date() }, '2026-10-10')).toBe(
      'LOCKED',
    );
    expect(cycleStatusLabel('ENDED')).toBe('ENDED – NOT LOCKED');
    expect(['OPEN', 'ENDED', 'UPCOMING', 'LOCKED'].map((s) => canLock(s as never))).toEqual([true, true, false, false]);
    expect(daysRemaining(c.endDate, '2026-10-03')).toBe(1);
    expect(daysRemaining(c.endDate, '2026-09-20')).toBe(14);
  });
});
