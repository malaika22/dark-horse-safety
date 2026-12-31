import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { gunzipSync } from 'zlib';
import { NotFoundException } from '@nestjs/common';
import { normalizeDefinition } from '../mobile/mobile-form-schema';
import type { PrismaService } from '../prisma/prisma.service';
import { formLayout, type FormLayout } from './form-layouts';
import { answersFromPermit, answersFromRows, appFormBody, formBody, type FormBody } from './form-view';
import { FormsService } from './forms.service';

const picture = (id: number) => `https://www.gocanvas.com/values/${id}`;
const stored = (id: number) => `https://files.example.com/media/x/${id}.jpg`;
const layoutOf = async (name: string) => (await formLayout(name)) as FormLayout;
const section = (body: FormBody, title: string) => body.sections.find((s) => s.title === title);
const answer = (body: FormBody, question: string) =>
  body.sections.flatMap((s) => s.items).find((item) => item.question === question);

// Invented answers, in the order and shape of the client's rows.
const jsaRows = [
  {
    source_row: 2,
    fields: {
      'Section Name': 'NAME',
      'COMPANY NAME': 'Example Oil',
      'JOB DESCRIPTION': 'Tank cleaning',
      'NEAREST HOSPITAL & PHONE NUMBER': 'Example General 432-555-0101',
      EMS: '911',
      'HAVE YOU WALKED YOUR WORK AREA?': 'YES',
      'ARE YOU WORKING AROUND LIVE SYSTEMS?': 'NO',
      'SELECT THE REQUIRED PPE': 'HARD HAT\nGLOVES',
      'IS THERE A LANGUAGE BARRIER BETWEEN ON-SITE SAFETY & CREW?': 'NO',
      'TECHNICIAN SIGNATURE': picture(11),
      NAME: 'Pat Example',
      'COMPANY & POSITION': 'Example Oil, Hand',
      SIGNATURE: picture(12),
      'TIME STAMP': '07:10 AM',
    },
  },
  { source_row: 3, fields: { 'Section Name': 'NAME', NAME: 'Sam Example', SIGNATURE: picture(13) } },
  { source_row: 5, fields: { 'Section Name': 'JOB STEP', 'JOB STEP': 'Second', HAZARD: 'Slips' } },
  { source_row: 4, fields: { 'Section Name': 'JOB STEP', 'JOB STEP': 'First', HAZARD: 'Gas', MITIGATION: 'Monitor' } },
];
const pictures = new Map([['11', stored(11)], ['12', stored(12)]]);

async function jsa(day = '2024-05-01', rows: Parameters<typeof answersFromRows>[1] = jsaRows) {
  const layout = await layoutOf('JOB SAFETY ANALYSIS');
  return formBody(layout, answersFromRows(layout, rows), day, pictures, (q) => (q === 'TECHNICIAN SIGNATURE' ? 'Alex Example' : null));
}

