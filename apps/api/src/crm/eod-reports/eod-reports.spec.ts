import { dropRepeatedLines, eodFormDetails, parseSearchDay } from './eod-reports.service';

describe('parseSearchDay', () => {
  const today = '2026-12-27';
  it('reads the day formats people type', () => {
    expect(parseSearchDay('2026-09-10', today)).toBe('2026-09-10');
    expect(parseSearchDay('9/10/2026', today)).toBe('2026-09-10');
    expect(parseSearchDay('Sep 10, 2026', today)).toBe('2026-09-10');
    expect(parseSearchDay('september 10', today)).toBe('2026-09-10');
  });
  it('takes the latest past day when there is no year', () => {
    expect(parseSearchDay('dec 28', today)).toBe('2025-12-28');
    expect(parseSearchDay('12/27', today)).toBe('2026-12-27');
  });
  it('ignores text and impossible days', () => {
    expect(parseSearchDay('scout', today)).toBeNull();
    expect(parseSearchDay('EOD-2026-00000003', today)).toBeNull();
    expect(parseSearchDay('feb 30 2026', today)).toBeNull();
    expect(parseSearchDay('may', today)).toBeNull();
  });
});

describe('dropRepeatedLines', () => {
  const l = (summary: string) => ({ summary });
  it('keeps one copy of a block exported twice', () => {
    expect(dropRepeatedLines([l('a'), l('b'), l('a'), l('b')], 2)).toEqual([l('a'), l('b')]);
  });
  it('leaves lines alone when they are not a repeated block', () => {
    const lines = [l('admin'), l('admin'), l('visit')];
    expect(dropRepeatedLines(lines, 3)).toBe(lines);
    expect(dropRepeatedLines([l('a'), l('b'), l('b'), l('a')], 2)).toHaveLength(4);
  });
});

describe('eodFormDetails', () => {
  it('reads title-case and upper-case exports alike', () => {
    const title = { 'Workday Start Time': '07:30 AM', 'Workday End Time': '04:30 PM', 'Total Business Miles': '42.00', 'Open WOs / Tickets Needing Closeout': 'WO-1' };
    const upper = { 'WORKDAY START TIME': '07:30 AM', 'OPEN WORK ORDERS / TICKETS NEEDING CLOSEOUT': 'WO-1', 'COURSE / CLASS': 'H2S', '# OF STUDENTS': '6' };
    expect(eodFormDetails([title], 0)).toEqual([
      { label: 'Workday', value: '07:30 AM – 04:30 PM' },
      { label: 'Business miles', value: '42.00' },
      { label: 'Open WOs / tickets', value: 'WO-1' },
    ]);
    expect(eodFormDetails([upper], 2)).toEqual([
      { label: 'Workday', value: '07:30 AM' },
      { label: 'Open WOs / tickets', value: 'WO-1' },
      { label: 'Training', value: 'H2S · 6 students' },
      { label: 'Photos', value: '2 in the client export (not imported)' },
    ]);
  });
  it('is empty when the form has nothing', () => {
    expect(eodFormDetails([], 0)).toEqual([]);
  });
});
