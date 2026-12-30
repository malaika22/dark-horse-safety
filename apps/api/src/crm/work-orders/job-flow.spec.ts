import type { DispatchAssignmentStatus } from '@prisma/client';
import { assertNotClientRecord, clientRecordReason, isClientRecord } from '../../common/client-record';
import { JOB_MOVES, JOB_STATUSES, dispatchRefusal, judgeMove, nextStep, shownStatus, shownStatusWhere, whatIsMissing, type JobMove, type JobStatus } from './job-flow';

/** The agreed table, written out a second time: a column per status, "x" where the move is allowed. */
const ALLOWED: Record<JobMove, string> = {
  //              DRAFT PENDING OPEN IN_PROGRESS ON_HOLD COMPLETE ARCHIVED
  READY:         '  x      x     .       .          .       .        .',
  ACCEPT:        '  x      x     x       x          .       .        .',
  START:         '  x      x     x       .          .       .        .',
  CLOSEOUT_SENT: '  x      x     x       x          .       .        .',
  HOLD:          '  x      x     x       x          .       .        .',
  RELEASE:       '  .      .     .       .          x       .        .',
  CANCEL:        '  x      x     x       x          x       .        .',
  COMPLETE:      '  .      .     x       x          .       .        .',
  COMPLETE_BY_ITSELF: '.   .     x       x          .       .        .',
};
const pairs = (Object.keys(ALLOWED) as JobMove[]).flatMap((move) =>
  ALLOWED[move].trim().split(/\s+/).map((mark, index) => [move, JOB_STATUSES[index], mark === 'x'] as [JobMove, JobStatus, boolean]),
);

describe('the moves of a job', () => {
  it('covers every status with every move', () => {
    expect(Object.keys(JOB_MOVES).sort()).toEqual(Object.keys(ALLOWED).sort());
    expect(pairs).toHaveLength(Object.keys(ALLOWED).length * JOB_STATUSES.length);
  });

  it.each(pairs)('%s from %s: allowed %s', (move, status, allowed) => {
    expect(judgeMove('WO-1', status, move).ok).toBe(allowed);
  });

  it('nothing leaves a finished or cancelled job', () => {
    for (const rule of Object.values(JOB_MOVES)) expect(rule.from).not.toEqual(expect.arrayContaining(['COMPLETE']));
    for (const rule of Object.values(JOB_MOVES)) expect(rule.from).not.toEqual(expect.arrayContaining(['ARCHIVED']));
  });

  it('a refusal says why in plain words', () => {
    expect(judgeMove('WO-1', 'ON_HOLD', 'ACCEPT')).toEqual({ ok: false, message: "WO-1 is on hold, so it can't be accepted. The office has to release it first." });
    expect(judgeMove('WO-1', 'ON_HOLD', 'HOLD')).toEqual({ ok: false, message: "WO-1 is already on hold, so it can't be put on hold." });
    expect(judgeMove('WO-1', 'ARCHIVED', 'START')).toEqual({ ok: false, message: "WO-1 is cancelled, so it can't be started." });
    expect(judgeMove('WO-1', 'NEEDS_REVIEW', 'RELEASE')).toEqual({ ok: false, message: "WO-1 is needs review, so it can't be released." });
  });

  it('only a hold and a cancel need a reason; only managers hold, release, cancel and approve', () => {
    const where = (test: (move: JobMove) => boolean) => (Object.keys(JOB_MOVES) as JobMove[]).filter(test).sort();
    expect(where((move) => JOB_MOVES[move].reasonRequired)).toEqual(['CANCEL', 'HOLD']);
    expect(where((move) => JOB_MOVES[move].by.includes('TECHNICIAN'))).toEqual(['ACCEPT', 'CLOSEOUT_SENT', 'START']);
    expect(where((move) => JOB_MOVES[move].by.includes('SYSTEM'))).toEqual(['COMPLETE_BY_ITSELF']);
  });
});

