import { blocksOf, expiredCertificates, jobChecks, otherJobs, personChecks, personName, type PersonFacts } from './checks';
import { spanOf } from './job-hours';
import { blockedBy, DispatchChecks, type Asked } from './checks.service';

const day = '2030-03-10';
const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
/** 06:00 to 10:00 that day. */
const span = spanOf({ day, startTime: '06:00', endTime: '10:00', job: {} });
const person: PersonFacts = { id: 'p1', name: 'Q. Tech', gone: false, active: true, onLeave: false, timeOff: [], certificates: [], otherJobs: [] };
const seen = (more: Partial<PersonFacts> = {}) => Object.fromEntries(personChecks({ ...person, ...more }, day, span).map((check) => [check.key, check.outcome]));
const certificate = (id: string, given: string | null, expires: string | null, expired = false, label = 'QA H2S') => ({ id, label, given, expires, expired });

describe('dispatch checks of a person', () => {
  it('passes only what it could read', () => {
    // No certificate has an end date: that is "not checked", never OK.
    expect(seen()).toEqual({ PERSON: 'OK', TIME_OFF: 'OK', OTHER_JOB: 'OK', CERTIFICATE: 'NOT_CHECKED' });
    expect(seen({ certificates: [certificate('c1', '2029-01-01', '2031-01-01')] }).CERTIFICATE).toBe('OK');
  });

  it('blocks someone who left, is not active, or is on leave', () => {
    expect(personChecks({ ...person, gone: true }, day, span)[0]).toMatchObject({ outcome: 'BLOCK', final: true });
    expect(seen({ active: false }).PERSON).toBe('BLOCK');
    expect(seen({ onLeave: true })).toMatchObject({ PERSON: 'OK', ON_LEAVE: 'BLOCK' });
  });

  it('blocks approved time off on its first and last day, not the day after', () => {
    const off = (from: string, to: string) => seen({ timeOff: [{ id: 't1', startDate: date(from), endDate: date(to) }] }).TIME_OFF;
    expect([off(day, day), off('2030-03-01', day), off(day, '2030-03-20'), off('2030-03-01', '2030-03-09')]).toEqual(['BLOCK', 'BLOCK', 'BLOCK', 'OK']);
  });

  it('blocks hours that overlap, says the ones that do not, and warns when a time is missing', () => {
    const job = (code: string, startTime: string | null, endTime: string | null, on = day, dates = {}) => ({ assignmentId: code, workOrderId: `w-${code}`, code, span: spanOf({ day: on, startTime, endTime, job: dates }) });
    const said = (...jobs: ReturnType<typeof job>[]) => otherJobs({ ...person, otherJobs: jobs }, span).map((check) => [check.outcome, check.text]);
    expect(said(job('QA-1', '09:59', '12:00'), job('QA-2', '10:00', '12:00'), job('QA-3', '11:00', null))).toEqual([
      ['BLOCK', 'Q. Tech is already on QA-1 at that time, 9:59 AM to 12:00 PM.'],
      ['OK', 'Q. Tech is also on QA-2, 10:00 AM to 12:00 PM, which does not overlap.'],
      ['WARNING', "Q. Tech is also on QA-3, from 11:00 AM, no end time. Make sure the two don't overlap."],
    ]);
    // The night before, past midnight into this day; and one that ended before midnight says nothing.
    expect(said(job('QA-4', '22:00', '06:30', '2030-03-09'))).toEqual([['BLOCK', 'Q. Tech is already on QA-4 at that time, Mar 9 10:00 PM to Mar 10 6:30 AM.']]);
    expect(said(job('QA-5', '14:00', '18:00', '2030-03-09'))).toEqual([['OK', 'Q. Tech has no other job that day.']]);
    expect(otherJobs({ ...person, otherJobs: [job('QA-6', '06:00', '10:00')] }, spanOf({ day, job: {} }))[0].text).toBe("Q. Tech is also on QA-6, 6:00 AM to 10:00 AM. This job has no start or no end time. Make sure the two don't overlap.");
  });

  it('counts a certificate as expired only when no renewal is good on that day', () => {
    const ids = (...items: Parameters<typeof expiredCertificates>[0]) => expiredCertificates(items, day).map((item) => item.id);
    expect(ids(certificate('old', '2028-01-01', '2029-01-01'))).toEqual(['old']);
    expect(ids(certificate('last-day', '2028-01-01', day))).toEqual([]);
    expect(ids(certificate('old', '2028-01-01', '2029-01-01'), certificate('new', '2029-01-01', '2031-01-01', false, ' qa h2s '))).toEqual([]);
    // Renewed without an end date: nobody can say it ran out.
    expect(ids(certificate('old', '2028-01-01', '2029-01-01'), certificate('new', '2029-06-01', null))).toEqual([]);
    expect(ids(certificate('marked', '2028-01-01', null, true))).toEqual(['marked']);
    expect(ids(certificate('a', '2028-01-01', '2029-01-01'), certificate('b', '2028-01-01', '2029-02-01', false, 'QA FORKLIFT'))).toEqual(['a', 'b']);
  });

  it('writes a name as a name', () => {
    expect([personName('QA', 'SAMPLE'), personName('qa', 'McSample'), personName('', 'TECH-ONE')]).toEqual(['Q. Sample', 'Q. McSample', 'Tech-One']);
  });
});

