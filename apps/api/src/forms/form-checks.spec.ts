import { readFileSync } from 'fs';
import { join } from 'path';
import { gunzipSync } from 'zlib';
import { badItem, foldsNo, formProblems, formSummary, gasLimit, gasReading, markForm } from './form-checks';
import type { FormLayout } from './form-layouts';
import { airBody, assetBody, calibrationBody, parseRecordId, recordFormId, siteBody } from './form-records';
import type { FormAnswer, FormSection } from './form-view';
import { READY_FORMS } from './ready-form-templates';
import { badNo, isSorted, NO_IS_BAD, NO_IS_FINE, NO_IS_UNCLEAR } from './safety-questions';

// Invented answers throughout.
const cell = (text: string | null, photos: FormAnswer['photos'] = []): FormAnswer => ({ text, photos });
const signed = cell(null, [{ url: 'https://files.example.com/s.png' }]);
const section = (title: string, part: Partial<FormSection>): FormSection => ({ title, items: [], blank: [], notHeld: [], ...part });
const table = (columns: string[], rows: FormAnswer[][], kinds: Record<string, 'signature'> = {}) => ({
  columns: columns.map((question) => ({ question, kind: kinds[question] ?? ('text' as const) })),
  rows,
});
const gas = (...rows: Array<Array<string | null>>) =>
  section('Gas readings', {
    table: table(['TIME', 'O2 (19.5% - 23.5%)', 'LEL (10%-20%)', 'H2S (10PPM-15PPM)', 'CO (35PPM - 200PPM)', 'NORM (<50 uR/Hr)'], rows.map((row) => row.map((text) => cell(text)))),
  });

describe('gas readings', () => {
  it('takes the limits from the column title, and none from a title without them', () => {
    expect(gasLimit('O2 (19.5% - 23.5%)')).toMatchObject({ gas: 'O2', low: 19.5, high: 23.5, printed: '19.5% to 23.5%' });
    expect(gasLimit('LEL (10%-20%)')).toMatchObject({ gas: 'LEL', low: null, first: 10, high: 20, printed: 'up to 20%' });
    expect(gasLimit('NORM (<50 uR/Hr)')).toMatchObject({ gas: 'NORM', low: null, high: 50, printed: 'under 50' });
    for (const title of ['O2', 'TIME', 'LEL %', 'CYLINDER (2 OF 3)', 'READING (AM - PM)']) expect(gasLimit(title)).toBeNull();
  });

  it('reads what a technician writes, and does not guess at the rest', () => {
    const read = Object.fromEntries(['20.9', '20,9', '20.9%', "'+OL", 'Over load', 'O', '0', '.5', 'NA', 'good', '10-20', '', null].map((text) => [String(text), gasReading(text)]));
    expect(read).toEqual({
      '20.9': 20.9, '20,9': 20.9, '20.9%': 20.9, "'+OL": Infinity, 'Over load': Infinity, O: 0, '0': 0, '.5': 0.5,
      NA: null, good: null, '10-20': null, '': null, null: null,
    });
  });

  it('points out only what is outside the printed limits, with its place', () => {
    const sections = [
      section('Job details', {}),
      gas(['7:00', '20.9', '0', '0', '0', '10'], ['8:00', '19.4', '20', '15', '36', '50'], ['9:00', '23.6', '21', "'+OL", 'NA', null]),
    ];
    const [problem, ...rest] = formProblems(sections);
    expect(rest).toEqual([]);
    expect(problem).toMatchObject({ kind: 'GAS', text: '4 gas readings outside the limits printed on the form' });
    expect(problem.places).toEqual([
      { section: 1, row: 1, column: 1, label: 'O2 19.4 at 8:00 (19.5% to 23.5%)' },
      { section: 1, row: 2, column: 1, label: 'O2 23.6 at 9:00 (19.5% to 23.5%)' },
      { section: 1, row: 2, column: 2, label: 'LEL 21 at 9:00 (up to 20%)' },
      { section: 1, row: 2, column: 3, label: 'H2S OL at 9:00 (up to 15 ppm)' },
    ]);
    markForm(sections, [problem]);
    expect(sections[1].table!.rows.flat().filter((one) => one.problem)).toHaveLength(4);
  });

  it('says "all within the limits" only when every reading could be checked', () => {
    const state = (...rows: Parameters<typeof gas>) => formSummary([gas(...rows)], true).find((fact) => fact.label === 'Gas readings')?.value;
    expect(state(['7:00', '20.9', '0', '0', '0', null])).toBe('1, all within the limits');
    expect(state(['7:00', '20.9', 'NA', 'N/A', '0', null])).toBe('1, all within the limits');
    expect(state(['7:00', 'good', '0', '0', '0', null])).toBe('1');
    expect(state(['7:00', '20.9', '12', '0', '0', null])).toBe('1, 1 between the two warning levels');
    expect(state(['7:00', '18', '12', '0', '0', null])).toBe('1, 1 outside the limits');
  });
});

