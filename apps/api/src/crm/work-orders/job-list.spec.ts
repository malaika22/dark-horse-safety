import { billingOf, countJobs, jobTypesOf, jobTypeWhere, type JobFacts } from './job-list';

const job = (over: Partial<JobFacts>): JobFacts => ({
  id: 'w',
  state: 'COMPLETE',
  billing: 'BILLED',
  billed: 100,
  forms: true,
  severalDays: false,
  customer: { id: 'c1', name: 'TEST OIL' },
  site: { id: 's1', name: 'TEST PAD' },
  types: ['MAINTENANCE'],
  crew: [{ id: 'e1', name: 'Tester, Ann' }],
  trucks: [],
  ...over,
});
const n = (choices: Array<{ value: string; n: number }>) => Object.fromEntries(choices.map((choice) => [choice.value, choice.n]));

describe('work order list filters', () => {
  const jobs = [
    job({ types: ['MAINTENANCE', 'HOT WORK'], severalDays: true, trucks: [{ name: 'DHS-9001', old: false }, { name: 'DHS-9009', old: true }] }),
    job({ billing: 'NOT_BILLED', billed: null, crew: [] }),
    job({ billing: 'NOT_BILLED', billed: null, forms: false, customer: { id: 'c2', name: 'OTHER OIL' }, site: null }),
    job({ state: 'NO_PAPERWORK', billing: null, billed: null, forms: false, types: [], crew: [] }),
    job({ state: 'ARCHIVED', billing: null, billed: null, forms: false }),
  ];

  it('counts every choice, and cancelled jobs only as cancelled', () => {
    const { all, billed, choices } = countJobs(jobs, {});
    expect([all, billed]).toEqual([4, 100]);
    expect(n(choices.status)).toEqual({ COMPLETE: 3, NO_PAPERWORK: 1, ARCHIVED: 1 });
    expect(n(choices.billing)).toEqual({ BILLED: 1, NOT_BILLED: 2 });
    // A job without any paperwork is not also a job that misses a form.
    expect(n(choices.forms)).toEqual({ FILED: 2, NONE: 1 });
    expect(n(choices.jobType)).toEqual({ MAINTENANCE: 3, 'HOT WORK': 1 });
    expect(n(choices.tech)).toEqual({ e1: 2, NONE: 2 });
    expect(n(choices.truck)).toEqual({ 'DHS-9001': 1, 'DHS-9009': 1 });
    expect(choices.truck.map((choice) => choice.label)).toEqual(['DHS-9001', 'DHS-9009 (not on the vehicle list)']);
  });

  it('a filter narrows the other filters, not its own choices', () => {
    const { all, choices } = countJobs(jobs, { billing: 'NOT_BILLED', customerId: 'c1' });
    // All jobs of the customer: the figures on top do not count themselves out.
    expect(all).toBe(3);
    expect(n(choices.billing)).toEqual({ BILLED: 1, NOT_BILLED: 1 });
    expect(n(choices.customerId)).toEqual({ c1: 1, c2: 1 });
    expect(n(choices.forms)).toEqual({ FILED: 1 });
  });

  it('shows cancelled jobs when asked', () => {
    const { all, choices } = countJobs(jobs, { status: 'ARCHIVED' });
    expect(all).toBe(4);
    expect(n(choices.customerId)).toEqual({ c1: 1 });
  });

  it('calls a finished job with paperwork and no bill "not billed", and no other', () => {
    expect(billingOf({ billed: 0, waiting: false, state: 'COMPLETE' })).toBe('BILLED');
    expect(billingOf({ billed: null, waiting: true, state: 'IN_PROGRESS' })).toBe('WAITING');
    expect(billingOf({ billed: null, waiting: false, state: 'COMPLETE' })).toBe('NOT_BILLED');
    expect(['SCHEDULED', 'NO_PAPERWORK', 'OPEN', 'ARCHIVED'].map((state) => billingOf({ billed: null, waiting: false, state }))).toEqual([null, null, null, null]);
  });

  it('splits job types, with one spelling of STANDBY', () => {
    expect(jobTypesOf({ jobType: 'SITE SAFETY / STANBY; HOT WORK', category: 'STANDARD', submissionNumber: '4600' })).toEqual(['SITE SAFETY / STANDBY', 'HOT WORK']);
    expect(jobTypesOf({ jobType: null, category: 'RIG', submissionNumber: '4601' })).toEqual(['RIG']);
    expect(jobTypesOf({ jobType: null, category: 'STANDARD', submissionNumber: '4602' })).toEqual([]);
    // A job made in the app keeps its types in category.
    expect(jobTypesOf({ jobType: null, category: 'FIELD SERVICES; HOT WORK', submissionNumber: null })).toEqual(['FIELD SERVICES', 'HOT WORK']);
    expect(jobTypesOf({ jobType: null, category: null, submissionNumber: null })).toEqual([]);
    expect(jobTypeWhere('HOT WORK').OR).toContainEqual({ jobType: null, submissionNumber: null, category: 'HOT WORK' });
    expect(JSON.stringify(jobTypeWhere('SITE SAFETY / STANDBY'))).toContain('SITE SAFETY / STANBY;');
    // TRAINING must not find TRAINING & COMPLIANCE.
    expect(JSON.stringify(jobTypeWhere('TRAINING'))).not.toContain('"contains":"TRAINING"');
  });
});
