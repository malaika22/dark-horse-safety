type Contact = { id: string; customerId: string | null; name: string; email?: string | null; mobile?: string | null; officePhone?: string | null };
type Picked = { id: string } | { why: 'NO_NAME' | 'TWICE' | 'NONE' };
type PoFacts = { required: boolean | null; number: string | null; placeholder: boolean };
/* eslint-disable @typescript-eslint/no-require-imports */
const { contactIndex, pickContact } = require('../scripts/link-job-contacts.cjs') as {
  contactIndex: (contacts: Contact[]) => Map<string, unknown>;
  pickContact: (index: Map<string, unknown>, customerId: string, name: string | null) => Picked;
};
const { poFacts } = require('../scripts/fill-job-po.cjs') as { poFacts: (rows: Array<{ required: string | null; po: string | null }>) => PoFacts };
/* eslint-enable @typescript-eslint/no-require-imports */

describe('data step job-contacts: the contact named on a client work order', () => {
  const index = contactIndex([
    { id: 'k1', customerId: 'c1', name: 'Quinn  Avery' },
    { id: 'k2', customerId: 'c1', name: 'Rory Vale' },
    { id: 'k3', customerId: 'c1', name: 'RORY VALE' },
    { id: 'k4', customerId: 'c2', name: 'Rory Vale' },
    // One contact tied to the same customer twice (primary and link) is still one person.
    { id: 'k5', customerId: 'c2', name: 'Sasha Reed' },
    { id: 'k5', customerId: 'c2', name: 'Sasha Reed' },
    { id: 'k6', customerId: null, name: 'Nobody Home' },
  ]);

  it('links by name within the customer, whatever the case and spacing', () => {
    expect(pickContact(index, 'c1', ' quinn avery ')).toEqual({ id: 'k1' });
    expect(pickContact(index, 'c2', 'Sasha Reed')).toEqual({ id: 'k5' });
  });

  it('gives no link when two contacts of the customer carry the name', () => {
    expect(pickContact(index, 'c1', 'Rory Vale')).toEqual({ why: 'TWICE' });
    // The same name at another customer is that customer's own contact.
    expect(pickContact(index, 'c2', 'Rory Vale')).toEqual({ id: 'k4' });
  });

  it('takes the same person loaded twice for one, and two people who only share a name for two', () => {
    const person = { customerId: 'c5', name: 'Jamie Poe', email: 'Jamie@qa.test', mobile: '(555) 010-2000' };
    const one = contactIndex([{ id: 'main', ...person }, { id: 'copy', ...person, email: 'jamie@qa.test ', mobile: '555-010-2000' }]);
    expect(pickContact(one, 'c5', 'Jamie Poe')).toEqual({ id: 'main' });
    const other = contactIndex([{ id: 'main', ...person }, { id: 'other', ...person, mobile: '555-010-3000' }]);
    expect(pickContact(other, 'c5', 'Jamie Poe')).toEqual({ why: 'TWICE' });
    // Nothing to compare: nobody is guessed to be the same.
    const bare = contactIndex([{ id: 'a', customerId: 'c5', name: 'Kit Orr' }, { id: 'b', customerId: 'c5', name: 'Kit Orr' }]);
    expect(pickContact(bare, 'c5', 'Kit Orr')).toEqual({ why: 'TWICE' });
  });

  it('never links across customers, or without a name', () => {
    expect(pickContact(index, 'c2', 'Quinn Avery')).toEqual({ why: 'NONE' });
    expect(pickContact(index, 'c3', 'Nobody Home')).toEqual({ why: 'NONE' });
    expect(pickContact(index, 'c1', '  ')).toEqual({ why: 'NO_NAME' });
    expect(pickContact(index, 'c1', null)).toEqual({ why: 'NO_NAME' });
  });
});

describe("data step job-po: the PO on the client's work order form", () => {
  it('reads yes with a number, yes without one, and no', () => {
    expect(poFacts([{ required: 'Yes ', po: ' QA-PO-77 ' }])).toEqual({ required: true, number: 'QA-PO-77', placeholder: false });
    expect(poFacts([{ required: 'YES', po: null }])).toEqual({ required: true, number: null, placeholder: false });
    expect(poFacts([{ required: 'NO', po: '' }])).toEqual({ required: false, number: null, placeholder: false });
  });

  it('leaves the answer empty when the form gave none', () => {
    expect(poFacts([{ required: null, po: null }])).toEqual({ required: null, number: null, placeholder: false });
    expect(poFacts([{ required: 'MAYBE', po: 'QA-AFE-1' }])).toEqual({ required: null, number: 'QA-AFE-1', placeholder: false });
  });

  it('does not take a dot or N/A for a number', () => {
    for (const typed of ['.', '...', '-', 'n/a', 'NA', 'None']) {
      expect(poFacts([{ required: 'YES', po: typed }])).toEqual({ required: true, number: null, placeholder: true });
    }
  });

  it('reads two form rows of one job together', () => {
    expect(poFacts([{ required: 'NO', po: '.' }, { required: 'YES', po: 'QA-PO-9' }])).toEqual({ required: true, number: 'QA-PO-9', placeholder: false });
  });
});
