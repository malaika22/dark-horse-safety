import { readFileSync } from 'fs';
import { join } from 'path';
import { gunzipSync } from 'zlib';
import { MOBILE_FIELD_TYPES, normalizeDefinition, validateValues, type MobileField } from '../mobile/mobile-form-schema';
import { askedCount, neverAsked, phoneProblems } from '../safety/forms/form-publishing';
import { foldsNo, formProblems, formSummary, gasLimit } from './form-checks';
import type { FormLayout } from './form-layouts';
import { appAnswerTo, appFormBody } from './form-view';
import { READY_FORMS, type ReadyForm } from './ready-form-templates';
import { READY_KINDS, readyFormCode, readyFormKind, readyTemplateOf, type ReadyFormCode } from './ready-forms';
import { isSorted } from './safety-questions';

const LAYOUTS = JSON.parse(gunzipSync(readFileSync(join(__dirname, '..', '..', 'data', 'form-layouts.json.gz'))).toString('utf8')) as Record<string, FormLayout>;

/** Typing mistakes on the client's forms, which the templates put right. */
const SPELLING = [
  ['PER-JOB', 'PRE-JOB'], ['ADQUATE', 'ADEQUATE'], ['ADDITONAL', 'ADDITIONAL'], ['PNUMATIC', 'PNEUMATIC'], ['REFERANCE', 'REFERENCE'],
  ['RETRIVAL', 'RETRIEVAL'], ['RESUSITATOR', 'RESUSCITATOR'], ['TECHNICAN', 'TECHNICIAN'], ['METHODS OR RESCUE', 'METHODS OF RESCUE'],
  ['STATIONSED', 'STATIONED'], ['AVACUATION', 'EVACUATION'], ['PERMITED', 'PERMITTED'], ['ADDITIONAL HAZARD THAT NEED', 'ADDITIONAL HAZARDS THAT NEED'],
  ['PROPMT', 'PROMPT'], ['ADVACENT', 'ADJACENT'], ['GUAGE', 'GAUGE'],
];
const spelled = (label: string) => SPELLING.reduce((text, [wrong, right]) => text.replace(new RegExp(`\\b${wrong}\\b`, 'g'), right), label.trim());

const HEADER: [string, string[]] = ['Every page', ['LOGO', 'NO.', 'EMPLOYEE NAME', 'SUBMISSION DATE', 'SUBMISSION TIME', 'SUBMISSION LOCATION', 'SUBMISSION ID', 'SUBMITTED BY', 'CAPTURED AT', 'PAGE']];
const EQUIPMENT = ['EQUIPMENT DESCRIPTION', 'SERIAL # (IF APPLICABLE)', 'EXPIRATION DATE (IF APPLICABLE)', 'OVERALL CONDITION', 'PICTURE #1', 'PICTURE #2'];
/**
 * What each approved paper prints, in its order: the proof that nothing on it was forgotten. The words are the paper's,
 * typing mistakes too, except where the paper prints a column's head cut short ("TIME", "O2") or a picture four times
 * under one name. The JSA and the permit have the section names of the form viewer.
 */
