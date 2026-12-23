import { mergeStoredProfile } from './assets.service';

describe('mergeStoredProfile', () => {
  it('keeps raw handoff keys the app does not know and lets app keys win', () => {
    const stored = { asset_number: 'GM-001', serial_number: 'SN-1', maintenance_history: [{ id: 1 }], notes: 'old' };
    const merged = mergeStoredProfile(stored, { notes: 'new', checkedOutTo: 'A. TECH' });
    expect(merged).toEqual({
      asset_number: 'GM-001',
      serial_number: 'SN-1',
      maintenance_history: [{ id: 1 }],
      notes: 'new',
      checkedOutTo: 'A. TECH',
    });
  });

  it('starts from an empty object when nothing is stored', () => {
    expect(mergeStoredProfile(undefined, { notes: 'x' })).toEqual({ notes: 'x' });
    expect(mergeStoredProfile([1, 2], { notes: 'x' })).toEqual({ notes: 'x' });
  });
});
