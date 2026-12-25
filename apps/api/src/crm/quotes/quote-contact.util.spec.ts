import { splitQuoteContact } from './quote-contact.util';

describe('splitQuoteContact', () => {
  it('splits name and phone', () => {
    expect(splitQuoteContact('Jane Doe 432-555-0100')).toEqual({ name: 'Jane Doe', phone: '432-555-0100', email: null });
    expect(splitQuoteContact('Jane +1 (432) 555-0100')).toEqual({ name: 'Jane', phone: '+1 (432) 555-0100', email: null });
    expect(splitQuoteContact('Jane Doe C-432-555-0100 O-ffice -432-555-0101').name).toBe('Jane Doe');
    expect(splitQuoteContact('Jane Doe-+1 (432) 555-0100').name).toBe('Jane Doe');
  });
  it('keeps a name with no phone, a phone with no name, and an email', () => {
    expect(splitQuoteContact('Jane Doe')).toEqual({ name: 'Jane Doe', phone: null, email: null });
    expect(splitQuoteContact("'+1 (432) 555-0100")).toEqual({ name: null, phone: '+1 (432) 555-0100', email: null });
    expect(splitQuoteContact('jd@example.com').email).toBe('jd@example.com');
    expect(splitQuoteContact('.')).toEqual({ name: null, phone: null, email: null });
    expect(splitQuoteContact('N/A').name).toBeNull();
    expect(splitQuoteContact('none given').name).toBeNull();
    expect(splitQuoteContact('Nate').name).toBe('Nate');
    expect(splitQuoteContact(null)).toEqual({ name: null, phone: null, email: null });
  });
});
