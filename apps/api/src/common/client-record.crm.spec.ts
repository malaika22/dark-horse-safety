import { assertCanArchive, isClientRecord } from './client-record';

describe('client records of the CRM', () => {
  it("knows the loader's codes from the app's own numbers", () => {
    expect(['40021', 'NM-QA', 'CUST-0001'].map((code) => isClientRecord('CUSTOMER', { code }))).toEqual([true, true, false]);
    expect(['CON-H-0a1b2c3d', 'CON-0001'].map((code) => isClientRecord('CONTACT', { code }))).toEqual([true, false]);
    expect(['LOC-0a1b2c3d4e5f', 'LOC-0001', 'LOC-12345'].map((code) => isClientRecord('SITE', { code }))).toEqual([true, false, false]);
  });

  it('keeps them on the lists: one of them is enough to refuse the whole selection', () => {
    expect(() => assertCanArchive('SITE', [{ code: 'LOC-0001' }])).not.toThrow();
    expect(() => assertCanArchive('SITE', [{ code: 'LOC-0a1b2c3d4e5f' }])).toThrow("This site came from the client's records, so it can't be archived.");
    expect(() => assertCanArchive('CONTACT', [{ code: 'CON-0001' }, { code: 'CON-H-1' }])).toThrow('1 of these 2 contacts came');
  });
});
