import { companyKey, customersNamed } from './company-name';

describe('company names', () => {
  it('compares without case, signs, "&" and company endings', () => {
    expect(companyKey('Acme. Tools')).toBe(companyKey('ACME TOOLS SERVICES, LLC'));
    expect(companyKey('Pine & Oak')).toBe(companyKey('Pine and Oak Inc'));
    expect(companyKey('Acme Tools')).not.toBe(companyKey('Acme Tool'));
  });

  const customers = [
    { id: '1', name: 'ACME TOOLS LLC' },
    { id: '2', name: 'Bolt', legalEntityName: 'Bolt Field Services, LLC' },
    { id: '3', name: 'Bolt Field' },
  ];
  const ids = (typed: string | null) => customersNamed(typed, customers).map(({ id }) => id);

  it('gives the one customer with the typed name, all of them when several have it, and never a near miss', () => {
    expect(ids('acme tools')).toEqual(['1']);
    expect(ids('Bolt Field')).toEqual(['2', '3']);
    expect(ids('Acme Tolos')).toEqual([]);
    expect(ids('Acme')).toEqual([]);
  });

  it('matches nothing without a name', () => {
    expect(ids(null)).toEqual([]);
    expect(customersNamed('LLC', [{ name: 'Services' }])).toEqual([]);
  });
});