const PAPERS: Partial<Record<ReadyFormCode, Array<[string, string[]]>>> = {
  'SF-READY-JSA': [
    ['Job details', ['COMPANY NAME', 'CONTACT NAME & PHONE NUMBER', 'COMPANY HSE REP', 'LOCATION NAME / WELL NUMBER / RIG #', 'JOB DESCRIPTION', 'JOB START TIME']],
    ['Emergency information', ['POLICE', 'EMS', 'FIRE', 'NEAREST HOSPITAL & PHONE NUMBER', 'EMERGENCY RESPONSE PROCEDURES']],
    ['Life-saving rule steps', [
      'CONFINED SPACE ENTRY', 'BYPASSING SAFETY CONTROLS', 'ENERGY ISOLATION', 'ELECTRICAL', 'EXCAVATION', 'SAFE MECHANICAL LIFTING', 'HOT WORK',
      'WORKING AROUND MOBILE EQUIPMENT', 'WORKING AT HEIGHTS', 'BREAKING CONTAINMENT', 'DRIVING', 'WORK AUTHORIZATION', 'LINE OF FIRE',
    ]],
    ['Other hazards', ['CHECK ALL THAT APPLY:']],
    ['Crew sign-off', ['NAME', 'COMPANY & POSITION', 'SIGNATURE', 'TIME STAMP', 'TRAINING VERIFICATION']],
    // The end time is printed beside the start time; it is only known after the work.
    ['End of the job', ['TECHNICIAN SIGNATURE', 'JOB END TIME']],
  ],
  'SF-READY-PTW': [
    ['Job details', ['COMPANY NAME', 'WORK NUMBER', 'CONTACT NAME & PHONE NUMBER', 'LOCATION NAME / WELL NUMBER / RIG #', 'NAME OF SUPERVISOR ON SITE IN CHARGE OF CREW', 'PERMIT TYPE', 'PURPOSE OF PERMIT (JOB DESCRIPTION)', 'START TIME', 'EXPIRATION TIME']],
    ['Briefing and communication', [
      'HAS PER-JOB MEETING BEEN CONDUCTED?', 'JSA DOCUMENT #', 'HOW WILL YOU AND THE CREW COMMUNICATE?', 'WHAT IS THE WEATHER CONDITION?',
      'I HAVE COMMUNICATED WITH THE CREW AND THEY UNDERSTAND ALL PROCEDURES ARE TO BE FOLLOWED AND COMPLETED PRIOR TO ANY SERVICE OR MAINTENANCE WORK AND / OR BEFORE ANY AREA WHERE PERMITED WORK POSES A HAZARD TO THE EMPLOYEE. FAILURE TO FOLLOW PROCEDURE MAY RESULT IN DISCIPLINARY ACTION UP TO AND INCLUDING BEING REMOVED FROM THE JOB SITE.',
    ]],
    ['Gas monitors', ['MAKE & MODEL', 'EQUIPMENT PHOTO', 'SERIAL NUMBER', 'LAST CALIBRATION DATE']],
    ['Gas readings', ['TESTING TIME', 'SAMPLE LOCATION', 'O2 (19.5% - 23.5%)', 'LEL (10%-20%)', 'H2S (0PPM - 10PPM)', 'CO (35PPM - 200PPM)', 'NORM (<50 uR/Hr)', 'BENZENE (0PPM - 1PPM / 1PPM TWA)']],
    ['Confined space', ['PERMIT TYPE', 'ELEVATION', 'PORTAL SIZE', 'SPACE ACCESS', 'INTERNAL CONFIGURATION', 'PROVIDE INFORMATION ON THE SPACE BEING ENTERED. TANK SERIAL #', 'LINE(S) BROKEN - CAPPED - BLANKED', 'VENTILATION', 'PURGE - FLUSH & VENT', 'SECURED AREA']],
    ['Rescue plan', ['METHODS OR RESCUE', 'SUMMARIZATION OF ON-SITE RESCUE PLAN', 'IS PRE-RIGGING REQUIRED?', 'RESCUE EQUIPMENT REQUIRED']],
    ['Breathing equipment', ['ASSET NUMBER', 'EQUIPMENT PHOTO', 'CONDITION']],
    ['Crew sign-off', ['NAME & COMPANY', 'SIGNATURE', 'TIME STAMP', 'DUTY', 'TRAINING VERIFICATION']],
    ['Entry log', ['ENTRY TIME', 'NAME OF ENTRANT', 'EXIT TIME']],
    ['End of the job', ['NOTES & COMMENTS', 'ALL DARK HORSE SAFETY TOOLS & EQUIPMENT HAVE BEEN CLEANED AND PUT AWAY', 'DARK HORSE SAFETY TECHNICIAN #1', 'DARK HORSE SAFETY TECHNICIAN #2', 'PHOTO #1', 'PHOTO #2', 'PHOTO #3', 'PHOTO #4']],
  ],
  'SF-READY-AIR-QUALITY': [
    ['Company information', ['WORK NUMBER', 'COMPANY NAME', 'CONTACT NAME & PHONE NUMBER', 'LOCATION NAME / WELL NUMBER / RIG #', 'DETECTION EQUIPMENT TYPE', 'EQUIPMENT SERIAL NUMBER', 'HAS YOUR EQUIPMENT BEEN INSPECTED & WITHIN CALIBRATION?']],
    ['Continuous monitoring with BW MAX XT II', ['TESTING TIME', 'O2 (19.5% - 23.5%)', 'LEL (10%-20%)', 'H2S (0PPM - 10PPM)', 'CO (35PPM - 200PPM)', 'LOCATION PHOTO']],
    ['Summary', ['COMMENTS', 'TECHNICIAN SIGNATURE']],
  ],
  'SF-READY-NOISE': [
    ['Company information', ['COMPANY NAME', 'CONTACT NAME & PHONE NUMBER', 'WORK NUMBER', 'LOCATION NAME / WELL NUMBER / RIG #']],
    ['Continuous monitoring results', ['LOCATION / EQUIPMENT TYPE', 'READING (DBA)', 'HEARING PROTECTION REQUIRED']],
    ['Summary', ['TECHNICIAN SIGNATURE', 'COMMENTS']],
  ],
  'SF-READY-BBS': [
    ['Job site information', ['COMPANY NAME', 'LOCATION', 'JOB TYPE', 'TYPE OF OBSERVATION']],
    ['Scorecard', [
      'WORK PERMIT / JSA', 'TRAINED ON TASK', 'TRAINED ON BBS', 'EYE / HEAD', 'PROPER PPE', 'PROPER POSITION',
      'SMALLER LOADS', "DON'T TWIST BODY", 'GET CLOSE TO ITEM', 'AWARE OF HAZARDS', 'PROPMT CLEAN UP',
      'EQUIPMENT', 'CHEMICALS', 'ADVACENT WORK', 'TOOLS ARE SAFE', 'LOCK OUT / TAG OUT',
      'FALL HAZARDS', 'ASK FOR HELP', 'NOT RUSHING', 'HOUSEKEEPING', 'TRIPPING HAZARDS',
    ]],
    ['Employee acknowledgement', ['EMPLOYEE SIGNATURE', 'COMMENTS', 'PICTURE']],
  ],
  'SF-READY-INCIDENT': [
    ['Incident information', ['CLIENT NAME (IF APPLICABLE)', 'REPORT DATE', 'INCIDENT TYPE', 'INCIDENT LOCATION']],
    ['General information', [
      'WEATHER CONDITIONS', 'WAS THE SUPERVISOR INFORMED IMMEDIATELY?', 'WERE EMERGENCY SERVICES CONTACTED?', 'IF YES, WAS AN AMBULANCE DISPATCHED?', 'WAS THE EMPLOYEE TAKEN TO THE HOSPITAL?',
      'LIST ANY EQUIPMENT INVOLVED', 'WHICH BODY PARTS WERE INJURED', 'LIST THE ROOT CAUSE OF THE ACCIDENT / INCIDENT', 'NAMES OF WITNESSES', 'ACTIONS RECOMMENDED OR TO BE TAKEN TO PREVENT RECURRENCE',
    ]],
    ['Pictures of damage', ['PICTURE #1', 'PICTURE #2', 'PICTURE #3', 'PICTURE #4', 'PICTURE #5', 'PICTURE #6']],
    ['Signatures', ['INVESTIGATOR NAME', 'INVESTIGATOR SIGNATURE', 'SUPERVISOR NAME', 'SUPERVISOR SIGNATURE']],
  ],
  'SF-READY-EXTINGUISHER': [
    ['Company information', ['COMPANY NAME', 'CONTACT NAME & PHONE NUMBER', 'WORK NUMBER', 'LOCATION NAME / WELL NUMBER / RIG #']],
    ['Fire extinguisher inspection', ['LOCATION', 'SERIAL NUMBER', 'AGENT', 'BRAND', 'SIZE', '6 YR DATE', 'HYDRO DATE', 'CONDITION', 'SERVICE PERFORMED', 'COMMENTS']],
    ['Summary', ['COMMENTS', 'EMPLOYEE SIGNATURE']],
  ],
  'SF-READY-CUSTOMER-OWNED': [
    ['Company information', ['COMPANY NAME', 'WORK NUMBER', 'CONTACT NAME & PHONE NUMBER', 'LOCATION NAME OR EQUIPMENT INFORMATION']],
    ['Equipment description', ['EQUIPMENT DESCRIPTION', 'OVERALL CONDITION', 'ADDITIONAL COMMENTS']],
    ['Summary', ['EMPLOYEE SIGNATURE', 'PICTURE #1', 'PICTURE #2', 'PICTURE #3']],
  ],
  'SF-READY-RIG-INSPECTION': [
    ['Company information', ['WORK NUMBER', 'CONTACT NAME & PHONE NUMBER', 'LOCATION SIGN', 'JOB #:', 'INSPECTION DATE', 'RIG #', 'OPERATOR & LOCATION NAME']],
    ['Fire extinguisher inspection', ['SERIAL NUMBER', 'AGENT', 'BRAND', 'SIZE', 'MANF DATE', 'ANNUAL DUE DATE', '6 YR DATE', 'HYDRO DATE', 'CONDITION', 'GUAGE', 'TAG / INSPECTION']],
    ['Monitor inspection', ['SERIAL NUMBER', 'BRAND', 'PASS / FAIL / REPAIR', 'FRONT', 'BACK']],
    ['Equipment description', EQUIPMENT],
    ['Breathing air equipment inspection', EQUIPMENT],
    ['Summary', ['ADDITIONAL COMMENTS', 'APPROVED BY:', 'TECHNICIAN SIGNATURE']],
  ],
  'SF-READY-CALIBRATION': [
    ['Company information', ['COMPANY NAME', 'CONTACT NAME & PHONE NUMBER', 'WORK ORDER NUMBER', 'RIG NUMBER (IF APPLICABLE)']],
    ['Gas cylinder information', ['LOT NUMBER', 'EXPIRATION DATE', 'TEMPERATURE']],
    ['Gas levels', ['HYDROGEN SULFIDE', 'METHANE', 'NITROGEN', 'CARBON MONOXIDE', 'OXYGEN']],
    ['Serial number', ['SERIAL NUMBER', 'BRAND', 'PASS OR FAIL', 'REPLACED']],
    ['Summary', ['TECHNICIAN SIGNATURE', 'CUSTOMER SIGNATURE', 'COMMENTS']],
  ],
  'SF-READY-RENTAL': [
    ['Company information', ['COMPANY NAME', 'WORK ORDER NUMBER', 'LOCATION', 'CONTACT NAME & PHONE NUMBER', 'TASK']],
    ['Asset number', ['ASSET NUMBER', 'ASSET DESCRIPTION', 'EQUIPMENT CONDITION', 'PICTURE OF EQUIPMENT #1', 'PICTURE OF EQUIPMENT #2', 'PICTURE OF EQUIPMENT #3', 'PICTURE OF EQUIPMENT #4']],
    ['Summary', ['NOTES', 'TECHNICIAN SIGNATURE']],
  ],
};
/** Asked by the same version of the client's form, though the paper does not print it; "section" alone is all of it. */
const NOT_PRINTED: Partial<Record<ReadyFormCode, string[]>> = {
  'SF-READY-JSA': [
    'Job details / NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER',
    'Emergency information / NON-EMERGENCY PHONE NUMBERS',
    'Other hazards / ARE THERE ANY OTHER ADDITIONAL HAZARDS THAT NEED TO BE ADDRESSED?',
    'Extra job steps',
    'End of the job / COMMENTS',
    'End of the job / PICTURES FOR REFERENCE',
  ],
  'SF-READY-PTW': [
    'Job details / PERMIT TYPE: CONFINED SPACE PERMIT',
    'Job details / PERMIT TYPE: HOT WORK PERMIT',
    'Job details / PERMIT TYPE: LOTO PERMIT (ENERGY CONTROL)',
    'Briefing and communication / HAVE YOU ESTABLISHED A COMMUNICATION METHOD ON LOCATION WHILE WORK IS BEING PERFORMED?',
    'Fire extinguishers',
    'Hot work',
    'Rescue plan / ANCHORAGE INFORMATION',
    'Lock-out and tag-out',
  ],
  'SF-READY-RIG-INSPECTION': ['Breathing air equipment inspection / IS THERE BREATHING AIR EQUIPMENT ON THIS RIG'],
};

