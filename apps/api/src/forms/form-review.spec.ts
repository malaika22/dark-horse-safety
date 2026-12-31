import { normalizeDefinition, wouldEmpty } from '../mobile/mobile-form-schema';
import type { PermitRecord } from '../safety/records/permits.data';
import { withForms } from '../safety/records/safety-ops.service';
import { phoneReview, reviewOf, roundsOf, sectionsOf, sectionStates, tooLate } from './form-review';
import { formChanges, type AppRound } from './form-view';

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
    expect(phoneReview(rows)).toEqual({ state, round, reason, decidedAt: state === 'WAITING' ? null : at, decidedBy: state === 'WAITING' ? null : expect.any(String) });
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

  it('a decision on a round that is not the newest is refused, whatever state both are in', () => {
    const second = reviewOf([row(1, 'RETURNED', true)]);
    expect(tooLate(second, 'WAITING')).toBeNull();
    expect(tooLate(second, 'WAITING', 2)).toBeNull();
    expect(tooLate(second, 'WAITING', 1)).toMatch(/sent this form again/);
    const again = reviewOf([row(1, 'RETURNED', true), row(2, 'RETURNED')]);
    expect(tooLate(again, 'RETURNED', 1)).toMatch(/sent this form again/);
    expect(tooLate(again, 'WAITING', 2)).toMatch(/already returned/);
    expect(tooLate(reviewOf([row(1, 'RETURNED', true), row(2, 'APPROVED')]), 'WAITING', 1)).toMatch(/already approved/);
  });

  it('lists every round with its decisions, newest first', () => {
    const filed = new Date('2099-01-01T12:00:00.000Z');
    expect(roundsOf([], filed)).toEqual([{ round: 1, sentAt: filed, decisions: [] }]);
    const rounds = roundsOf([row(1, 'RETURNED', true), row(2, 'RETURNED', true), row(2, 'APPROVED')], filed);
    expect(rounds.map((one) => [one.round, one.sentAt, one.decisions.map((decision) => decision.decision)])).toEqual([
      [2, at, ['RETURNED', 'APPROVED']],
      [1, filed, ['RETURNED']],
    ]);
  });
});

describe('the sections of a filed form', () => {
  const definition = normalizeDefinition([
    { id: 'job', title: 'Job', fields: [{ id: 'site', type: 'TEXT', label: 'Site', required: true }] },
    { id: 'risk', title: 'Hazards', fields: [{ id: 'h2s', type: 'TEXT', label: 'H2S', required: true }] },
    { id: 'sign', title: 'Sign-off', fields: [{ id: 'by', type: 'SIGNATURE', label: 'Signature', required: true }] },
    { id: 'read', title: 'Read this', fields: [{ id: 'text', type: 'STATIC_TEXT', label: 'Words' }] },
  ]);
  const keys = definition.sections.map((section) => section.key);

  it('say how each one stands; one with nothing to answer is left out', () => {
    const states = (values: object, toCorrect: string[] = []) => sectionStates(definition, values as Record<string, unknown>, toCorrect).map((section) => [section.title, section.state]);
    expect(states({ site: 'QA', h2s: 'QA', by: '/uploads/s.png' })).toEqual([['Job', 'COMPLETE'], ['Hazards', 'COMPLETE'], ['Sign-off', 'COMPLETE']]);
    expect(states({ site: '' }, [keys[1]])).toEqual([['Job', 'INCOMPLETE'], ['Hazards', 'NEEDS_CORRECTION'], ['Sign-off', 'NOT_SIGNED']]);
  });

  it('are named in the order of the form, and one it no longer has is left out', () => {
    expect(sectionsOf(definition, [keys[1], 'gone', keys[0]]).map((section) => section.title)).toEqual(['Job', 'Hazards']);
    expect(sectionsOf(definition)).toEqual([]);
  });
});

describe('what changed between two rounds', () => {
  const definition = normalizeDefinition([
    { id: 's', title: 'Checks', fields: [
      { id: 'walked', type: 'CHECKBOX', label: 'Area walked?' },
      { id: 'note', type: 'TEXT', label: 'Notes' },
      { id: 'site', type: 'PHOTO', label: 'Site' },
      { id: 'read', type: 'STATIC_TEXT', label: 'Read this' },
    ] },
  ]);
  const round = (values: Record<string, unknown>, signatureUrl?: string): AppRound => ({ definition, values, signatureUrl });

  it('is nothing for the same answers', () => {
    expect(formChanges(round({ walked: true, note: ' QA ' }, '/s.png'), round({ note: 'QA', walked: true }, '/s.png'))).toEqual([]);
  });

  it('is the answers that differ, in the order of the form, with both versions', () => {
    const changes = formChanges(round({ walked: false, note: 'QA', gone: 'QA OLD' }, '/1.png'), round({ walked: true, note: 'QA', site: '/new.jpg' }, '/2.png'));
    const photo = (url: string) => ({ text: null, photos: [{ url }] });
    const said = (text: string | null) => ({ text, photos: [] });
    expect(changes).toEqual([
      { section: 'Checks', question: 'Area walked?', kind: 'yesno', before: said('NO'), after: said('YES') },
      { section: 'Checks', question: 'Site', kind: 'photo', before: said(null), after: photo('/new.jpg') },
      { section: 'Other answers', question: 'gone', kind: 'text', before: said('QA OLD'), after: said(null) },
      { section: 'Signature', question: 'Signature', kind: 'signature', before: photo('/1.png'), after: photo('/2.png') },
    ]);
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
