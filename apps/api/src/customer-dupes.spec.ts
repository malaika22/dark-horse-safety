// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pickMerges, coreKey } = require('../scripts/v8-steps/customer-dupes.cjs');

describe('customer-dupes pickMerges', () => {
  const c = (id: string, name: string, netsuiteId: string | null = null, workOrders = 0) => ({ id, code: netsuiteId ?? `NM-${id}`, name, netsuiteId, workOrders });

  it('merges a typed name into the one NetSuite customer with the same name', () => {
    expect(pickMerges([c('a', 'Acme Oil, LLC'), c('n', 'ACME OIL LLC', '101')])).toEqual([{ src: 'a', dst: 'n', rule: 'name' }]);
  });

  it('merges typed-only duplicates into the one with the most work orders', () => {
    expect(pickMerges([c('a', 'B & C Services', null, 1), c('b', 'b and c services', null, 4)])).toEqual([{ src: 'a', dst: 'b', rule: 'name' }]);
  });

  it('leaves NetSuite duplicates and ambiguous cores alone', () => {
    expect(pickMerges([c('a', 'Acme'), c('n1', 'ACME', '1'), c('n2', 'acme', '2')])).toEqual([]);
    expect(pickMerges([c('a', 'Permian Oil'), c('n1', 'Permian Energy LLC', '1'), c('n2', 'Permian Gas Inc', '2')])).toEqual([]);
  });

  it('uses the client alias rule: one NetSuite customer with the same core of 5+ characters', () => {
    expect(coreKey('Gladiator Energy Services, LLC')).toBe('gladiator');
    expect(pickMerges([c('a', 'Gladiator'), c('n', 'GLADIATOR ENERGY LLC', '7')])).toEqual([{ src: 'a', dst: 'n', rule: 'core' }]);
    expect(pickMerges([c('a', 'XTO'), c('n', 'XTO ENERGY INC', '8')])).toEqual([]);
  });
});
