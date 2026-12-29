/** One line of the client's supervisor list (dataset supp_supervisor_by_timesheet_row). */
export type SheetRow = {
  file: string;
  row: string;
  person: string;
  day: string;
  number: string | null;
  date: string | null;
  supervisor: string | null;
  supervisorKey: string | null;
};

const same = (a: string, b: string) =>
  a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * Where an import key points: "SHEET 3.csv#12" or, on the sheets with a week on each line, "SHEET.csv#12.monday".
 * The key counts the heading as line 1; the supervisor list counts from the line under it.
 */
export function sheetLine(importKey: string | null) {
  const found = /^(.+)#(\d+)(?:\.[a-z]+)?$/i.exec(importKey ?? '');
  return found && { file: found[1], row: Number(found[2]) - 1 };
}

/** Which of the client's timesheets a row is from; "CYCLE" is the workbook of one whole pay cycle. */
export const sheetKind = (importKey: string | null) =>
  /office/i.test(importKey ?? '')
    ? 'OFFICE'
    : /daily/i.test(importKey ?? '')
      ? 'DAILY'
      : /\.xlsx/i.test(importKey ?? '')
        ? 'CYCLE'
        : 'WEEKLY';

/**
 * The timesheet an entry was sent in on: its own line, which must name the same person; else the one sheet that person
 * sent for the day (`byDay`). Two sheets for the day name none.
 */
export function sheetOf(
  entry: { importKey: string | null; person: string; day: string },
  rows: SheetRow[],
): { line: SheetRow; byDay: boolean } | null {
  const mine = rows.filter((row) => same(row.person, entry.person));
  const line = sheetLine(entry.importKey);
  const exact =
    line &&
    mine.find(
      (row) =>
        row.file.split(/[\\/]/).pop() === line.file &&
        Number(row.row) === line.row,
    );
  if (exact) return { line: exact, byDay: false };
  const ofDay = mine.filter((row) => row.day === entry.day);
  return new Set(ofDay.map((row) => row.number)).size === 1
    ? { line: ofDay[0], byDay: true }
    : null;
}
