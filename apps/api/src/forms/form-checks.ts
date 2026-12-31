import type { FormAnswer, FormSection } from './form-view';
import { badNo } from './safety-questions';

/** Where on the form it is: the section, and the question or the cell of its table (counted from 0). */
export type FormPlace = { section: number; item?: number; row?: number; column?: number; label: string };
export type FormProblem = { kind: 'GAS' | 'NO' | 'SIGNATURE' | 'ITEM' | 'EMPTY'; text: string; places: FormPlace[] };
export type FormFact = { label: string; value: string };

type Table = NonNullable<FormSection['table']>;
const blank = (answer: FormAnswer) => !answer.text && !answer.photos.length;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- Gas readings -----------------------------------------------------------------------------------------------

export type GasLimit = { gas: string; low: number | null; first: number | null; high: number; printed: string };

/**
 * The limit printed in a column title: "O2 (19.5% - 23.5%)", "NORM (<50 uR/Hr)"; null when the title has none.
 * Too little oxygen is as bad as too much, so oxygen has two ends. The other gases read 0 in clean air: "LEL (10%-20%)"
 * and "CO (35PPM - 200PPM)" print two warning levels, and only a reading above the last number is outside. `first` is
 * the lower of the two, where a reading in between is worth saying but not a problem by itself.
 */
export function gasLimit(title: string): GasLimit | null {
  const match = /^([A-Z][A-Z0-9 /]*?)\s*\(\s*(<)?\s*(\d+(?:\.\d+)?)\s*(?:%|PPM)?\s*(?:-\s*(\d+(?:\.\d+)?)\s*(%|PPM)|uR\/Hr)/i.exec(title.trim());
  if (!match) return null;
  const [, gas, under, a, b, unit = ''] = match;
  if (!b) return under ? { gas, low: null, first: null, high: Number(a), printed: `under ${a}` } : null;
  const units = unit === '%' ? '%' : ` ${unit.toLowerCase()}`;
  if (/^O2$/i.test(gas)) return { gas, low: Number(a), first: null, high: Number(b), printed: `${a}${units} to ${b}${units}` };
  return { gas, low: null, first: Number(a) || null, high: Number(b), printed: `up to ${b}${units}` };
}

/** What the meter showed. "OL" (over limit) is above anything it can measure; "NA" and words are not a reading. */
export function gasReading(text: string | null): number | null {
  const value = (text ?? '').trim().replace(/^['"+-]+/, '').trim();
  if (/^(?:[O0]\s?L\b|OVER\s?LOAD)/i.test(value)) return Infinity;
  if (/^O$/i.test(value)) return 0;
  const match = /^(\d+(?:[.,]\d+)?|\.\d+)\s*(?:%|ppm)?\s*\+?$/i.exec(value);
  return match ? Number(match[1].replace(',', '.')) : null;
}

const outside = (limit: GasLimit, reading: number) =>
  reading > limit.high || (limit.low !== null && reading < limit.low);

function gasOf({ columns, rows }: Table) {
  const limits = columns.map((column) => gasLimit(column.question));
  let checked = 0;
  let unread = 0;
  let between = 0;
  const bad: Array<{ row: number; column: number }> = [];
  rows.forEach((row, r) =>
    row.forEach((cell, c) => {
      const limit = limits[c];
      if (!limit || !cell.text || /^\W*(?:n\W*a+h?|an)\W*$/i.test(cell.text) || !/[a-z0-9]/i.test(cell.text)) return;
      const reading = gasReading(cell.text);
      if (reading === null) unread += 1;
      else {
        checked += 1;
        if (outside(limit, reading)) bad.push({ row: r, column: c });
        else if (limit.first !== null && reading >= limit.first) between += 1;
      }
    }),
  );
  return { limits, any: limits.some(Boolean), checked, unread, between, bad };
}

// ---- Inspected items --------------------------------------------------------------------------------------------

const ASKS_STATE = /CONDITION|PASS OR FAIL|PASS \/ FAIL|RESULT|^(?:AIR HOSE|HOSE REEL|REGULATOR|CYLINDER FITTING)$/i;
const BAD_STATE = /^(?:FAIL(?:ED)?|BAD|POOR|REPAIR|OUT OF SERVICE|DAMAGED|DEFECTIVE|(?:REQUIRES|NEEDS) (?:REPAIR|SERVICE|REPLACEMENT))$/i;

/** The technician's own word that an item did not pass. "NA", "FAIR" and a blank are not. */
export const badItem = (question: string, answer: string | null) =>
  ASKS_STATE.test(question) && BAD_STATE.test((answer ?? '').trim());

/** The "at risk" column of a stop card or hazard list. */
const atRisk = (answer: string | null) => /^AT[ -]RISK$/i.test((answer ?? '').trim());

// ---- Yes and No -------------------------------------------------------------------------------------------------

/** The hazard lists of the two hot work forms: "BELTS, CONVEYORS & FEEDERS", "TANK TOPS" ... where No means it is not there. */
const HAZARD_LISTS = new Set(['Hot work on or near', 'Hot work']);
const ASKS = /\?|^(?:HAVE|HAS|HAD|IS|ARE|WAS|WERE|DO|DOES|DID|CAN|WILL|I)\b/i;

/**
 * A No that may be folded away: only in the forms' own hazard lists, and only for the plain name of a hazard. Anything
 * worded as a question ("HAVE YOU POSITIONED A FIRE EXTINGUISHER ...?") always stays in view, and so does every No on
 * any other form or section, where No can be the bad answer.
 */
export const foldsNo = (section: string, question: string, answer: string | null) =>
  HAZARD_LISTS.has(section) && !ASKS.test(question.trim()) && /^NO$/i.test((answer ?? '').trim());

/** "Is training valid?" answered No, in plain words. "False" to a statement counts the same; a blank or N/A is not a No. */
const saidNo = (question: string, answer: string | null) =>
  /^(?:NO|N|FALSE)$/i.test((answer ?? '').trim()) ? badNo(question) : null;

/** Each question of the form answered No where that is a problem, with every place it was. */
function noAnswers(sections: FormSection[]): FormProblem[] {
  const found = new Map<string, { people: boolean; places: FormPlace[] }>();
  const add = (what: string, people: boolean, place: FormPlace) =>
    found.set(what, { people, places: [...(found.get(what)?.places ?? []), place] });
  sections.forEach(({ items, table }, s) => {
    items.forEach((item, i) => {
      const what = saidNo(item.question, item.text);
      if (what) add(what, false, { section: s, item: i, label: 'See the question' });
    });
    table?.rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        const what = saidNo(table.columns[c].question, cell.text);
        const name = table.columns.findIndex((column) => isName(column.question));
        if (what) add(what, name >= 0, { section: s, row: r, column: c, label: row[name]?.text?.replace(/\s+/g, ' ') || lineName(table, r, c) });
      }),
    );
  });
  return [...found].map(([what, { people, places }]) => ({
    kind: 'NO',
    text: `${what}: answered No${places.length > 1 ? ` ${people ? `for ${places.length} people` : `${places.length} times`}` : ''}`,
    places,
  }));
}

