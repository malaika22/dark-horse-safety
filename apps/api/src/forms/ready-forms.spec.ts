import { readFileSync } from 'fs';
import { join } from 'path';
import { gunzipSync } from 'zlib';
import { MOBILE_FIELD_TYPES, normalizeDefinition, validateValues, type MobileField } from '../mobile/mobile-form-schema';
import { neverAsked, notPublishable } from '../safety/forms/form-publishing';
import { foldsNo, formProblems, formSummary, gasLimit } from './form-checks';
import type { FormLayout } from './form-layouts';
import { appAnswerTo, appFormBody } from './form-view';
import { readyFormKind } from './ready-forms';
import { isSorted } from './safety-questions';

type Field = { id: string; type: string; label: string; required?: boolean; options?: string[]; visibleWhen?: { field: string; equals: string } };
type ReadyForm = {
  code: string;
  title: string;
  layout: string;
  sections: Array<{ id: string; title: string; fields: Field[] }>;
  leftOut: Array<[section: string, questions: string[], why: string]>;
};
const { READY_FORMS, spelled } = jest.requireActual<{ READY_FORMS: ReadyForm[]; spelled: (label: string) => string }>('../../scripts/ready-forms.cjs');
const LAYOUTS = JSON.parse(gunzipSync(readFileSync(join(__dirname, '..', '..', 'data', 'form-layouts.json.gz'))).toString('utf8')) as Record<string, FormLayout>;

const form = (code: string) => READY_FORMS.find((one) => one.code === code)!;
const fields = ({ sections }: ReadyForm) => sections.flatMap((section) => section.fields);
const plain = (label: string) => label.replace(/^\d+\.\s*/, '').replace(/\s+/g, ' ').trim();
/** An invented answer to a question. */
const answer = ({ type, options, label }: MobileField): unknown =>
  type === 'TIME' ? '07:00'
  : type === 'NUMBER' ? 20
  : type === 'CHECKBOX' ? true
  : type === 'MULTIPLE_CHOICES' ? [options[0]]
  : options.length ? options[0]
  : type === 'PHOTO' || type === 'SIGNATURE' ? 'https://files.example.com/x.png'
  : gasLimit(plain(label)) ? (label.includes('O2') ? '20.9' : '0')
  : 'QA';
const filled = (one: ReadyForm, set: Record<string, unknown>, only: (field: MobileField) => boolean = (field) => field.required) => {
  const definition = normalizeDefinition(one.sections);
  const values = { ...Object.fromEntries(definition.sections.flatMap((section) => section.fields).filter(only).map((field) => [field.key, answer(field)])), ...set };
  return { definition, values };
};