const form = (code: ReadyFormCode) => READY_FORMS.find((one) => one.code === code)!;
const fields = ({ sections }: ReadyForm) => sections.flatMap((section) => section.fields);
const plain = (label: string) => label.replace(/^\d+\.\s*/, '').replace(/\s+/g, ' ').trim();
/** The paper prints "PICTURE #1", "PICTURE #2" where one question takes that many: "PICTURES". */
const printedAs = ({ label, validation }: ReadyForm['sections'][number]['fields'][number]) =>
  Array.from({ length: validation?.maxPhotos ?? 1 }, (_, at) => (validation?.maxPhotos ? `${plain(label).replace(/^(PICTURE|PHOTO)S/, '$1')} #${at + 1}` : plain(label)));
/** "Section / QUESTION" of all that is asked, each line's question once; words to read are not questions. */
const askedOn = (one: ReadyForm) => [...new Set(one.sections.flatMap(({ title, fields: list }) => list.filter(({ type }) => type !== 'STATIC_TEXT').flatMap((field) => printedAs(field).map((label) => `${title} / ${label}`))))];
const leftOutOf = (one: ReadyForm) => one.leftOut.flatMap(([section, questions]) => questions.map((question) => `${section} / ${question}`));
/** An invented answer to a question. */
const answer = ({ type, options, label }: MobileField): unknown =>
  type === 'TIME' ? '07:00'
  : type === 'NUMBER' ? 20
  : type === 'DATE' ? '2026-01-31'
  : type === 'GPS' ? { lat: 31.5, lng: -101.5 }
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
    expect(sent.map(({ key, type, label, required, options, validation, visibleWhen }) => ({ key, type, label, required, options, validation, visibleWhen }))).toEqual(
      fields(one).map(({ id, type, label, required, options, validation, visibleWhen }) => ({ key: id, type, label, required: Boolean(required), options: options ?? [], validation: validation ?? {}, visibleWhen: visibleWhen ?? null })),
    );
    expect(new Set(sent.map((field) => field.key)).size).toBe(sent.length);
    expect(new Set(sections.map((section) => section.key)).size).toBe(sections.length);
    for (const { key, type } of sent) {
      expect(key).toMatch(/^[a-z0-9_]+$/);
      expect(MOBILE_FIELD_TYPES).toContain(type);
    }
    expect(phoneProblems(one.sections)).toEqual([]);
  });

  it('never requires a picture, or a line after the first', () => {
    const required = fields(one).filter((field) => field.required);
    expect([...required, ...fields(one).filter((field) => field.validation?.requiredInLine)].filter((field) => field.type === 'PHOTO')).toEqual([]);
    expect(required.filter((field) => /__(?!1__)\d+__/.test(field.id))).toEqual([]);
  });

  it('has a name, one line on what it is for, and nothing the app makes by itself', () => {
    expect(one.about.length).toBeLessThan(120);
    const never = [...HEADER[1], 'COMPANY NAME', 'CUSTOMER', 'WORK NUMBER', 'WORK ORDER NUMBER', 'COORDINATES'];
    expect(askedOn(one).filter((question) => never.includes(question.split(' / ').slice(1).join(' / ')))).toEqual([]);
    expect(one.leftOut.every(([, , why]) => why.length > 10)).toBe(true);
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
});

