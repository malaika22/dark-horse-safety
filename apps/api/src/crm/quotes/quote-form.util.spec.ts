import {
  draftNotes,
  formLineDetails,
  notesBeyondForm,
  readQuoteForm,
} from './quote-form.util';

const row = (fields: Record<string, unknown>) => ({
  fields: {
    'CUSTOMER NAME': 'Acme Test Co',
    SALESPERSON: 'Rep A',
    'CONTACT NAME & PHONE NUMBER': 'Jane Doe 432-555-0100',
    'EMAIL ADDRESS': 'jane@example.com',
    'JOB INFORMATION (IF APPLICABLE)': '',
    COMMENTS: 'Two days on site',
    'TOTAL.1': 700,
    ...fields,
  },
});
const rows = [
  row({
    'PRODUCT OR SERVICE DESCRIPTION': '300-0001 SITE SAFETY (PER HOUR)',
    QUANTITY: 10,
    PRICE: '$50.00',
    TOTAL: '$500.00',
    'ADDITIONAL INFORMATION': 'Tech time',
  }),
  row({
    'PRODUCT OR SERVICE DESCRIPTION': 'AIR TRUCK',
    QUANTITY: 1,
    PRICE: 200,
    TOTAL: 200,
    'ADDITIONAL INFORMATION': '',
  }),
  row({
    'PRODUCT OR SERVICE DESCRIPTION': 'GAS MONITOR',
    QUANTITY: '',
    PRICE: '',
    TOTAL: '',
    'ADDITIONAL INFORMATION': 'Price on request',
  }),
];
const form = readQuoteForm(rows)!;

describe('readQuoteForm', () => {
  it('reads the contact, the email and the comments, and leaves out what was not answered', () => {
    expect(form.contact).toEqual({
      typed: 'Jane Doe 432-555-0100',
      name: 'Jane Doe',
      phone: '432-555-0100',
      email: 'jane@example.com',
    });
    expect(form).toMatchObject({
      salesperson: 'Rep A',
      comments: 'Two days on site',
      jobInformation: null,
    });
    expect(form.answers).toContainEqual({
      label: 'Comments',
      value: 'Two days on site',
    });
    expect(form.answers.map((a) => a.label)).not.toContain('Job information');
    expect(form.answers.every((a) => a.value)).toBe(true);
  });

  it('keeps a question it does not know, so no answer is lost', () => {
    expect(
      readQuoteForm([row({ 'NEW QUESTION': 'yes' })])!.answers.map(
        (a) => a.value,
      ),
    ).toContain('yes');
  });

  it('leaves out the day the quote was filed, and keeps another day', () => {
    const dates = (day: string) =>
      readQuoteForm([{ ...row({ DATE: '02/03/2026' }), day }])!.answers.filter(
        (a) => a.label === 'Date',
      );
    expect(dates('2026-02-03')).toEqual([]);
    expect(dates('2026-02-05')).toEqual([{ label: 'Date', value: '02/03/2026' }]);
  });

  it('is null for a quote made in the app', () => {
    expect(readQuoteForm([])).toBeNull();
  });
});

describe('formLineDetails', () => {
  it('gives every note back to its own line, also in another order', () => {
    const stored = [
      { item: 'GAS MONITOR', quantity: '1.00', rate: '0.00' },
      { item: 'AIR TRUCK', quantity: '1.00', rate: '200.00' },
      {
        item: '300-0001 SITE SAFETY (PER HOUR)',
        quantity: '10.00',
        rate: '50.00',
      },
    ];
    expect(formLineDetails(stored, form)).toEqual([
      { note: 'Price on request', quantityTyped: false, priceTyped: false },
      { note: null, quantityTyped: true, priceTyped: true },
      { note: 'Tech time', quantityTyped: true, priceTyped: true },
    ]);
  });

  it('puts no note on a line the form does not have', () => {
    expect(
      formLineDetails([{ item: 'AIR TRUCK', quantity: 2, rate: 200 }], form),
    ).toEqual([{ note: null, quantityTyped: true, priceTyped: true }]);
    expect(
      formLineDetails([{ item: 'AIR TRUCK', quantity: 2, rate: 200 }], null)[0]
        .note,
    ).toBeNull();
  });
});

describe('notes', () => {
  const imported =
    'Salesperson: Rep A\nContact: Jane Doe 432-555-0100\nEmail: jane@example.com\nTwo days on site\nTech time\nPrice on request';

  it('keeps only what was written in the app', () => {
    expect(notesBeyondForm(imported, form)).toBeNull();
    expect(
      notesBeyondForm(`${imported}\n[ACCEPTED] By J. on Jan 2`, form),
    ).toBe('[ACCEPTED] By J. on Jan 2');
    expect(notesBeyondForm('Own note', null)).toBe('Own note');
  });

  it('puts the contact of a copied client quote behind the internal mark', () => {
    const [customer, internal] = draftNotes(form, null)!.split('[INTERNAL]');
    expect(customer).toContain('Two days on site');
    expect(customer).toContain('Tech time');
    expect(customer).not.toMatch(/Jane|432|example\.com|Salesperson/);
    expect(internal).toContain('jane@example.com');
  });
});
