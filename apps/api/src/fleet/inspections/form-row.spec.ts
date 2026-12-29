import { nextLine, rowOfAsset, splitRow, type FormRow } from './form-row';

const row = (n: number, fields: Record<string, unknown>): FormRow => ({ key: `FORM.csv|${n}`, fields });
const asset = (assetCode: string, assetLabel: string) => ({ assetCode, assetLabel });
const none = new Map<string, string>();

describe('which row of a form is about an asset', () => {
  const mask = asset('TST-1', 'Respiratory · Facepiece – Medium (Scott)');
  const hose = asset('TST-2', 'Breathing Air Supply · Air Hose – 25 ft');
  const hose2 = asset('TST-3', 'Breathing Air Supply · Air Hose – 25 ft');
  const rows = [
    row(1, { COMMENTS: 'Done', 'ASSET DESCRIPTION': '1 - 25 FT HOSE' }),
    row(2, { COMMENTS: 'Done', 'ASSET DESCRIPTION': '2 - 25 FT HOSE' }),
    row(3, { COMMENTS: 'Done', 'ASSET DESCRIPTION': 'SCOTT MASK - MEDIUM' }),
  ];

  it('pairs the only row and the only asset of a kind', () => {
    expect(rowOfAsset(rows, [mask, hose, hose2], none, mask)).toBe(rows[2]);
  });
  it('does not guess between two alike, on the form or in the register', () => {
    expect(rowOfAsset(rows, [mask, hose, hose2], none, hose)).toBeNull();
    // One 25 ft hose in the register, two on the form: one of the rows is another asset's.
    expect(rowOfAsset(rows, [mask, hose], none, hose)).toBeNull();
    expect(rowOfAsset([rows[2]], [mask, { ...mask, assetCode: 'TST-9' }], none, mask)).toBeNull();
  });
  it('does not pair a kind the form has no fixed wording for', () => {
    const misc = asset('TST-4', 'Misc');
    expect(rowOfAsset([row(1, { DESCRIPTION: 'MISC' }), row(2, {})], [misc, mask], none, misc)).toBeNull();
  });
  it('takes the asset number where the files give it, and leaves an asset on two rows out', () => {
    const blank = [row(1, { PHOTO: 'a' }), row(2, { PHOTO: 'b' }), row(3, { PHOTO: 'c' })];
    const numbers = new Map([['FORM.csv|1', 'TST-1'], ['FORM.csv|2', 'TST-2'], ['FORM.csv|3', 'TST-2']]);
    expect(rowOfAsset(blank, [mask, hose], numbers, mask)).toBe(blank[0]);
    expect(rowOfAsset(blank, [mask, hose], numbers, hose)).toBeNull();
    expect(nextLine('A\\FORM.csv|12')).toBe('A\\FORM.csv|13');
  });
  it('a form with one row and one asset is about that asset', () => {
    const one = row(1, { COMMENTS: 'Done' });
    expect(rowOfAsset([one], [asset('TST-5', 'Misc')], none, asset('TST-5', 'Misc'))).toBe(one);
  });
  it('tells what the whole form says from what the row says', () => {
    expect(splitRow(rows, rows[2])).toEqual({ shared: { COMMENTS: 'Done' }, own: { 'ASSET DESCRIPTION': 'SCOTT MASK - MEDIUM' } });
    expect(splitRow(rows, null).own).toEqual({});
  });
});
