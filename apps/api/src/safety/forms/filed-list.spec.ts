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
    // The code of a form made in the app is its kind.
    expect(filedHref({ ...row, kind: 'SF-READY-JSA', client: false })).toBe(
      '/forms/row-1',
    );
  });

  it('the page of the record it became', () => {
    expect(filedHref({ ...row, kind: 'bbs-stop-card' })).toBe(
      '/safety/bbs/2025%201-X',
    );
    expect(filedHref({ ...row, kind: 'incident-investigation' })).toBe(
      '/safety/incidents/2025%201-X',
    );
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
    expect(formCode('¿?')).toBe('SF-FORM');
  });
});