describe.each(READY_FORMS.filter((one) => one.approved).map((one) => [one.title, one] as const))('the approved paper of %s', (_title, one) => {
  it('is asked question by question, in its sections and order, or it says why not', () => {
    const printed = [HEADER, ...PAPERS[one.code]!].flatMap(([section, questions]) => questions.map((question) => `${section} / ${spelled(question)}`));
    const leftOut = leftOutOf(one);
    const extra = NOT_PRINTED[one.code] ?? [];
    const ours = (question: string) => extra.includes(question) || extra.includes(question.split(' / ')[0]);
    const asked = askedOn(one);
    expect(asked.filter((question) => !ours(question))).toEqual(printed.filter((question) => !leftOut.includes(question)));
    // Nothing is said to be left out that is asked, or that neither the paper nor the client's form ever had.
    const layout = one.layout ? LAYOUTS[one.layout].sections.flatMap(({ title, questions }) => questions.map(({ label }) => `${title} / ${plain(spelled(label))}`)) : [];
    expect(leftOut.filter((question) => asked.includes(question) || ![...printed, ...layout].includes(question))).toEqual([]);
    expect(extra.filter((question) => !asked.some((other) => other === question || other.startsWith(`${question} / `)))).toEqual([]);
  });
});

describe.each(READY_FORMS.filter((one) => one.layout).map((one) => [one.title, one] as const))("the client's filed forms like %s", (_title, one) => {
  it('asked nothing that is not asked now, or it says why not', () => {
    const layout = LAYOUTS[one.layout!].sections;
    const asked = askedOn(one);
    const questions = layout.flatMap(({ title, questions: list }) => list.map(({ label }) => `${title} / ${plain(spelled(label))}`));
    expect(questions.filter((question) => !asked.includes(question) && !leftOutOf(one).includes(question))).toEqual([]);
    // No question of our own.
    expect(asked.filter((question) => !questions.includes(question)).map((question) => question.split(': ')[0])).toEqual(
      one.code === 'SF-READY-PTW' ? ['Job details / PERMIT TYPE', 'Job details / PERMIT TYPE', 'Job details / PERMIT TYPE'] : [],
    );
    // The approved forms have the order of their paper.
    if (!one.approved) expect(one.sections.map((section) => section.title)).toEqual(layout.map((section) => section.title).filter((title) => one.sections.some((section) => section.title === title)));
  });
});