// ---- The whole form ---------------------------------------------------------------------------------------------

const isName = (question: string) => /^NAME\b/i.test(question);
/** The words that say which line it is: its first two answers, without the one that is wrong. */
const lineName = (table: Table, row: number, skip: number) =>
  table.rows[row]
    .filter((cell, c) => c !== skip && cell.text && !/^N\/?A$/i.test(cell.text))
    .slice(0, 2)
    .map((cell) => cell.text!.replace(/\s+/g, ' ').slice(0, 60))
    .join(', ') || `Line ${row + 1}`;

/** What is wrong on the form by the form's own words, worst first. A blank or "NA" alone is never a problem. */
export function formProblems(sections: FormSection[]): FormProblem[] {
  const problems: FormProblem[] = [];
  const add = (kind: FormProblem['kind'], text: string, places: FormPlace[]) => problems.push({ kind, text, places });
  const gas: FormPlace[] = [];
  const items: FormPlace[] = [];
  const risks: FormPlace[] = [];
  sections.forEach(({ table, ...section }, s) => {
    section.items.forEach((item, i) => {
      if (badItem(item.question, item.text)) items.push({ section: s, item: i, label: `${item.question}: ${item.text}` });
      if (atRisk(item.text)) risks.push({ section: s, item: i, label: item.question });
    });
    if (!table) return;
    const readings = gasOf(table);
    const time = table.columns.findIndex((column) => /TIME/i.test(column.question));
    for (const { row, column } of readings.bad) {
      const limit = readings.limits[column]!;
      const at = table.rows[row][time]?.text;
      gas.push({ section: s, row, column, label: `${limit.gas} ${table.rows[row][column].text!.replace(/^['"+\s]+/, '')}${at ? ` at ${at}` : ''} (${limit.printed})` });
    }
    table.columns.forEach((column, c) =>
      table.rows.forEach((row, r) => {
        if (badItem(column.question, row[c].text)) items.push({ section: s, row: r, column: c, label: `${lineName(table, r, c)}: ${row[c].text}` });
      }),
    );
  });
  if (gas.length) add('GAS', `${count(gas.length, 'gas reading')} outside the limits printed on the form`, gas);
  problems.push(...noAnswers(sections));
  if (items.length) add('ITEM', `${count(items.length, 'item')} did not pass the inspection`, items);
  if (risks.length) add('ITEM', `${count(risks.length, 'point')} marked At risk`, risks);
  sections.forEach(({ table, title }, s) => {
    const [name, sign] = table ? signColumns(table) : [-1, -1];
    if (!table || sign < 0) return;
    const places = table.rows.flatMap((row, r) =>
      row[name].text && blank(row[sign]) ? [{ section: s, row: r, column: sign, label: row[name].text.replace(/\s+/g, ' ') }] : [],
    );
    if (places.length) add('SIGNATURE', `${count(places.length, 'name')} without a signature in ${title}`, places);
  });
  const empty = sections.flatMap((section, s) => (section.nothing ? [{ section: s, label: section.title }] : []));
  if (empty.length) add('EMPTY', `${count(empty.length, 'section')} with nothing filled in`, empty);
  return problems;
}

