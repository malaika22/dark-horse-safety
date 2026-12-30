import { billingWords, chargedWords, hoursWords, invoiceRefusal, isInvoiced, standing, thingsToCheck, type TicketFacts } from './ticket-billing';

/** The words. Which ticket is in which state is decided in the database: test/billing.spec.ts. */
const flat: TicketFacts = {
  id: 't1', day: '2026-09-10', client: false, status: 'APPROVED', state: 'ready', hours: 'none', total: 500,
  billed: null, worked: null, difference: null, gap: 0, discount: 0, noInvoice: false, charged: 'items',
};
const ticket = (facts: Partial<TicketFacts> = {}) => ({ ...flat, ...facts });

describe('where a ticket stands', () => {
  it.each<[TicketFacts['state'], Partial<TicketFacts>, string, RegExp]>([
    ['ready', {}, 'Ready to invoice', /send the customer the invoice, then mark it as sent/],
    ['po', {}, 'Held for a PO', /add the PO on the job/],
    ['approval', { status: 'SUBMITTED' }, 'Not approved yet', /accept the ticket or return it/],
    ['approval', { status: 'RETURNED' }, 'With the technician', /comes here again/],
    ['sent', {}, 'Marked as sent', /nothing is left to do/],
    ['cancelled', { status: 'CANCELLED' }, 'Cancelled', /nothing to invoice/],
    ['history', { client: true }, 'Invoiced before this app', /client's records/],
    ['history', { client: true, noInvoice: true }, 'Client history', /no invoiced total on file/],
  ])('%s: a label and one sentence with the next step', (state, facts, label, next) => {
    const said = standing(ticket({ state, ...facts }));
    expect(said.label).toBe(label);
    expect(said.next).toMatch(next);
    expect(said.next).toMatch(/^[A-Z].*\.$/);
  });

  it('only a ready ticket, or one sent before, can be marked as sent; the refusal says what to do', () => {
    for (const state of ['ready', 'sent'] as const) expect(invoiceRefusal(ticket({ state }))).toBeNull();
    for (const state of ['po', 'approval', 'history', 'cancelled'] as const) expect(invoiceRefusal(ticket({ state }))).toBe(standing(ticket({ state })).next);
  });
});

describe('what there is to check', () => {
  it('a flat ticket has nothing to check: no hourly line and no time is not an exception', () => {
    expect(billingWords(flat).checks).toEqual([]);
    expect(hoursWords(flat)).toBe('No line is charged by the hour, so there are no hours to compare');
  });

  it('says each thing in plain words, the money first', () => {
    expect(thingsToCheck(ticket({ gap: -20, hours: 'over', difference: 229.9, discount: 1500 }))).toEqual([
      'The lines come to $20.00 less than the ticket says',
      '229.9 h more billed than worked',
      '$1,500.00 discount',
    ]);
    expect(thingsToCheck(ticket({ gap: 0.5, hours: 'under', difference: -2 }))).toEqual(['The lines come to $0.50 more than the ticket says', '2 h less billed than worked']);
  });

  it('hours that match, or that cannot be compared, are not a thing to check; a cancelled ticket has none', () => {
    for (const hours of ['match', 'notime', 'noline', 'none'] as const) expect(thingsToCheck(ticket({ hours, difference: hours === 'match' ? 0 : null }))).toEqual([]);
    expect(thingsToCheck(ticket({ state: 'cancelled', gap: 5 }))).toEqual([]);
  });

  it('says why hours are not compared', () => {
    expect(hoursWords(ticket({ hours: 'notime', billed: 8 }))).toMatch(/no time entry is on this ticket/);
    expect(hoursWords(ticket({ hours: 'noline', worked: 8 }))).toMatch(/no line is charged by the hour/);
    expect(hoursWords(ticket({ hours: 'none', billed: 8 }))).toMatch(/timesheets don't cover/);
  });
});

it('charged as: from the items, or the name of the document', () => {
  expect(['hourly', 'mixed', 'day', 'items', 'total', 'other:CASH SALE', 'other:PO REQUEST BRIGADE', 'other:'].map(chargedWords)).toEqual([
    'Hourly', 'Hourly and other', 'Day rate or rental', 'Items', 'Total only', 'Cash sale', 'PO request brigade', 'Other document',
  ]);
});

it('invoiced: marked as sent, until it goes back to the technician', () => {
  const row = { status: 'APPROVED', netsuiteStatus: null, detailPacket: null };
  const sent = { invoiceSend: { status: 'SENT' } };
  expect(isInvoiced(row)).toBe(false);
  expect(isInvoiced({ ...row, detailPacket: sent })).toBe(true);
  expect(isInvoiced({ ...row, netsuiteStatus: 'CORRECTED_NETSUITE' })).toBe(true);
  expect(isInvoiced({ ...row, status: 'RETURNED', detailPacket: sent })).toBe(false);
});