describe('dispatch checks of a job', () => {
  const po = { number: null, required: true, notRequired: false, received: false, missing: true, status: 'MISSING' as const };
  it('warns about a missing PO and never says "met" for what is not set up', () => {
    const outcomes = (state: typeof po) => jobChecks({ id: 'w1', po: state, beforeWork: null }).map((check) => check.outcome);
    expect(outcomes(po)).toEqual(['WARNING', 'NOT_CHECKED', 'NOT_CHECKED', 'NOT_CHECKED']);
    expect(outcomes({ ...po, missing: false })).toEqual(['OK', 'NOT_CHECKED', 'NOT_CHECKED', 'NOT_CHECKED']);
  });

  it('only warns about forms due before work, and is not checked where none is asked for', () => {
    const forms = (beforeWork: Array<{ name: string; filed: boolean }>) => {
      const { outcome, text } = jobChecks({ id: 'w1', po, beforeWork }).find((check) => check.key === 'FORMS_BEFORE_WORK')!;
      return [outcome, text];
    };
    expect(forms([])[0]).toBe('NOT_CHECKED');
    expect(forms([{ name: 'QA JSA', filed: false }, { name: 'QA PERMIT', filed: true }, { name: 'QA LIFT', filed: false }])).toEqual(['WARNING', 'Still to be sent in before work starts: QA JSA and QA LIFT.']);
    expect(forms([{ name: 'QA JSA', filed: true }])[0]).toBe('OK');
  });
});

describe('refusing and overriding', () => {
  const [ok, off, job] = [
    ...personChecks(person, day, span).slice(0, 1),
    ...personChecks({ ...person, timeOff: [{ id: 't1', startDate: date(day), endDate: date(day) }] }, day, span).slice(1, 2),
    ...personChecks({ ...person, otherJobs: [{ assignmentId: 'b', workOrderId: 'w2', code: 'QA-2', span }] }, day, span).slice(2, 3),
  ];
  const asked = (assignmentId: string) => ({ job: { id: 'w1' }, assignmentId, day, employeeId: 'p1' }) as unknown as Asked;
  const make = (events: object[] = []) => {
    const prisma = { recordEvent: { findMany: jest.fn().mockResolvedValue(events.map((event) => ({ new: event }))) }, dispatchAssignment: { findMany: jest.fn().mockResolvedValue([{ id: 'b', workOrderId: 'w2', scheduledDate: date('2030-03-09') }]) } };
    const service = new DispatchChecks(prisma as never, {} as never, {} as never);
    jest.spyOn(service, 'check').mockResolvedValue([[off, job, ok]]);
    return service;
  };
  const left = async (events: object[], assignmentId = 'a') => blocksOf((await make(events).standing([asked(assignmentId)]))[0]).map((check) => check.key);

  it('refuses with every check once, what stops it first, and goes ahead only with a reason', () => {
    const answer = blockedBy([ok, off, off]).getResponse();
    expect(answer).toMatchObject({ code: 'DISPATCH_BLOCKED', message: 'Q. Tech has approved time off on Mar 10, 2030.', details: { checks: [off, ok] } });
    const service = make();
    expect(() => service.refuse([[ok, off]])).toThrow('approved time off');
    expect(() => service.refuse([[ok, off]], '   ')).toThrow('approved time off');
    expect(service.refuse([[ok, off]], 'QA reason')).toEqual([[off]]);
    expect(service.refuse([[ok]])).toEqual([[]]);
    // Somebody who no longer works here: no reason gets past that.
    expect(() => service.refuse([[{ ...off, final: true }]], 'QA reason')).toThrow('approved time off');
  });

  it('does not ask again about what was overridden for the same assignment and day', async () => {
    expect(await left([])).toEqual(['TIME_OFF', 'OTHER_JOB']);
    expect(await left([{ assignmentId: 'a', day, blocks: ['TIME_OFF:t1'] }])).toEqual(['OTHER_JOB']);
    expect(await left([{ assignmentId: 'a', day: '2030-03-11', blocks: ['TIME_OFF:t1'] }])).toEqual(['TIME_OFF', 'OTHER_JOB']);
    expect(await left([{ assignmentId: 'x', day, blocks: ['TIME_OFF:t1'] }])).toEqual(['TIME_OFF', 'OTHER_JOB']);
    // Two jobs on one day stand in each other's way: letting one through settles it for both.
    expect(await left([{ assignmentId: 'b', day: '2030-03-09', blocks: ['OTHER_JOB:a'] }])).toEqual(['TIME_OFF']);
  });
});
