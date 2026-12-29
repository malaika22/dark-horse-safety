import { normalizeDefinition, wouldEmpty } from '../mobile/mobile-form-schema';
import type { PermitRecord } from '../safety/records/permits.data';
import { withForms } from '../safety/records/safety-ops.service';
import { phoneReview, reviewOf, tooLate } from './form-review';

const at = new Date('2099-01-02T12:00:00.000Z');
const row = (round: number, decision: 'APPROVED' | 'RETURNED', ended = false) => ({
  round, decision, reason: decision === 'RETURNED' ? `QA reason ${round}` : null, decidedAt: at, decidedByName: 'Q. BOSS', endedAt: ended ? at : null,
});

describe('where a filed form stands', () => {
  it.each([
    ['nobody decided', [], 'WAITING', 1, null],
    ['returned', [row(1, 'RETURNED')], 'RETURNED', 1, 'QA reason 1'],
    ['sent again', [row(1, 'RETURNED', true)], 'WAITING', 2, null],
    ['returned twice', [row(2, 'RETURNED'), row(1, 'RETURNED', true)], 'RETURNED', 2, 'QA reason 2'],
    ['approved after a correction', [row(1, 'RETURNED', true), row(2, 'APPROVED')], 'APPROVED', 2, null],
    ['approved after all, never sent again', [row(1, 'RETURNED', true), row(1, 'APPROVED')], 'APPROVED', 1, null],
  ])('%s', (_name, rows, state, round, reason) => {
    expect(phoneReview(rows)).toEqual({ state, round, reason, decidedAt: state === 'WAITING' ? null : at });
  });

  it('a decision made on something that has moved is refused, and says who was first', () => {
    const waiting = reviewOf([]);
    const returned = reviewOf([row(1, 'RETURNED')]);
    const approved = reviewOf([row(1, 'APPROVED')]);
    expect(tooLate(waiting, 'WAITING')).toBeNull();
    expect(tooLate(returned, 'RETURNED')).toBeNull();
    expect(tooLate(returned, 'WAITING')).toBe('Q. BOSS already returned this form. It waits for the technician.');
    expect(tooLate(approved, 'WAITING')).toBe('Q. BOSS already approved this form.');
    expect(tooLate(approved, 'RETURNED')).toBe('Q. BOSS already approved this form.');
    expect(tooLate(waiting, 'RETURNED')).toMatch(/sent this form again/);
  });
});

describe('one form shape', () => {
  const sections = [{ id: 's', title: 'Job', fields: [{ id: 'hazard', type: 'TEXT', label: 'Hazard' }] }];

  it('reads the list and the older { sections } the same way', () => {
    expect(normalizeDefinition(sections).sections[0].fields[0].key).toBe('hazard');
    expect(normalizeDefinition({ sections })).toEqual(normalizeDefinition(sections));
    expect(normalizeDefinition(null).sections).toEqual([]);
  });

  it('knows a save that would remove every question', () => {
    expect(wouldEmpty(sections, [])).toBe(true);
    expect(wouldEmpty({ sections }, [{ id: 's', title: 'Job', fields: [] }])).toBe(true);
    expect(wouldEmpty(sections, { sections })).toBe(false);
    expect(wouldEmpty([], [])).toBe(false);
  });
});

describe('forms from the app on the permits page', () => {
  const permit = (more: Partial<PermitRecord>) => ({ id: 'SFS-1', status: 'PENDING', history: [], expiresAt: '', ...more }) as PermitRecord;

  it('take their review from the form, and keep an extension made on the page', () => {
    const filed = { title: 'SUBMITTED FROM MOBILE · SFS-1', meta: 'Q. TECH', badge: 'SUBMITTED' };
    const extended = { title: 'PERMIT EXTENDED', meta: 'Q. BOSS', badge: 'EXTENDED' };
    const approved = { title: 'APPROVED · V1', meta: 'Q. BOSS', badge: 'APPROVED' };
    const kept = permit({ status: 'PENDING', expiresAt: '2099-01-03T00:00:00.000Z', history: [extended, filed] });
    const other = permit({ id: 'PTW-APP-1', status: 'IN QUEUE' });
    const rows = withForms([permit({ status: 'APPROVED', history: [approved, filed] }), permit({ id: 'SFS-2' })], [kept, other]);
    expect(rows.map((item) => [item.id, item.status])).toEqual([['SFS-2', 'PENDING'], ['SFS-1', 'APPROVED'], ['PTW-APP-1', 'IN QUEUE']]);
    expect(rows[1]).toMatchObject({ expiresAt: '2099-01-03T00:00:00.000Z', history: [extended, approved, filed] });
    expect(kept.status).toBe('PENDING');
  });
});