describe('the status people see', () => {
  const job = (status: string, assignments: string[] = [], closeout: string | null = null) => ({ status, assignments, closeout });

  it.each([
    [job('DRAFT', ['ACCEPTED']), 'DRAFT'],
    [job('OPEN'), 'OPEN'],
    [job('OPEN', ['POSTED', 'DECLINED']), 'OPEN'],
    [job('OPEN', ['POSTED', 'ACCEPTED']), 'SCHEDULED'],
    [job('IN_PROGRESS', ['ACCEPTED']), 'IN_PROGRESS'],
    [job('IN_PROGRESS', ['ACCEPTED'], 'PENDING'), 'WAITING_REVIEW'],
    [job('IN_PROGRESS', ['ACCEPTED'], 'HELD'), 'WAITING_REVIEW'],
    // Returned for correction: the technician has it again.
    [job('IN_PROGRESS', ['ACCEPTED'], 'RETURNED'), 'IN_PROGRESS'],
    // Accepted, and the ticket or a form is still open.
    [job('IN_PROGRESS', ['ACCEPTED'], 'ACCEPTED'), 'WAITING_REVIEW'],
    [job('OPEN', ['ACCEPTED'], 'PENDING'), 'WAITING_REVIEW'],
    [job('ON_HOLD', ['ACCEPTED'], 'PENDING'), 'ON_HOLD'],
    [job('COMPLETE', ['ACCEPTED'], 'ACCEPTED'), 'COMPLETE'],
    [job('ARCHIVED', ['ACCEPTED']), 'ARCHIVED'],
  ])('%j reads %s', (facts, shown) => {
    expect(shownStatus(facts)).toBe(shown);
  });

  it('a label of a client job wins over its stored status', () => {
    expect(shownStatus({ ...job('COMPLETE'), jobLabel: 'NO_PAPERWORK' })).toBe('NO_PAPERWORK');
    expect(shownStatus({ ...job('COMPLETE', ['ACCEPTED']), jobLabel: 'SCHEDULED' })).toBe('SCHEDULED');
  });

  it('the filter asks for the same thing', () => {
    expect(shownStatusWhere('ON_HOLD')).toEqual({ status: 'ON_HOLD' });
    expect(shownStatusWhere('OPEN')).toMatchObject({ status: 'OPEN', NOT: [{ closeoutReviews: expect.anything() as unknown }, { dispatchAssignments: { some: { status: 'ACCEPTED' } } }] });
    expect(shownStatusWhere('SCHEDULED')).toMatchObject({ status: 'OPEN', dispatchAssignments: { some: { status: 'ACCEPTED' } } });
    expect(shownStatusWhere('WAITING_REVIEW')).toMatchObject({ status: { in: ['OPEN', 'IN_PROGRESS'] }, closeoutReviews: { some: { status: { in: ['PENDING', 'HELD', 'ACCEPTED'] } } } });
    expect(shownStatusWhere('IN_PROGRESS')).toMatchObject({ status: 'IN_PROGRESS' });
  });
});