describe('a filed form, as it was filled in', () => {
  it('keeps the sections and the questions in the order of the form', async () => {
    const body = await jsa();
    const titles = body.sections.map((s) => s.title);
    const wanted = ['Job details', 'Emergency information', 'Checks before work', 'Protective equipment', 'Language', 'Crew sign-off', 'Job steps', 'End of the job'];
    expect(titles.filter((t) => wanted.includes(t))).toEqual(wanted);
    const questions = section(body, 'Checks before work')?.items.map((item) => item.question) ?? [];
    expect(questions.slice(0, 2)).toEqual(['HAVE YOU WALKED YOUR WORK AREA?', 'ARE YOU WORKING AROUND LIVE SYSTEMS?']);
  });

  it('puts repeating lines in a table, one row a line, in the order filed', async () => {
    const steps = section(await jsa(), 'Job steps')?.table;
    expect(steps?.columns.map((c) => c.question)).toEqual(['JOB STEP', 'HAZARD', 'MITIGATION']);
    expect(steps?.rows.map((row) => row.map((cell) => cell.text))).toEqual([['First', 'Gas', 'Monitor'], ['Second', 'Slips', null]]);
    // A blank cell of a safety table is pointed out.
    expect(steps?.columns[2].expected).toBe(true);
    const crew = section(await jsa(), 'Crew sign-off')?.table;
    expect(crew?.columns[0].question).toBe('NAME');
    expect(crew?.columns.at(-1)?.kind).toMatch(/photo|signature/);
    expect(crew?.rows).toHaveLength(2);
  });

  it('shows a safety question left blank, and folds the others', async () => {
    const body = await jsa();
    expect(answer(body, 'POLICE')).toMatchObject({ text: null, photos: [] });
    expect(answer(body, 'IS AIR MONITORING REQUIRED?')).toMatchObject({ text: null });
    const job = section(body, 'Job details');
    expect(job?.blank).toContain('JOB START TIME');
    expect(job?.items.every((item) => item.text)).toBe(true);
  });

  it('never calls blank what the form did not ask, or what we do not hold', async () => {
    const all = (body: FormBody) => JSON.stringify(body);
    // The new version's questions are not on a 2024 form, nor the old ones on a form of today.
    expect(all(await jsa('2024-05-01'))).not.toContain('ENERGY ISOLATION');
    const today = await jsa('2026-06-01', [{ source_row: 1, fields: { 'COMPANY NAME': 'Example Oil' } }]);
    expect(all(today)).not.toContain('HAVE YOU WALKED YOUR WORK AREA?');
    const rules = section(today, 'Life-saving rule steps')?.notHeld;
    expect(rules).toHaveLength(13);
    expect([rules?.[0], rules?.[12]]).toEqual(['CONFINED SPACE ENTRY', 'LINE OF FIRE']);
    const job = section(await jsa(), 'Job details');
    expect(job?.notHeld).toEqual(['CONTACT NAME & PHONE NUMBER']);
    expect(job?.blank).not.toContain('CONTACT NAME & PHONE NUMBER');
    // No language barrier: no translator was asked for.
    expect(section(await jsa(), 'Language')).toMatchObject({ blank: [], notHeld: [] });
  });

  it('says so when a whole safety section is blank, and leaves out parts the permit has no use for', async () => {
    const layout = await layoutOf('PERMIT TO WORK');
    const permit = (type: string) =>
      formBody(layout, answersFromRows(layout, [{ fields: { 'COMPANY NAME': 'Example Oil', 'PERMIT TYPE': type } }]), '2026-02-01', new Map());
    const hot = permit('HOT WORK PERMIT');
    expect(section(hot, 'Hot work')?.nothing).toBe(true);
    expect(hot.unused).toEqual(expect.arrayContaining(['Confined space', 'Entry log', 'Lock-out and tag-out']));
    const confined = permit('CONFINED SPACE PERMIT');
    expect(section(confined, 'Confined space')?.nothing).toBe(true);
    expect(confined.unused).toContain('Hot work');
  });

  it('matches pictures by their number, and keeps the place of one that is not stored', async () => {
    const body = await jsa();
    expect(answer(body, 'TECHNICIAN SIGNATURE')).toMatchObject({ kind: 'signature', text: null, photos: [{ url: stored(11) }], signer: 'Alex Example' });
    const crew = section(body, 'Crew sign-off')?.table;
    const signature = crew?.columns.findIndex((c) => c.kind === 'signature') ?? -1;
    expect(crew?.rows.map((row) => row[signature].photos)).toEqual([[{ url: stored(12) }], [{ url: null }]]);
  });

  it('shows phone numbers and contacts in full', async () => {
    expect(answer(await jsa(), 'NEAREST HOSPITAL & PHONE NUMBER')?.text).toBe('Example General 432-555-0101');
    expect(JSON.stringify(await jsa())).not.toContain('•');
  });

  it('says who, when and where at the top only: the same is no answer, another person is one', async () => {
    const layout = await layoutOf('JOB SAFETY ANALYSIS');
    const rows = [{ fields: { ...jsaRows[0].fields, 'EMPLOYEE NAME': 'Alex Example', COORDINATES: '31.5,-102.25' } }];
    const read = (by: string) =>
      JSON.stringify(formBody(layout, answersFromRows(layout, rows), '2024-05-01', pictures, undefined, { by, day: '2024-05-01', place: { lat: 31.5, lng: -102.25 } }));
    expect(read('Alex Example')).not.toMatch(/COORDINATES|EMPLOYEE NAME/);
    expect(read('Sam Example')).toContain('"question":"EMPLOYEE NAME","kind":"text","text":"Alex Example"');
    // Nor is a missing position a question left blank.
    expect(JSON.stringify(await jsa())).not.toContain('COORDINATES');
  });

  it('drops no answer: one no layout knows shows at the end', async () => {
    const body = await jsa('2024-05-01', [...jsaRows, { source_row: 9, fields: { 'A NEW QUESTION': 'An answer' } }]);
    expect(body.sections.at(-1)).toMatchObject({ title: 'Other answers', items: [{ question: 'A NEW QUESTION', text: 'An answer' }] });
  });

  it('reads the older permits, stored under short keys', async () => {
    const layout = await layoutOf('CONFINED SPACE PERMIT');
    const body = formBody(
      layout,
      answersFromPermit(layout, {
        submission_number: '2099 1-CSP',
        wo_reference_raw: '123',
        purpose_of_entry: 'Cleaning',
        fire_extinguishers: 'YES',
        entry_log: [{ name: 'Pat Example', entry_time: '08:00 AM', time_out: '09:00 AM' }],
        personnel: [{ name: 'Sam Example', signature: picture(12) }],
        something_new: 'Kept',
      }),
      '2022-05-01',
      pictures,
    );
    expect(answer(body, 'WORK NUMBER')?.text).toBe('123');
    expect(answer(body, 'FIRE EXTINGUISHERS')?.text).toBe('YES');
    const log = section(body, 'Entry log')?.table;
    expect(log?.columns.map((c) => c.question)).toEqual(['NAME', 'ENTRY TIME', 'EXIT TIME']);
    expect(log?.rows[0].map((cell) => cell.text)).toEqual(['Pat Example', '08:00 AM', '09:00 AM']);
    expect(section(body, 'Crew sign-off')?.table?.rows[0].some((cell) => cell.text === 'Sam Example')).toBe(true);
    expect(answer(body, 'SOMETHING NEW')?.text).toBe('Kept');
    expect(JSON.stringify(body)).not.toContain('2099 1-CSP');
  });

  it('reads an app form by the version it was filled in on', () => {
    const definition = normalizeDefinition([
      {
        id: 's1',
        title: 'Checks',
        fields: [
          { id: 'a', type: 'CHECKBOX', label: 'Area walked?' },
          { id: 'b', type: 'TEXT', label: 'Notes' },
          { id: 'c', type: 'TEXT', label: 'Supervisor', required: true },
          { id: 'd', type: 'TEXT', label: 'Why not?', visibleWhen: { field: 'a', equals: false } },
          { id: 'e', type: 'PHOTO', label: 'Site' },
          { id: 'f', type: 'STATIC_TEXT', label: 'Read this' },
        ],
      },
    ]);
    const body = appFormBody(definition, { a: true, e: '/uploads/site.jpg', gone: 'Kept' }, 'Alex Example');
    expect(body.sections[0].items).toEqual([
      { question: 'Area walked?', kind: 'yesno', text: 'YES', photos: [] },
      { question: 'Supervisor', kind: 'text', text: null, photos: [] },
      { question: 'Site', kind: 'photo', text: null, photos: [{ url: '/uploads/site.jpg' }] },
    ]);
    expect(body.sections[0].blank).toEqual(['Notes']);
    expect(answer(body, 'gone')?.text).toBe('Kept');
    const named = normalizeDefinition([{ id: 's1', title: 'Top', fields: [{ id: 'n', type: 'TEXT', label: 'EMPLOYEE NAME' }, { id: 'd', type: 'DATE', label: 'DATE' }] }]);
    const sent = (n: string, d: string) => appFormBody(named, { n, d }, 'Alex Example', { by: 'Alex Example', day: '2026-02-03' }).sections;
    expect(sent('Alex Example', '2026-02-03')).toEqual([]);
    expect(sent('Sam Example', '2026-02-01')[0].items.map((item) => item.text)).toEqual(['Sam Example', '2026-02-01']);
  });
});