function signColumns({ columns }: Table): [name: number, sign: number] {
  const name = columns.findIndex((column) => isName(column.question));
  return [name, name < 0 ? -1 : columns.findIndex((column) => column.kind === 'signature')];
}

/** Readings on forms that print no limits. */
const GAS_TABLES = ['Gas readings', 'Tube readings'];

const answerTo = (sections: FormSection[], questions: string[]) => {
  for (const { items } of sections) for (const item of items) if (questions.includes(item.question) && item.text) return item.text;
  return null;
};

/** The few facts to read before the form: only the ones this form has. Who filed it, and when, are on the form itself. */
export function formSummary(sections: FormSection[], permit: boolean): FormFact[] {
  const facts: FormFact[] = [];
  const add = (label: string, value: string | null) => value && facts.push({ label, value });
  const from = answerTo(sections, ['ENTRY START TIME', 'START TIME', 'JOB START TIME']);
  if (permit) {
    const details = sections.filter((s) => s.title === 'Job details');
    // The app's permit asks each type apart: "PERMIT TYPE: HOT WORK PERMIT", Yes or No.
    const types = details.flatMap(({ items }) => items).flatMap(({ question, text }) => (text === 'YES' && question.startsWith('PERMIT TYPE: ') ? [question.slice(13)] : []));
    add('Permit type', answerTo(details, ['PERMIT TYPE'])?.split('\n').join(', ') ?? types.join(', '));
    add('Valid from', from);
    add('Valid until', answerTo(sections, ['EXPIRATION TIME']));
  } else {
    add('Job started', from);
    add('Job ended', answerTo(sections, ['JOB END TIME']));
  }
  let named = 0;
  let signed = 0;
  let lines = 0;
  const gas = { checked: 0, unread: 0, between: 0, bad: 0 };
  let inspected = 0;
  let failed = 0;
  let pictures = 0;
  let missing = 0;
  const count = (kind: string, { photos }: FormAnswer) => {
    if (kind === 'signature') return;
    pictures += photos.length;
    missing += photos.filter((photo) => !photo.url).length;
  };
  for (const { title, items, table } of sections) {
    for (const item of items) count(item.kind, item);
    if (!table) continue;
    const state = table.columns.findIndex((column) => ASKS_STATE.test(column.question));
    if (state >= 0) {
      inspected += table.rows.length;
      failed += table.rows.filter((row) => badItem(table.columns[state].question, row[state].text)).length;
    }
    table.rows.forEach((row) => row.forEach((cell, c) => count(table.columns[c].kind, cell)));
    const [name, sign] = signColumns(table);
    if (sign >= 0) {
      const crew = table.rows.filter((row) => row[name].text);
      named += crew.length;
      signed += crew.filter((row) => !blank(row[sign])).length;
    }
    const readings = gasOf(table);
    if (readings.any || GAS_TABLES.includes(title)) {
      lines += table.rows.length;
      gas.checked += readings.checked;
      gas.unread += readings.unread;
      gas.between += readings.between;
      gas.bad += readings.bad.length;
    }
  }
  if (named) add('Crew signed', `${signed} of ${named}`);
  if (lines) {
    const state = gas.bad
      ? `${gas.bad} outside the limits`
      : gas.between
        ? `${gas.between} between the two warning levels`
        : gas.checked && !gas.unread
          ? 'all within the limits'
          : null;
    add('Gas readings', [lines, state].filter(Boolean).join(', '));
  }
  const no = noAnswers(sections).length;
  if (no) add('Safety questions', `${no} answered No`);
  if (!permit && inspected) add('Items inspected', failed ? `${inspected}, ${failed} did not pass` : String(inspected));
  if (pictures) add('Pictures', missing ? `${pictures}, ${missing} not on file` : String(pictures));
  return facts;
}

/** Marks what the page shows differently: the cells outside a limit or not passed, and the No answers to fold. */
export function markForm(sections: FormSection[], problems: FormProblem[]) {
  for (const section of sections)
    for (const item of section.items) if (foldsNo(section.title, item.question, item.text)) item.folded = true;
  for (const { kind, places } of problems)
    for (const { section, item, row, column } of places) {
      const { items, table } = sections[section];
      if (kind === 'EMPTY') continue;
      if (item !== undefined) items[item].problem = true;
      else if (row !== undefined && column !== undefined) table!.rows[row][column].problem = true;
    }
}
