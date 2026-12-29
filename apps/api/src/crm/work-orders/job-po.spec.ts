import { formNames, jobsMissingPo, poDay, poDayLabel, poState, poStatusLabel, type PoJob } from './job-po';

const job = (fields: Partial<PoJob> = {}): PoJob => ({
  recordKind: null,
  poRequired: null,
  poNumber: null,
  poRequestedAt: null,
  poReceivedAt: null,
  customer: { requiresPo: false },
  quote: null,
  ...fields,
});
const at = new Date('2030-03-04T18:00:00.000Z');

describe('the customer PO of a job', () => {
  it('is missing when the job needs one and has no number', () => {
    const po = poState(job({ poRequired: true }));
    expect(po).toEqual({ number: null, required: true, notRequired: false, received: false, missing: true, status: 'MISSING' });
    expect(poStatusLabel(po)).toBe('PO: REQUIRED — MISSING');
  });

  it('is attached once it has a number, whatever was asked before', () => {
    const po = poState(job({ poRequired: true, poNumber: ' QA-PO-1 ', poRequestedAt: at }));
    expect(po).toMatchObject({ number: 'QA-PO-1', missing: false, status: 'ATTACHED' });
    expect(poStatusLabel(po)).toBe('PO: QA-PO-1');
  });

  it('takes the number of the quote when the job has none', () => {
    expect(poState(job({ poRequired: true, quote: { hasPo: true, poNumber: 'QA-PO-2' } })).number).toBe('QA-PO-2');
    expect(poState(job({ quote: { hasPo: false, poNumber: 'QA-PO-2' } })).number).toBeNull();
  });

  it('goes from requested to received', () => {
    const requested = poState(job({ poRequired: true, poRequestedAt: at }));
    expect(requested).toMatchObject({ status: 'REQUESTED', missing: true });
    expect(poStatusLabel(requested)).toBe('PO: REQUIRED — REQUESTED');
    const received = poState(job({ poRequired: true, poRequestedAt: at, poReceivedAt: at }));
    expect(received).toMatchObject({ status: 'RECEIVED', missing: false, received: true });
  });

  it('follows the customer only while the job itself says nothing', () => {
    expect(poState(job({ customer: { requiresPo: true } }))).toMatchObject({ required: true, missing: true });
    expect(poState(job({ poRequired: false, customer: { requiresPo: true } }))).toMatchObject({ required: false, notRequired: true, missing: false, status: 'NOT_REQUIRED' });
    expect(poState(job())).toMatchObject({ required: false, notRequired: false, status: 'NOT_SET' });
  });

  it('never makes work of a client job: yes with no number is information', () => {
    const po = poState(job({ recordKind: 'work_order', poRequired: true }));
    expect(po).toMatchObject({ required: true, missing: false, status: 'NOT_SET' });
    expect(poStatusLabel(po)).toBe('PO: REQUIRED — NO NUMBER ON RECORD');
  });

  it('does not guess for a client job that is not filled yet', () => {
    expect(poState(job({ recordKind: 'work_order', customer: { requiresPo: true } }))).toMatchObject({ required: false, missing: false, status: 'NOT_SET' });
  });

  it('writes days the way the request answer always did', () => {
    expect(poDayLabel(at)).toBe('MAR 4, 2030');
    expect(poDayLabel(null)).toBeNull();
    expect(poDay('2030-03-04')?.toISOString()).toBe('2030-03-04T00:00:00.000Z');
    expect(poDay('')).toBeUndefined();
    expect(() => poDay('soon')).toThrow();
  });

  it('keeps each extra form once', () => {
    expect(formNames([' jsa ', 'JSA', 'Permit  to work', ''])).toEqual(['JSA', 'PERMIT TO WORK']);
    expect(formNames(undefined)).toEqual([]);
  });
});

it('lists the jobs whose PO is missing by the same rule', async () => {
  const rows = [
    { id: 'missing', ...job({ poRequired: true }) },
    { id: 'numbered', ...job({ poRequired: true, poNumber: 'QA-PO-1' }) },
    { id: 'client', ...job({ poRequired: true, recordKind: 'work_order' }) },
    { id: 'customer', ...job({ customer: { requiresPo: true } }) },
  ];
  const prisma = { workOrder: { findMany: () => Promise.resolve(rows) } };
  expect([...(await jobsMissingPo(prisma as never, {}))]).toEqual(['missing', 'customer']);
});