describe('the layouts', () => {
  const read = (file: string) => JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as unknown;
  const data = join(__dirname, '..', '..', 'data');

  it('hold every question of the JSAs and permits to work we have', async () => {
    const folder = join(data, 'supplement');
    for (const [name, start] of [['JOB SAFETY ANALYSIS', 'jsa_details'], ['PERMIT TO WORK', 'permit_to_work_details']]) {
      const known = new Set((await layoutOf(name)).sections.flatMap((s) => s.questions.map((q) => q.q)));
      const unknown = new Set<string>();
      for (const file of readdirSync(folder).filter((f) => f.startsWith(start))) {
        const { rows } = read(join(folder, file)) as { rows: Array<{ fields?: object; payload?: { fields: object } }> };
        for (const row of rows)
          for (const q of Object.keys(row.fields ?? row.payload?.fields ?? {})) if (q !== 'Section Name' && !known.has(q)) unknown.add(q);
      }
      expect([...unknown]).toEqual([]);
    }
  });

  it('hold questions only: no phone number, email or picture link', () => {
    const text = JSON.stringify(read(join(data, 'form-layouts.json.gz')));
    expect(text).not.toMatch(/\d{3}[-. ]\d{3}[-. ]\d{4}|@\w|gocanvas/i);
  });

  it('answer null for a form there is no layout for', async () => {
    expect(await formLayout('constructor')).toBeNull();
  });
});

