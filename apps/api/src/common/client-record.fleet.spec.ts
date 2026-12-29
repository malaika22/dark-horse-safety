import { clientRecordReason, isClientRecord } from './client-record';

describe('client records of the fleet', () => {
  it("knows the loader's codes from the app's own numbers", () => {
    expect(isClientRecord('INSPECTION', { code: 'INS-H-0a1b2c3d4e5f' })).toBe(true);
    expect(isClientRecord('INSPECTION', { code: 'INS-22076' })).toBe(false);
    expect(isClientRecord('CALIBRATION', { code: 'CAL-H-0a1b2c3d4e5f' })).toBe(true);
    expect(isClientRecord('CALIBRATION', { code: 'CAL-0001' })).toBe(false);
  });
  it('says why in words', () => {
    expect(clientRecordReason('INSPECTION', { code: 'INS-H-1' })).toMatch(/inspection came from the client's records, so it is read-only/);
  });
});
