import { filedHref } from './filed-list.service';
import { formCode } from './safety-forms.service';

const row = {
  id: 'row-1',
  kind: 'permit-to-work',
  number: '2025 1-X',
  ticket: null,
  job: null,
  client: true,
};

describe('where a filed form opens', () => {
  it('its own page: a submission by its id, a client record by its kind and number', () => {
    expect(filedHref(row)).toBe('/forms/row-1');
    expect(filedHref({ ...row, kind: 'gas-sampling' })).toBe(
      '/forms/air~2025%201-X',
    );
    expect(filedHref({ ...row, kind: 'rental-equipment' })).toBe(
      '/forms/asset~2025%201-X',
    );
    // The code of a form made in the app is its kind, except one made from a ready template: that has the client's.
    expect(filedHref({ ...row, kind: 'SF-READY-JSA', client: false })).toBe(
      '/forms/row-1',
    );
  });

  it("the client's stop card or investigation by its number, one filed in the app by its id", () => {
    expect(filedHref({ ...row, kind: 'bbs-stop-card' })).toBe(
      '/forms/bbs~2025%201-X',
    );
    expect(filedHref({ ...row, kind: 'incident-investigation' })).toBe(
      '/forms/incident~2025%201-X',
    );
    for (const kind of ['bbs-stop-card', 'incident-investigation'])
      expect(filedHref({ ...row, kind, client: false })).toBe('/forms/row-1');
  });

  it('a sales ticket on the page of the ticket it became', () => {
    const ticket = { ...row, kind: 'sales-ticket' };
    expect(filedHref({ ...ticket, ticket: 't1', job: 'j1' })).toBe(
      '/operations/sales-tickets/t1',
    );
    expect(filedHref({ ...ticket, job: 'j1' })).toBe(
      '/operations/work-orders/j1',
    );
    expect(filedHref(ticket)).toBe('/operations/sales-tickets?q=2025%201-X');
  });
});

describe('the code of a new form', () => {
  it('is made from its name, and is never one of a client form', () => {
    expect(formCode('Hot work: daily check')).toBe('SF-HOT-WORK-DAILY-CHECK');
    expect(formCode('A very long name for a form that goes on')).toBe(
      'SF-A-VERY-LONG-NAME-FOR-A-F',
    );
    expect(formCode('Handoff JSA')).toBe('SF-FORM-HANDOFF-JSA');
    // Only a form made from a ready template has a code of one.
    expect(formCode('Ready JSA')).toBe('SF-FORM-READY-JSA');
    expect(formCode('Field noise')).toBe('SF-FORM-FIELD-NOISE');
    expect(formCode('¿?')).toBe('SF-FORM');
  });
});