describe('GET /forms/:id', () => {
  const row = {
    id: 'form-1', code: 'SFS-1', submissionNumber: '2099 1-JSA', formName: 'Job Safety Analysis (GoCanvas)', status: 'LOCKED',
    workOrderId: 'wo-1', workOrderCode: '900', customerName: 'EXAMPLE', locationLabel: 'Example site', submittedByName: 'Alex Example',
    submittedById: null as string | null, submittedAt: new Date('2024-05-01T00:00:00.000Z'), values: { status: 'COMPLETED' }, meta: null as unknown,
    form: { code: 'SF-HANDOFF-JSA', title: 'JSA', definition: [] },
    reviews: [] as object[],
  };
  const service = (found: typeof row | null) =>
    new FormsService({
      safetyFormSubmission: { findUnique: () => Promise.resolve(found) },
      workOrder: { findUnique: () => Promise.resolve({ id: 'wo-1', code: '900', customer: { id: 'c-1', name: 'EXAMPLE' } }) },
      employee: { findUnique: () => Promise.resolve({ id: 'emp-1' }), findFirst: () => Promise.resolve({ id: 'emp-1' }) },
      formReview: { findMany: () => Promise.resolve([]) },
      workOrderPhoto: { findMany: () => Promise.resolve([{ storageKey: 'media/x/11.jpg', kind: 'photo', formName: 'ANOTHER FORM', columnName: 'X', workOrder: { code: '900' } }]) },
      $queryRaw: () =>
        Promise.resolve([
          ...jsaRows.map((payload) => ({ dataset: 'supp_jsa_details', payload: { submission_number: '2099 1-JSA', ...payload } })),
          { dataset: 'supp_jsa_calibration_due_dates', payload: { submission_number: '2099 1-JSA', calibration_due_raw: '6/1/24' } },
          // A form read in the same go: never mixed in.
          { dataset: 'supp_jsa_details', payload: { submission_number: '2099 2-JSA', fields: { 'Section Name': 'NAME', NAME: 'Other Example' } } },
        ]),
    } as unknown as PrismaService);

  it('gives the form with its links and its own pictures, whatever form name they were stored under', async () => {
    const { data } = await service(row).one('form-1');
    expect(data).toMatchObject({
      name: 'Job Safety Analysis', number: '2099 1-JSA', source: 'CLIENT_HISTORY', status: 'COMPLETED', review: null, changes: null, extendHref: null,
      // Not linked by id: the name only.
      filedBy: { name: 'Alex Example', employeeId: null },
      links: { workOrder: { id: 'wo-1', code: '900' }, customer: { id: 'c-1', name: 'EXAMPLE' } },
    });
    expect(answer(data, 'TECHNICIAN SIGNATURE')?.photos[0].url).toMatch(/media\/x\/11\.jpg$/);
    expect(answer(data, 'CALIBRATION DUE DATE')?.text).toBe('6/1/24');
    expect(section(data, 'Crew sign-off')?.table?.rows).toHaveLength(2);
  });

  it('links the person of an app form, and says where its review stands', async () => {
    const { data } = await service({
      ...row, status: 'SUBMITTED', submittedById: 'emp-1', submissionNumber: null as unknown as string,
      form: { code: 'F-1', title: 'Hot Work Permit', definition: [] },
      meta: { signatureUrl: '/uploads/s.png' },
    }).one('form-1');
    expect(data).toMatchObject({ source: 'MOBILE', review: { state: 'WAITING', round: 1, returnBlocked: null }, round: 1, changes: null, extendHref: null, filedBy: { employeeId: 'emp-1' } });
    expect(answer(data, 'Signature')).toMatchObject({ signer: 'Alex Example', photos: [{ url: '/uploads/s.png' }] });
  });

  it('an approved permit can be extended on its page; any other form can not', async () => {
    const approved = { ...row, status: 'SUBMITTED', reviews: [{ round: 1, decision: 'APPROVED', reason: null, decidedAt: new Date(), decidedByName: 'Q. BOSS', endedAt: null }] };
    const read = async (title: string) => (await service({ ...approved, form: { code: 'F-1', title, definition: [] } }).one('form-1')).data;
    expect(await read('PERMIT TO WORK')).toMatchObject({ review: { state: 'APPROVED', decidedBy: 'Q. BOSS' }, extendHref: '/safety/permits/SFS-1?extend=1' });
    expect((await read('JOB SAFETY ANALYSIS')).extendHref).toBeNull();
    await expect(service(approved).one('form-1', '2')).resolves.toMatchObject({ data: { review: null } });
    await expect(service({ ...approved, form: { code: 'F-1', title: 'QA', definition: [] } }).one('form-1', '2')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 404 for a form that does not exist', async () => {
    await expect(service(null).one('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
