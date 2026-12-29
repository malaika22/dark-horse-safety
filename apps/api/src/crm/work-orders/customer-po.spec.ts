import { jobsMissingPo, poState } from './customer-po';

const job = (more: Partial<Parameters<typeof poState>[0]> = {}) => ({ notes: null, poNumber: null, customer: { requiresPo: false }, quote: null, ...more });

describe('poState', () => {
  it('needs a PO only when the customer or the client form says so', () => {
    expect(poState(job(), undefined)).toMatchObject({ required: false, missing: false });
    expect(poState(job(), { po: null, required: 'no' })).toMatchObject({ required: false, missing: false });
    expect(poState(job(), { po: null, required: 'Yes' })).toMatchObject({ required: true, missing: true });
    expect(poState(job({ customer: { requiresPo: true } }), undefined)).toMatchObject({ required: true, missing: true });
  });

  it('is not missing with a number on the job, its quote or the form, or once marked received', () => {
    const asked = { po: null, required: 'YES' };
    expect(poState(job({ poNumber: 'PO-1' }), asked).missing).toBe(false);
    expect(poState(job({ quote: { hasPo: true, poNumber: 'PO-2' } }), asked).missing).toBe(false);
    expect(poState(job(), { po: 'AFE-3', required: 'YES' }).missing).toBe(false);
    expect(poState(job({ notes: '[PO_STATUS] RECEIVED' }), asked).missing).toBe(false);
  });
});

it('jobsMissingPo joins each job to the answers on its own form', async () => {
  const prisma = {
    $queryRaw: () => Promise.resolve([{ form: 'S1', po: null, required: 'YES' }, { form: 'S2', po: 'PO-9', required: 'YES' }]),
    workOrder: { findMany: () => Promise.resolve([{ id: 'j1', submissionNumber: 'S1', ...job() }, { id: 'j2', submissionNumber: 'S2', ...job() }]) },
  };
  expect([...(await jobsMissingPo(prisma as never, {}))]).toEqual(['j1']);
});