describe('the kind of a form made from a template', () => {
  it('is kept in its code, for every copy and edition, whatever it is called', () => {
    for (const { code, edition } of READY_FORMS) {
      const made = readyFormCode(code, edition);
      expect(readyTemplateOf(made)).toEqual({ template: code, edition });
      expect(readyFormKind(made)).toEqual(readyFormKind(code));
      // appPermits, the forms list and the job page look for these words in the code; an admin may change the title.
      expect(/JSA|PTW/.test(made)).toBe(['JSA', 'PERMIT'].includes(readyFormKind(made).kind!));
    }
    expect(readyFormKind('SF-READY-JSA-V2-MK3F9A1C')).toEqual({ kind: 'JSA' });
    expect(readyFormKind('SF-READY-PTW-HOT-WORK-V1-MK3F9A1C')).toEqual({ kind: 'PERMIT', permitType: 'HOT_WORK_PERMIT' });
  });
  it('of the five a data step added long ago is edition 1, and any other form has none', () => {
    expect(readyTemplateOf('SF-READY-JSA')).toEqual({ template: 'SF-READY-JSA', edition: 1 });
    expect([form('SF-READY-JSA').edition, form('SF-READY-PTW').edition, form('SF-READY-PTW-HOT-WORK').edition]).toEqual([2, 2, 1]);
    for (const code of ['SF-HOT-WORK-CHECK', 'SF-READY-OTHER', 'SF-READY-JSA-COPY', 'SF-HANDOFF-JSA']) expect([readyTemplateOf(code), readyFormKind(code)]).toEqual([null, {}]);
  });
});