describe('the problems of a form', () => {
  const crew = table(['NAME', 'COMPANY', 'SIGNATURE'], [[cell('Pat Example'), cell('X'), signed], [cell('Sam Example'), cell('X'), cell(null)], [cell(null), cell(null), cell(null)]], { SIGNATURE: 'signature' });

  it('has a missing signature only on a line with a name; a picture we do not hold is not missing', () => {
    expect(formProblems([section('Crew sign-off', { table: crew })])).toEqual([
      { kind: 'SIGNATURE', text: '1 name without a signature in Crew sign-off', places: [{ section: 0, row: 1, column: 2, label: 'Sam Example' }] },
    ]);
    const held = { ...crew, rows: [[cell('Sam Example'), cell('X'), cell(null, [{ url: null }])]] };
    expect(formProblems([section('Crew sign-off', { table: held })])).toEqual([]);
    expect(formSummary([section('Crew sign-off', { table: crew })], false)).toContainEqual({ label: 'Crew signed', value: '1 of 2' });
  });

  it("has an item the technician's own word fails, not a blank, NA or fair one, nor the word elsewhere", () => {
    for (const word of ['Fail', 'FAILED', 'bad', 'OUT OF SERVICE', 'REQUIRES REPAIR']) expect(badItem('CONDITION', word)).toBe(true);
    for (const word of ['PASS', 'GOOD', 'FAIR', 'NA', 'N/A', '', null, 'bad weather']) expect(badItem('CONDITION', word)).toBe(false);
    expect(badItem('COMMENTS', 'BAD')).toBe(false);
  });

  it('has a safety section with no answer at all, and nothing when all is well', () => {
    expect(formProblems([section('Emergency information', { nothing: true, blank: ['EMS'] })])).toEqual([
      { kind: 'EMPTY', text: '1 section with nothing filled in', places: [{ section: 0, label: 'Emergency information' }] },
    ]);
    expect(formProblems([section('Job details', { blank: ['PHONE'], items: [{ question: 'TOOLS', kind: 'text', ...cell('NA') }] })])).toEqual([]);
  });

  it('leaves out of the summary what the form does not have', () => {
    expect(formSummary([section('Job details', { items: [{ question: 'START TIME', kind: 'time', ...cell('7:00') }] })], false)).toEqual([{ label: 'Job started', value: '7:00' }]);
    expect(formSummary([], true)).toEqual([]);
  });
});

describe('the No answers that fold into one line', () => {
  it('are plain hazard names on the two hot work lists, over every form we have; a question never folds', () => {
    const read = JSON.parse(gunzipSync(readFileSync(join(__dirname, '..', '..', 'data', 'form-layouts.json.gz'))).toString('utf8')) as { forms: Record<string, FormLayout> };
    const forms = Object.values(read.forms ?? (read as unknown as Record<string, FormLayout>)).filter((form) => Array.isArray(form?.sections));
    expect(forms.length).toBeGreaterThan(50);
    const folded = new Set<string>();
    for (const form of forms)
      for (const { title, questions } of form.sections) for (const { label } of questions) if (foldsNo(title, label, 'NO')) folded.add(label);
    // A new name here needs a person to say that No means "it is not there".
    expect([...folded].sort()).toMatchSnapshot();
    expect([...folded].filter((label) => /\?|^(?:HAVE|HAS|IS|ARE|DO|DOES|WAS|WERE)\b/i.test(label))).toEqual([]);
  });

  it('never include a question worded so that No is the bad answer, a Yes, or a No elsewhere', () => {
    expect(foldsNo('Hot work on or near', 'TANK TOPS', 'NO')).toBe(true);
    expect(foldsNo('Hot work on or near', 'TANK TOPS', 'YES')).toBe(false);
    expect(foldsNo('Hot work on or near', 'HAVE YOU POSITIONED A FIRE EXTINGUISHER?', 'NO')).toBe(false);
    expect(foldsNo('Checks before work', 'TANK TOPS', 'NO')).toBe(false);
  });
});

