// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contactsFromActivityEmails } = require('../scripts/v8-steps/crm.cjs');

describe('v8 crm contactsFromActivityEmails', () => {
  const codeOf = new Map([['c1', '101'], ['c2', 'NM-x']]);
  const row = (email: string, name: string | null, customer: string | null) => ({ email, name, customer });

  it('makes one contact per email whose rows agree on one name and one customer', () => {
    const out = contactsFromActivityEmails([row('a@x.com', 'JANE DOE C-432-555-0100', 'c1'), row('a@x.com', 'jane  doe', 'c1')], codeOf);
    expect(out.create).toHaveLength(1);
    expect(out.create[0]).toMatchObject({ customer: 'c1', email: 'a@x.com', phone: null });
    expect(out.create[0].code).toMatch(/^CON-H-[0-9a-f]{12}$/);
    expect(out).toMatchObject({ noNameOrCustomer: 0, ambiguous: 0 });
  });

  it('counts emails with no name or no customer, or with two of either, and creates nothing for them', () => {
    const out = contactsFromActivityEmails([
      row('b@x.com', 'BOB', null),
      row('c@x.com', '', 'c1'),
      row('d@x.com', 'DAN', 'c1'),
      row('d@x.com', 'DAN', 'c2'),
      row('e@x.com', 'EVE', 'c1'),
      row('e@x.com', 'ED', 'c1'),
    ], codeOf);
    expect(out.create).toEqual([]);
    expect(out).toMatchObject({ noNameOrCustomer: 2, ambiguous: 2 });
  });

  it('keys the contact like the links loader: customer code + lower-case name', () => {
    const a = contactsFromActivityEmails([row('a@x.com', 'Jane Doe', 'c1')], codeOf).create[0].code;
    const b = contactsFromActivityEmails([row('z@x.com', 'JANE DOE', 'c1')], codeOf).create[0].code;
    expect(a).toBe(b);
  });
});
