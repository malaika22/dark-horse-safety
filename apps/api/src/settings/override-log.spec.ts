import { overrideRow } from './override-log.service';

const event = {
  id: 'e1', at: new Date('2027-03-05T14:00:00.000Z'), action: 'OVERRIDE', type: 'WORK_ORDER', recordId: 'w1',
  passed: 'Q. Tech has approved time off on Mar 6, 2027.', kinds: ['PERSON' as const], fields: { technician: 'Q. TECH', employeeId: 'p1', day: '2027-03-06' },
  reason: 'He agreed', by: 'S. BOSS', jobCode: 'WO-1', quoteId: null, quote: null, customerId: null, customer: null,
};

describe('a line of the Override Log', () => {
  it('links the job and the person, and says the day', () => {
    expect(overrideRow(event)).toEqual({
      id: 'e1', at: '2027-03-05T14:00:00.000Z', passed: event.passed, kinds: [{ value: 'PERSON', label: 'Person' }],
      record: { label: 'WO-1', href: '/operations/work-orders/w1' }, alsoOn: null, about: { label: 'Q. TECH', href: '/hr/employees/p1' }, day: '2027-03-06', reason: 'He agreed', by: 'S. BOSS',
    });
  });

  it('names an older one without a link, and a job that is gone', () => {
    expect(overrideRow({ ...event, fields: { technician: 'Q. TECH' }, jobCode: null })).toMatchObject({ record: { label: 'Deleted job', href: null }, about: { label: 'Q. TECH', href: null }, day: null });
  });

  it('is about the quote and its customer when a quote was let past, and about the asset for a calibration', () => {
    expect(overrideRow({ ...event, action: 'MADE_FROM_QUOTE', kinds: ['QUOTE'], fields: null, quoteId: 'q1', quote: 'Q-1', customerId: 'c1', customer: 'QA' })).toMatchObject({
      record: { label: 'Q-1', href: '/crm/quotes/q1' }, alsoOn: { label: 'WO-1', href: '/operations/work-orders/w1' }, about: { label: 'QA', href: '/crm/accounts/c1' },
    });
    expect(overrideRow({ ...event, type: 'CALIBRATION', kinds: ['EQUIPMENT'], fields: { code: 'CAL-1', asset: 'QA 1' }, jobCode: null })).toMatchObject({
      record: { label: 'CAL-1', href: '/fleet/calibration/CAL-1' }, about: { label: 'QA 1', href: '/fleet/assets/QA%201' },
    });
  });
});