describe('the next step', () => {
  const step = (over: Partial<Parameters<typeof nextStep>[0]>) =>
    nextStep({ status: 'OPEN', assignments: [], closeout: null, clientRecord: false, closeoutId: null, tickets: [], formsDone: true, calendar: { id: 'j1', code: 'WO-1', day: '2026-09-24', assignments: [] }, ...over });

  it.each([
    [{ status: 'DRAFT' }, 'OFFICE', /ready to dispatch/],
    [{}, 'OFFICE', /Assign a technician/],
    [{ assignments: ['TO_DISPATCH'] }, 'OFFICE', /Post the job/],
    [{ assignments: ['POSTED'] }, 'TECHNICIAN', /accepts the job/],
    [{ assignments: ['DECLINED'] }, 'OFFICE', /declined/],
    [{ assignments: ['ACCEPTED'] }, 'TECHNICIAN', /clocking in/],
    [{ status: 'IN_PROGRESS', assignments: ['ACCEPTED'] }, 'TECHNICIAN', /sends the closeout/],
    [{ status: 'IN_PROGRESS', closeout: 'RETURNED' }, 'TECHNICIAN', /returned closeout/],
    [{ status: 'IN_PROGRESS', closeout: 'PENDING', closeoutId: 'c1' }, 'OFFICE', /Review the closeout/],
    [{ status: 'IN_PROGRESS', closeout: 'ACCEPTED', tickets: [{ id: 't1', status: 'SUBMITTED' }] }, 'OFFICE', /Approve the sales ticket/],
    [{ status: 'IN_PROGRESS', closeout: 'ACCEPTED', tickets: [{ id: 't1', status: 'RETURNED' }] }, 'TECHNICIAN', /returned sales ticket/],
    [{ status: 'IN_PROGRESS', closeout: 'ACCEPTED', formsDone: false }, 'TECHNICIAN', /missing forms/],
    [{ status: 'IN_PROGRESS', closeout: 'ACCEPTED', tickets: [{ id: 't1', status: 'APPROVED' }] }, 'OFFICE', /Approve the job/],
    [{ status: 'ON_HOLD' }, 'OFFICE', /Release/],
  ])('%j: %s, %s', (over, by, text) => {
    expect(step(over)).toMatchObject({ by, text: expect.stringMatching(text) as unknown });
  });

  it('links the office to where it acts', () => {
    expect(step({ status: 'IN_PROGRESS', closeout: 'PENDING', closeoutId: 'c1' })?.href).toBe('/hr/closeout-review?status=PENDING&id=c1');
    expect(step({ status: 'IN_PROGRESS', closeout: 'ACCEPTED', tickets: [{ id: 't1', status: 'UNDER_REVIEW' }] })?.href).toBe('/operations/sales-tickets/t1');
  });

  it('opens the calendar on this job and its week, with the assign dialog where somebody has to be put on it', () => {
    const calendar = (day: string | null, ...assignments: Array<[DispatchAssignmentStatus, string]>) => ({
      assignments: assignments.map(([status]) => status),
      calendar: { id: 'j1', code: 'WO-1', day, assignments: assignments.map(([status, on]) => ({ status, day: on })) },
    });
    expect(step(calendar('2026-09-24'))?.href).toBe('/operations/dispatch?q=WO-1&week=2026-09-24&assign=j1');
    expect(step(calendar(null))?.href).toBe('/operations/dispatch?q=WO-1&assign=j1');
    expect(step(calendar('2026-09-24', ['DECLINED', '2026-09-24']))?.href).toBe('/operations/dispatch?q=WO-1&week=2026-09-24&assign=j1');
    // Posting and fixing are done on the card, so on the week of that card.
    expect(step(calendar('2026-09-24', ['DECLINED', '2026-09-24'], ['TO_DISPATCH', '2026-10-02']))?.href).toBe('/operations/dispatch?q=WO-1&week=2026-10-02');
    expect(step(calendar('2026-09-24', ['CONFLICT', '2026-10-05']))?.href).toBe('/operations/dispatch?q=WO-1&week=2026-10-05');
  });

  it('is nothing for a finished, cancelled or client job', () => {
    expect(step({ status: 'COMPLETE' })).toBeNull();
    expect(step({ status: 'ARCHIVED' })).toBeNull();
    expect(step({ status: 'OPEN', clientRecord: true })).toBeNull();
  });
});