describe('a No that is a problem', () => {
  const read = JSON.parse(gunzipSync(readFileSync(join(__dirname, '..', '..', 'data', 'form-layouts.json.gz'))).toString('utf8')) as Record<string, FormLayout>;
  const questions = Object.entries(read)
    .filter(([name]) => /SAFETY ANALYSIS|PERMIT|RESCUE/i.test(name))
    .flatMap(([, form]) => form.sections.flatMap(({ title, questions }) => questions.map(({ kind, label }) => ({ title, kind, label: label.replace(/\s+/g, ' ').trim() }))));
  // Worded like a yes/no question or a statement to agree with, though they ask for something else.
  const NOT_YES_NO = [/^RESCUE TECH #/, /^(?:WHAT|HOW) /];

  it('is sorted by a person for every yes/no question of the JSAs, permits and rescue plans', () => {
    expect(questions.length).toBeGreaterThan(300);
    const asked = questions.filter(({ kind, label }) => kind === 'yesno' || label.includes('?') || /^(?:HAVE|HAS|IS|ARE|WAS|WERE|DO|DOES|DID|CAN|WILL|I|PLEASE CHECK)\b/i.test(label));
    const unsorted = asked.filter(({ title, label }) => !isSorted(label) && !foldsNo(title, label, 'NO') && !NOT_YES_NO.some((other) => other.test(label)));
    // A question listed here is new: decide whether No means something is wrong and add it to a list in safety-questions.ts.
    expect([...new Set(unsorted.map(({ label }) => label))]).toEqual([]);
  });

  it('has each question in one list only, and only questions that are on a form', () => {
    const lists = [...Object.keys(NO_IS_BAD), ...NO_IS_FINE, ...NO_IS_UNCLEAR];
    expect(new Set(lists).size).toBe(lists.length);
    // The ready templates and the forms of the phone app's design ask some of them with the client's typing mistakes put
    // right; forms made from an older edition still ask what is left out now.
    const { FIELD_FORMS } = jest.requireActual<{ FIELD_FORMS: Array<{ sections: Array<{ fields: Array<{ label: string }> }> }> }>('../../scripts/field-forms.cjs');
    const ready = [...READY_FORMS, ...FIELD_FORMS].flatMap(({ sections }) => sections.flatMap(({ fields }) => fields.map(({ label }) => label)));
    const left = READY_FORMS.flatMap(({ leftOut }) => leftOut.flatMap(([, questions]) => questions));
    const labels = [...questions.map(({ label }) => label), ...ready, ...left].map((label) => label.replace(/^\d+\. /, ''));
    expect(lists.filter((one) => !(one.endsWith('…') ? labels.some((label) => label.startsWith(one.slice(0, -1).trim())) : labels.includes(one)))).toEqual([]);
    expect(isSorted('IS THE NEW QUESTION SORTED?')).toBe(false);
  });

  it('is said in plain words with its places; Yes, N/A, a blank and a neutral No are not problems', () => {
    const crew = table(['NAME', 'IS TRAINING VALID?'], [[cell('Pat Example'), cell('NO')], [cell('Sam Example'), cell('YES')], [cell('Kim Example'), cell('N/A')], [cell('Lou Example'), cell(null)], [cell('Max Example'), cell('No')]]);
    const item = (question: string, text: string | null) => ({ question, kind: 'yesno' as const, ...cell(text) });
    const sections = [
      section('Checks before work', {
        items: [item('ARE YOU WORKING AROUND LIVE SYSTEMS?', 'NO'), item('HAVE ELECTRICAL HAZARDS BEEN IDENTIFIED?', 'NO'), item('HAVE YOU WALKED YOUR WORK AREA?', null), item('I HAVE COMMUNICATED WITH THE CREW AND THEY UNDERSTAND ALL PROCEDURES', 'False')],
      }),
      section('Crew sign-off', { table: crew }),
    ];
    const problems = formProblems(sections);
    expect(problems).toEqual([
      { kind: 'NO', text: 'Procedures not confirmed with the crew: answered No', places: [{ section: 0, item: 3, label: 'See the question' }] },
      { kind: 'NO', text: 'Training not valid: answered No for 2 people', places: [{ section: 1, row: 0, column: 1, label: 'Pat Example' }, { section: 1, row: 4, column: 1, label: 'Max Example' }] },
    ]);
    markForm(sections, problems);
    expect([sections[0].items[3].problem, sections[1].table!.rows[0][1].problem, sections[0].items[0].problem]).toEqual([true, true, undefined]);
    expect(formSummary(sections, false)).toContainEqual({ label: 'Safety questions', value: '2 answered No' });
    expect(badNo('is training  valid?')).toBe('Training not valid');
  });
});

describe('forms kept as client records', () => {
  it('keep their number in the id, spaces and all', () => {
    expect(parseRecordId(recordFormId('asset', '2099 1-EI'))).toEqual({ kind: 'asset', ref: '2099 1-EI' });
    expect(parseRecordId('cmxw5yx0t02zw7yd2g43m8joi')).toBeNull();
    expect(parseRecordId('other~1')).toBeNull();
  });

  it('shows the inspection date, a work number that is no job, the typed company and the gases in the order of the paper', () => {
    const site = siteBody({ wo_number: '', wo_reference_raw: 'Shop', customer: 'Example Oil', inspection_date: '2026-02-01' }, new Map());
    expect(site.sections[0].items.map((item) => [item.question, item.text])).toEqual([['WORK NUMBER', 'Shop'], ['CUSTOMER', 'Example Oil'], ['INSPECTION DATE', '02/01/2026']]);
    expect(siteBody({ wo_number: '900', wo_reference_raw: '900' }, new Map()).sections).toEqual([]);
    const air = airBody({ readings: [{ co_ppm: 0, o2_pct: 20.9, h2s_ppm: 0, lel_pct: 0, testing_time: '07:00 AM' }] }, new Map());
    expect(air.sections[0].table?.columns.map((column) => column.question)).toEqual(['TESTING TIME', 'O2 (%)', 'LEL (%)', 'H2S (PPM)', 'CO (PPM)']);
    expect(calibrationBody([{ pass_fail: 'PASS' }], 'Example Oil').sections[0].items[0]).toMatchObject({ question: 'COMPANY NAME', text: 'Example Oil' });
  });

  it('show their readings and items as tables, and find what did not pass', () => {
    const air = airBody({ technician: 'Alex Example', readings: [{ reading_kind: 'meter', time: '7:00', oxygen: 20.9 }] }, new Map());
    expect(air.sections.find((s) => s.title === 'Gas readings')?.table?.rows).toHaveLength(1);
    const site = siteBody({ items: [{ item_type: 'fire_extinguisher', serial_number: 'X1', condition: 'FAIL' }, { item_type: 'fire_extinguisher', serial_number: 'X2', condition: 'PASS' }] }, new Map());
    expect(formProblems(site.sections)).toMatchObject([{ kind: 'ITEM', places: [{ row: 0, label: 'X1: FAIL' }] }]);
    const devices = calibrationBody([{ device_serial: 'X3', pass_fail: 'PASS' }, { device_serial: 'X4', pass_fail: 'FAIL' }]);
    expect(formProblems(devices.sections)).toMatchObject([{ kind: 'ITEM', places: [{ row: 1, label: 'X4: FAIL' }] }]);
  });

  it('link each asset to its inspection', () => {
    const rented = assetBody([{ id: 'DHS-2', assetCode: 'DHS-2', assetLabel: 'HOSE', result: 'DAMAGED', flags: null, href: '/fleet/assets/DHS-2' }], [], 'Equipment on the report');
    expect(rented.sections[0]).toMatchObject({ title: 'Equipment on the report', table: { rows: [[{ text: 'DHS-2', href: '/fleet/assets/DHS-2' }, { text: 'HOSE' }, { text: 'DAMAGED' }]] } });
    const body = assetBody([{ id: 'i-1', assetCode: 'DHS-1', result: 'PASS', flags: null } as never], []);
    expect(JSON.stringify(body)).toContain('/fleet/inspections/i-1');
  });
});