describe.each(READY_FORMS.map((one) => [one.title, one] as const))('the ready-made form %s', (_title, one) => {
  it('reaches the phone whole: every field with a type it knows, its own id and its choices', () => {
    const { sections } = normalizeDefinition(one.sections);
    const sent = sections.flatMap((section) => section.fields);
    expect(sections.map(({ key, title }) => [key, title])).toEqual(one.sections.map(({ id, title }) => [id, title]));
    expect(sent.map(({ key, type, label, required, options, visibleWhen }) => ({ key, type, label, required, options, visibleWhen }))).toEqual(
      fields(one).map(({ id, type, label, required, options, visibleWhen }) => ({ key: id, type, label, required: Boolean(required), options: options ?? [], visibleWhen: visibleWhen ?? null })),
    );
    expect(new Set(sent.map((field) => field.key)).size).toBe(sent.length);
    expect(new Set(sections.map((section) => section.key)).size).toBe(sections.length);
    for (const { key, type } of sent) {
      expect(key).toMatch(/^[a-z0-9_]+$/);
      expect(MOBILE_FIELD_TYPES).toContain(type);
    }
    expect(notPublishable(one.sections)).toBeNull();
  });

  it('never requires a picture, or a line after the first', () => {
    const required = fields(one).filter((field) => field.required);
    expect(required.filter((field) => field.type === 'PHOTO')).toEqual([]);
    expect(required.filter((field) => /__(?!1__)\d+__/.test(field.id))).toEqual([]);
  });

  it("asks every question of the client's form, in its section and order, or says why not", () => {
    const layout = LAYOUTS[one.layout].sections;
    const leftOut = new Set(one.leftOut.flatMap(([section, questions]) => questions.map((question) => `${section} / ${question}`)));
    const questions = layout.flatMap(({ title, questions: list }) => list.map(({ label }) => `${title} / ${plain(spelled(label))}`));
    const asked = new Set(one.sections.flatMap(({ title, fields: list }) => list.map(({ label }) => `${title} / ${plain(label)}`)));
    expect(questions.filter((question) => !asked.has(question) && !leftOut.has(question))).toEqual([]);
    // Nothing is said to be left out that is asked or that the client's form never had.
    expect([...leftOut].filter((question) => asked.has(question) || !questions.includes(question))).toEqual([]);
    expect(one.leftOut.every(([, , why]) => why.length > 10)).toBe(true);
    // No question of our own.
    expect([...asked].filter((question) => !questions.includes(question)).map((question) => question.split(': ')[0])).toEqual(
      one.code === 'SF-READY-PTW' ? ['Job details / PERMIT TYPE', 'Job details / PERMIT TYPE', 'Job details / PERMIT TYPE'] : [],
    );
    expect(one.sections.map((section) => section.title)).toEqual(layout.map((section) => section.title).filter((title) => one.sections.some((section) => section.title === title)));
  });

  it('is sent with only its required answers, and refused without one of them', () => {
    const { definition, values } = filled(one, {});
    expect(validateValues(definition, values, { draft: false })).toEqual({});
    const always = definition.sections.flatMap((section) => section.fields).filter((field) => field.required && !field.visibleWhen);
    expect(Object.keys(validateValues(definition, {}, { draft: false })).sort()).toEqual(always.map((field) => field.key).sort());
  });

  it('has each yes/no question sorted: whether a No is a problem', () => {
    const unsorted = one.sections.flatMap(({ title, fields: list }) =>
      list
        .filter(({ type, options, label }) => (type === 'CHECKBOX' || (options?.[0] === 'YES' && !label.startsWith('PERMIT TYPE: '))) && !isSorted(plain(label)) && !foldsNo(title, plain(label), 'NO'))
        .map(({ label }) => label),
    );
    expect(unsorted).toEqual([]);
  });

  it('is known by its code as a JSA or a permit', () => {
    expect(readyFormKind(one.code).kind).toBe(one.code === 'SF-READY-JSA' ? 'JSA' : 'PERMIT');
    // appPermits, the forms list and the job page look for these words in the code; an admin may change the title.
    expect(one.code).toMatch(/JSA|PTW/);
  });
});

describe('questions that depend on another answer', () => {
  it('are not in the way while they are not asked, though they are required', () => {
    const jsa = form('SF-READY-JSA');
    const hidden = (set: Record<string, unknown>, leave: string[]) => {
      const { definition, values } = filled(jsa, set);
      for (const key of leave) delete values[key];
      return Object.keys(validateValues(definition, values, { draft: false }));
    };
    expect(hidden({ equipment_inspected: 'NO' }, ['inspection_report'])).toEqual([]);
    expect(hidden({ equipment_inspected: 'YES' }, ['inspection_report'])).toEqual(['inspection_report']);
  });

  it('open the parts of the permit to work that its type needs, and no other', () => {
    const ptw = form('SF-READY-PTW');
    const missing = (set: Record<string, string>) => {
      const { definition, values } = filled(ptw, set, (field) => field.required && !field.visibleWhen);
      const wrong = Object.keys(validateValues(definition, values, { draft: false }));
      return definition.sections.filter((section) => section.fields.some((field) => wrong.includes(field.key))).map((section) => section.title);
    };
    const [confined, hot, loto] = ['type_confined_space', 'type_hot_work', 'type_loto'];
    expect(missing({ [confined]: 'NO', [hot]: 'NO', [loto]: 'NO' })).toEqual([]);
    expect(missing({ [confined]: 'NO', [hot]: 'YES', [loto]: 'NO' })).toEqual(['Fire extinguishers', 'Hot work']);
    expect(missing({ [confined]: 'YES', [hot]: 'NO', [loto]: 'NO' })).toEqual(['Confined space', 'Rescue plan']);
    expect(missing({ [confined]: 'NO', [hot]: 'NO', [loto]: 'YES' })).toEqual(['Lock-out and tag-out']);
  });

  it('are named when they could never be asked again', () => {
    const jsa = form('SF-READY-JSA');
    const without = jsa.sections.map((section) => ({ ...section, fields: section.fields.filter((field) => field.id !== 'language_barrier') }));
    expect(neverAsked(without)).toMatch(/NAME OF CREW MEMBER TRANSLATING.*not on the form any more/);
    const renamed = jsa.sections.map((section) => ({ ...section, fields: section.fields.map((field) => (field.id === 'language_barrier' ? { ...field, options: ['SI', 'NO'] } : field)) }));
    expect(neverAsked(renamed)).toMatch(/not one of its choices any more/);
    expect(neverAsked(jsa.sections)).toBeNull();
  });
});