describe('putting people on a job', () => {
  const job = (status: string, recordKind: string | null = null) => ({ code: 'WO-1', status, recordKind });
  it.each(['DRAFT', 'PENDING', 'OPEN', 'IN_PROGRESS'])('a job that is %s takes people', (status) => {
    expect(dispatchRefusal(job(status))).toBeNull();
  });
  it('a held, cancelled, finished or client job does not, and says why', () => {
    expect(dispatchRefusal(job('ON_HOLD'))).toBe("WO-1 is on hold, so it can't be given to a technician. The office has to release it first.");
    expect(dispatchRefusal(job('ON_HOLD'), 'posted')).toBe("WO-1 is on hold, so it can't be posted to a phone. The office has to release it first.");
    expect(dispatchRefusal(job('ARCHIVED'))).toBe("WO-1 is cancelled, so it can't be given to a technician.");
    expect(dispatchRefusal(job('COMPLETE'))).toBe("WO-1 is complete, so it can't be given to a technician.");
    expect(dispatchRefusal(job('OPEN', 'work_order'))).toMatch(/^Client history/);
  });
});

describe('completing by itself', () => {
  const approved = [{ status: 'APPROVED' }];
  it.each([
    [{ formsDone: true, closeout: 'ACCEPTED', tickets: approved }, []],
    [{ formsDone: false, closeout: 'ACCEPTED', tickets: approved }, ['FORMS']],
    [{ formsDone: true, closeout: 'PENDING', tickets: approved }, ['CLOSEOUT']],
    [{ formsDone: true, closeout: 'RETURNED', tickets: approved }, ['CLOSEOUT']],
    [{ formsDone: true, closeout: null, tickets: approved }, ['CLOSEOUT']],
    [{ formsDone: true, closeout: 'ACCEPTED', tickets: [...approved, { status: 'SUBMITTED' }] }, ['TICKET']],
    [{ formsDone: true, closeout: 'ACCEPTED', tickets: [{ status: 'RETURNED' }] }, ['TICKET']],
    // No ticket at all is not "approved": such a job is left to the office.
    [{ formsDone: true, closeout: 'ACCEPTED', tickets: [] }, ['TICKET']],
    [{ formsDone: false, closeout: null, tickets: [] }, ['FORMS', 'CLOSEOUT', 'TICKET']],
  ])('%j is missing %j', (facts, missing) => {
    expect(whatIsMissing(facts)).toEqual(missing);
  });

  it('the next step names what the job still waits for, and nothing for a held or draft job', () => {
    const step = (status: string) => nextStep({ status, assignments: ['ACCEPTED'], closeout: 'PENDING', clientRecord: false, closeoutId: 'c1', tickets: [{ id: 't1', status: 'SUBMITTED' }], formsDone: true, calendar: { id: 'j1', code: 'WO-1', day: null, assignments: [] } });
    expect(step('IN_PROGRESS')?.completesOnce).toEqual(['the closeout is accepted', 'the sales ticket is approved']);
    expect(step('ON_HOLD')?.completesOnce).toEqual([]);
    expect(step('DRAFT')?.completesOnce).toEqual([]);
  });
});

describe('client records', () => {
  it.each([
    ['JOB', { recordKind: 'work_order' }, { recordKind: null }],
    ['JOB', { recordKind: 'sales_fragment' }, { recordKind: null }],
    ['TICKET', { netsuiteStatus: 'PRE_PLATFORM' }, { netsuiteStatus: null }],
    ['TICKET', { netsuiteStatus: 'PRE_PLATFORM' }, { netsuiteStatus: 'SENT_INVOICE' }],
    ['FORM', { formCode: 'SF-HANDOFF-JSA' }, { formCode: 'QA-FORM-PRE JOB' }],
    ['TIME', { source: 'IMPORTED' }, { source: 'MOBILE' }],
    ['TIME', { source: 'IMPORTED' }, { source: 'CORRECTED' }],
  ] as const)('a %s from the client is read-only, one made in the app is not', (kind, client, app) => {
    expect(isClientRecord(kind, client as never)).toBe(true);
    expect(isClientRecord(kind, app as never)).toBe(false);
    expect(clientRecordReason(kind, app as never)).toBeNull();
    expect(() => assertNotClientRecord(kind, app as never)).not.toThrow();
    expect(() => assertNotClientRecord(kind, client as never)).toThrow(/Client history: this .+ came from the client's records, so it is read-only\./);
  });
});