describe("the phone app's own versions of the papers (scripts/field-forms.cjs)", () => {
  const { FIELD_FORMS } = jest.requireActual<{ FIELD_FORMS: Array<{ code: string }> }>('../../scripts/field-forms.cjs');
  it('are of the kind of the template for the same paper; a purchase order is of none', () => {
    expect(Object.fromEntries(FIELD_FORMS.map(({ code }) => [code, readyTemplateOf(code)?.template ?? null]))).toEqual({
      'SF-FIELD-CUSTOMER-EQUIPMENT': 'SF-READY-CUSTOMER-OWNED', 'SF-FIELD-NOISE': 'SF-READY-NOISE', 'SF-FIELD-RENTAL-EQUIPMENT': 'SF-READY-RENTAL',
      'SF-FIELD-MONITOR-INSPECTION': 'SF-READY-CALIBRATION', 'SF-FIELD-VENDOR-PO': null, 'SF-FIELD-GAS-SAMPLING': 'SF-READY-AIR-QUALITY', 'SF-FIELD-BBS-STOP-CARD': 'SF-READY-BBS',
      'SF-FIELD-FIRE-EXTINGUISHER': 'SF-READY-EXTINGUISHER', 'SF-FIELD-INCIDENT': 'SF-READY-INCIDENT', 'SF-FIELD-AXIS-RIG': 'SF-READY-RIG-INSPECTION',
    });
    expect([readyFormKind('SF-FIELD-NOISE'), readyFormKind('SF-FIELD-VENDOR-PO')]).toEqual([READY_KINDS['SF-READY-NOISE'].meta, {}]);
    // Another version, not an older one.
    expect(readyTemplateOf('SF-FIELD-NOISE')).toEqual({ template: 'SF-READY-NOISE', differs: expect.any(String) as string });
  });
});