describe('what stops a form from being published', () => {
  const section = (...list: object[]) => [{ id: 's', title: 'S', fields: list }];
  it('is said in words', () => {
    expect(notPublishable([])).toMatch(/no questions/);
    expect(notPublishable(section())).toMatch(/no questions/);
    expect(notPublishable(section({ id: 'a', type: 'TEXT', label: 'A' }, { id: 'a', type: 'TEXT', label: 'B' }))).toMatch(/share one id/);
    expect(notPublishable(section({ id: 'a', type: 'SIGN_HERE', label: 'A' }))).toMatch(/does not know the type/);
    expect(notPublishable(section({ id: 'a', type: 'DROPDOWN', label: 'A' }))).toMatch(/no choices/);
    expect(notPublishable({ sections: section({ id: 'a', type: 'BOOLEAN', label: 'A' }) })).toBeNull();
  });
});

describe('a filed ready-made form in the viewer', () => {
  it('has its lines as the tables of the client\'s form, checked the same way', () => {
    const { definition, values } = filled(form('SF-READY-PTW-CONFINED-SPACE'), {
      gas__1__o2: '18.0', gas__2__time: '08:00', gas__2__o2: 'OL', entry__1__name: 'Pat Example',
      crew__1__name: 'Pat Example', crew__1__training_valid: 'NO', crew__3__name: 'Sam Example',
    });
    const { sections } = appFormBody(definition, values, 'Alex Example');
    const gas = sections.find((section) => section.title === 'Gas readings')!;
    expect(gas.items).toEqual([]);
    expect(gas.table!.columns.map((column) => column.question)).toEqual(['TESTING TIME', 'O2 (19.5% - 23.5%)', 'LEL (10%-20%)', 'H2S (0PPM - 10PPM)', 'CO (35PPM - 200PPM)']);
    expect(gas.table!.rows).toHaveLength(2);
    expect(gas.blank).toEqual(['NORM (<50 uR/Hr)', 'BENZENE (0PPM - 1PPM / 1PPM TWA)']);
    expect(formProblems(sections).map((problem) => problem.text)).toEqual([
      '2 gas readings outside the limits printed on the form',
      'Confined space training not valid: answered No',
      '1 name without a signature in Crew sign-off',
    ]);
    expect(formSummary(sections, true)).toEqual(expect.arrayContaining([{ label: 'Crew signed', value: '1 of 2' }, { label: 'Valid until', value: '07:00' }]));
    expect(appAnswerTo({ definition, values }, ['EXPIRATION TIME'])).toBe('07:00');
  });

  it('names the types of the permit to work, and shows no part it was not asked', () => {
    const { definition, values } = filled(form('SF-READY-PTW'), { type_confined_space: 'NO', type_hot_work: 'YES', type_loto: 'YES' }, (field) => field.required && field.visibleWhen?.field !== 'type_confined_space');
    const { sections } = appFormBody(definition, values, null);
    expect(formSummary(sections, true)[0]).toEqual({ label: 'Permit type', value: 'HOT WORK PERMIT, LOTO PERMIT (ENERGY CONTROL)' });
    const titles = sections.map((section) => section.title);
    expect(titles).toContain('Hot work');
    for (const title of ['Confined space', 'Rescue plan', 'Entry log']) expect(titles).not.toContain(title);
  });

  it('leaves questions of any other form as they were', () => {
    const definition = normalizeDefinition([{ id: 'a', title: 'A', fields: [{ id: 'note_1', type: 'TEXT', label: '1. NOTE' }, { id: 'more', type: 'TEXT', label: 'MORE' }] }]);
    expect(appFormBody(definition, { note_1: 'QA' }, null).sections).toEqual([{ title: 'A', items: [{ question: '1. NOTE', kind: 'text', text: 'QA', photos: [] }], blank: ['MORE'], notHeld: [] }]);
  });
});
