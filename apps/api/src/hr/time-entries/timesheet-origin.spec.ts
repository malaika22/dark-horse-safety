import { sheetKind, sheetLine, sheetOf, type SheetRow } from './timesheet-origin';

const row = (over: Partial<SheetRow>): SheetRow => ({
  file: 'Export\\Weekly\\SHEET A.csv',
  row: '4',
  person: 'DOE, JANE',
  day: '2026-02-03',
  number: '900001',
  date: '2026-02-08',
  supervisor: 'Sam Boss',
  supervisorKey: null,
  ...over,
});
const entry = {
  importKey: 'SHEET A.csv#5.tuesday',
  person: 'DOE, JANE',
  day: '2026-02-03',
};

describe('where a client time entry came from', () => {
  it('counts the heading as line 1 of the file', () => {
    expect(sheetLine('SHEET A.csv#5')).toMatchObject({ row: 4 });
    expect(sheetLine('SHEET A.csv#5.tuesday')).toMatchObject({ row: 4 });
  });

  it('finds the exact line, also between other sheets of the day', () => {
    const other = row({ row: '9', number: '900002' });
    expect(sheetOf(entry, [other, row({})])).toEqual({
      line: row({}),
      byDay: false,
    });
  });

  it('does not take the line of somebody else', () => {
    expect(
      sheetOf(entry, [row({ person: 'ROE, RICK', day: '2026-02-09' })]),
    ).toBeNull();
  });

  it('falls back to the only sheet of that person and day, and says so', () => {
    const elsewhere = { ...entry, importKey: 'Workbook.xlsx#77' };
    expect(sheetOf(elsewhere, [row({})])).toMatchObject({ byDay: true });
    expect(
      sheetOf(elsewhere, [row({}), row({ row: '9', number: '900002' })]),
    ).toBeNull();
  });

  it('names the kind of sheet by its file', () => {
    expect(sheetKind('TIMESHEET___OFFICE_ONLY.csv#1')).toBe('OFFICE');
    expect(sheetKind('Pay cycle.xlsx#1')).toBe('CYCLE');
    expect(sheetKind('WEEKLY SHEET.csv#1')).toBe('WEEKLY');
  });
});