describe('a line that was started', () => {
  const missing = (code: ReadyFormCode, set: Record<string, unknown>) => {
    const { definition, values } = filled(form(code), set);
    return Object.keys(validateValues(definition, values, { draft: false })).sort();
  };
  it('needs what the paper asks on every line', () => {
    expect(missing('SF-READY-NOISE', { reading__3__place: 'QA PUMP' })).toEqual(['reading__3__hearing_protection', 'reading__3__reading']);
    expect(missing('SF-READY-JSA', { crew__2__name: 'Pat Example' })).toEqual(['crew__2__company_position', 'crew__2__signature', 'crew__2__time']);
  });
  it('is not needed on a rig without monitors, and there the serial number can be missing', () => {
    expect(missing('SF-READY-RIG-INSPECTION', { breathing_air: 'NO' })).toEqual([]);
    expect(missing('SF-READY-RIG-INSPECTION', { breathing_air: 'NO', monitor__1__brand: 'QA' })).toEqual(['monitor__1__result']);
  });
  it('asks no more than before on the three permits that are on live', () => {
    expect(missing('SF-READY-PTW-HOT-WORK', { crew__2__name: 'Pat Example' })).toEqual([]);
  });
});

describe('questions that depend on another answer', () => {
  it('are not in the way while they are not asked, though they are required', () => {
    const incident = form('SF-READY-INCIDENT');
    const hidden = (set: Record<string, unknown>, leave: string[]) => {
      const { definition, values } = filled(incident, set);
      for (const key of leave) delete values[key];
      return Object.keys(validateValues(definition, values, { draft: false }));
    };
    expect(hidden({ emergency_services: 'NO' }, ['ambulance'])).toEqual([]);
    expect(hidden({ emergency_services: 'YES' }, ['ambulance'])).toEqual(['ambulance']);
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
    const { sections } = form('SF-READY-INCIDENT');
    const without = sections.map((section) => ({ ...section, fields: section.fields.filter((field) => field.id !== 'emergency_services') }));
    expect(neverAsked(without)).toMatch(/IF YES, WAS AN AMBULANCE DISPATCHED.*not on the form any more/);
    const renamed = sections.map((section) => ({ ...section, fields: section.fields.map((field) => (field.id === 'emergency_services' ? { ...field, options: ['SI', 'NO'] } : field)) }));
    expect(neverAsked(renamed)).toMatch(/not one of its choices any more/);
    expect(neverAsked(sections)).toBeNull();
  });
});

describe('what stops a form from being published', () => {
  const said = (definition: unknown) => phoneProblems(definition).map(({ message }) => message).join('\n');
  const section = (...list: object[]) => [{ id: 's', title: 'S', fields: list }];
  it('is said in words', () => {
    expect(said([])).toMatch(/no questions/);
    expect(said([{ id: 's', title: '', fields: [] }])).toBe('This form has no questions yet. Add at least one.\nSection 1 has no name.');
    expect(said(section())).toMatch(/no questions/);
    expect(said(section({ id: 'a', type: 'TEXT', label: 'A' }, { id: 'a', type: 'TEXT', label: 'B' }))).toMatch(/"B" shares its id/);
    expect(said(section({ id: 'a', type: 'SIGN_HERE', label: 'A' }))).toMatch(/does not know/);
    expect(said(section({ id: 'a', type: 'DROPDOWN', label: 'A' }))).toBe('"A" is a list without choices.');
    expect(phoneProblems({ sections: section({ id: 'a', type: 'BOOLEAN', label: 'A' }) })).toEqual([]);
    const after = (type: string, equals: unknown, more: object = {}) => said(section({ id: 'a', type, label: 'A', ...more }, { id: 'b', type: 'TEXT', label: 'B', visibleWhen: { field: 'a', equals } }));
    expect(after('CHECKBOX', true)).toBe('');
    expect(after('CHECKBOX', 'YES')).toMatch(/tick box/);
    expect(after('MULTIPLE_CHOICES', 'X', { options: ['X', 'Y'] })).toMatch(/more than one choice/);
    expect(after('STATIC_TEXT', 'X')).toMatch(/takes no answer/);
    expect(said([{ title: 3, fields: [null, { label: 4, options: 'x', type: 'DROPDOWN' }] }, { fields: 'x' }])).toMatch(/Question 1 in section 1 has no text/);
  });
  it('is a picture, link, calculation or repeated answer that was never set up', () => {
    const one = (type: string, value?: unknown) => phoneProblems(section({ id: 'a', type, label: 'A', value }));
    for (const type of ['STATIC_IMAGE', 'LINK', 'MIRROR', 'CALCULATOR']) expect([type, one(type), one(type, 'https://example.com/a.png')]).toEqual([type, [expect.objectContaining({ sectionKey: 's', fieldKey: 'a' })], []]);
    expect(one('LINK', 'javascript:alert(1)')).toHaveLength(1);
    expect(one('STATIC_TEXT')).toEqual([]);
  });
  it('is said once for the lines of a group, which are changed together', () => {
    const lines = (of: object) => section(...[1, 2, 3].map((n) => ({ id: `crew__${n}__duty`, type: 'SINGLE_CHOICE', label: `${n}. Duty`, ...of })));
    expect(phoneProblems(lines({}))).toEqual([{ message: '"1. Duty" is a list without choices.', sectionKey: 's', fieldKey: 'crew__1__duty' }]);
    expect(askedCount([...lines({}), ...section({ id: 'a', type: 'STATIC_TEXT', label: 'Read' }, { id: 'b', label: 'B' })])).toBe(2);
  });
  it('is said all at once, each with the section and the question it is about', () => {
    expect(phoneProblems([{ id: 's', title: ' ', fields: [{ id: 'a', type: 'SIGN_HERE', label: 'A' }, { id: 'b', type: 'DROPDOWN', label: ' ', options: [' '] }] }])).toEqual([
      { message: 'Section 1 has no name.', sectionKey: 's' },
      { message: '"A" is of a type the phone app does not know (SIGN_HERE).', sectionKey: 's', fieldKey: 'a' },
      { message: 'Question 2 in section 1 has no text.', sectionKey: 's', fieldKey: 'b' },
      { message: 'Question 2 in section 1 is a list without choices.', sectionKey: 's', fieldKey: 'b' },
    ]);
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

  it('shows where the job stands on each life-saving rule, without the statements to read', () => {
    const { definition, values } = filled(form('SF-READY-JSA'), { rule_hot_work: 'NOT APPLICABLE' });
    const { sections } = appFormBody(definition, values, null);
    const rules = sections.find((section) => section.title === 'Life-saving rule steps')!;
    expect(rules.items).toHaveLength(13);
    expect(rules.items.map(({ question, text }) => [question, text])).toContainEqual(['HOT WORK', 'NOT APPLICABLE']);
    expect(JSON.stringify(sections)).not.toMatch(/OBTAIN AUTHORIZATION|STOP WORK/);
    // On the phone they stand before the question they belong to.
    const [words, state] = definition.sections.find((section) => section.key === 'life_saving_rules')!.fields;
    expect([words.type, words.displayOnly, words.label.split('\n')]).toEqual(['STATIC_TEXT', true, expect.arrayContaining(['CONFINED SPACE ENTRY', '1. I CONFIRM ENERGY SOURCES ARE ISOLATED'])]);
    expect([state.label, state.options]).toEqual(['CONFINED SPACE ENTRY', ['COMPLETE', 'NOT APPLICABLE']]);
  });

  it('names a monitor of a rig that did not pass', () => {
    const { definition, values } = filled(form('SF-READY-RIG-INSPECTION'), { breathing_air: 'NO', monitor__1__brand: 'QA', monitor__1__result: 'PASS', monitor__2__brand: 'QA', monitor__2__result: 'REPAIR' }, (field) => field.required && !field.visibleWhen);
    expect(formProblems(appFormBody(definition, values, null).sections).filter((problem) => problem.kind === 'ITEM')).toHaveLength(1);
  });

  it('leaves questions of any other form as they were', () => {
    const definition = normalizeDefinition([{ id: 'a', title: 'A', fields: [{ id: 'note_1', type: 'TEXT', label: '1. NOTE' }, { id: 'more', type: 'TEXT', label: 'MORE' }] }]);
    expect(appFormBody(definition, { note_1: 'QA' }, null).sections).toEqual([{ title: 'A', items: [{ question: '1. NOTE', kind: 'text', text: 'QA', photos: [] }], blank: ['MORE'], notHeld: [] }]);
  });
});
