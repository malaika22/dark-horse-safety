import { MOBILE_FIELD_TYPES, normalizeDefinition, validateValues, type MobileDefinition, type MobileField } from '../mobile/mobile-form-schema';
import { formDescription } from '../mobile/form-descriptions';
import { notPublishable } from '../safety/forms/form-publishing';
import { formProblems, gasLimit } from './form-checks';
import { sectionStates } from './form-review';
import { appFormBody } from './form-view';
import { isSorted } from './safety-questions';

type Field = { id: string; type: string; label: string; required?: boolean; options?: string[]; validation?: object };
type FieldForm = { code: string; title: string; sections: Array<{ id: string; title: string; fields: Field[] }> };
const { FIELD_FORMS } = jest.requireActual<{ FIELD_FORMS: FieldForm[] }>('../../scripts/field-forms.cjs');

const PICTURE = 'https://files.example.com/x.png';
const plain = (label: string) => label.replace(/^\d+\.\s*/, '');
const all = (definition: MobileDefinition) => definition.sections.flatMap((section) => section.fields);
const answer = ({ type, options, label }: MobileField): unknown =>
  type === 'TIME' ? '07:00'
  : type === 'DATE' ? '2026-12-30'
  : type === 'NUMBER' ? 2
  : type === 'GPS' ? { lat: 31.5, lng: -101.5 }
  : type === 'MULTIPLE_CHOICES' ? [options[0]]
  : options.length ? options[0]
  : type === 'PHOTO' || type === 'SIGNATURE' ? PICTURE
  : gasLimit(plain(label)) ? (label.includes('O2') ? '20.9' : '0')
  : 'QA';
const form = (code: string) => normalizeDefinition(FIELD_FORMS.find((one) => one.code === `SF-FIELD-${code}`)!.sections);
const filled = (definition: MobileDefinition, set: Record<string, unknown> = {}) => ({
  ...Object.fromEntries(all(definition).filter((field) => field.required).map((field) => [field.key, answer(field)])),
  ...set,
});
const errors = (definition: MobileDefinition, values: Record<string, unknown>, draft = false) => Object.keys(validateValues(definition, values, { draft }) ?? {});
const problems = (definition: MobileDefinition, values: Record<string, unknown>) => formProblems(appFormBody(definition, values, null).sections).map((problem) => problem.text);

describe.each(FIELD_FORMS.map((one) => [one.title, one] as const))('the form %s', (title, one) => {
  const definition = normalizeDefinition(one.sections);

  it('can be published, and reaches the phone whole', () => {
    expect(notPublishable(one.sections)).toBeNull();
    const fields = all(definition);
    expect(new Set(fields.map((field) => field.key)).size).toBe(fields.length);
    for (const field of fields) {
      expect(field.key).toMatch(/^[a-z0-9_]+$/);
      expect(MOBILE_FIELD_TYPES).toContain(field.type);
      expect(field.label.trim()).not.toBe('');
      if (/CHOICE|DROPDOWN/.test(field.type)) expect(field.options.length).toBeGreaterThan(1);
      // A person decided what No means.
      if (field.label.includes('?')) expect([field.label, isSorted(plain(field.label))]).toEqual([field.label, true]);
    }
    expect(formDescription(title)).toBeTruthy();
  });

  it('is accepted with the required answers only, refused without them, and has no problem to look at', () => {
    const values = filled(definition);
    expect(errors(definition, values)).toEqual([]);
    expect(errors(definition, {}).sort()).toEqual(all(definition).filter((field) => field.required).map((field) => field.key).sort());
    expect(errors(definition, {}, true)).toEqual([]);
    expect(problems(definition, values)).toEqual([]);
    expect(sectionStates(definition, values, []).filter((section) => section.state !== 'COMPLETE')).toEqual([]);
  });
});

describe('lines', () => {
  const noise = form('NOISE');

  it('that were started need the rest of their answers; the others do not', () => {
    const values = filled(noise, { reading__3__place: 'QA PUMP' });
    expect(errors(noise, values).sort()).toEqual(['reading__3__dba', 'reading__3__hearing_protection']);
    expect(errors(noise, values, true)).toEqual([]);
    expect(errors(noise, { ...values, reading__3__dba: 91.5, reading__3__hearing_protection: 'YES' })).toEqual([]);
    expect(sectionStates(noise, values, []).find((section) => section.key === 'readings')!.state).toBe('INCOMPLETE');
  });

  it('of a rig without breathing air stay empty, and need their pictures once started', () => {
    const rig = form('AXIS-RIG');
    expect(errors(rig, filled(rig))).toEqual([]);
    expect(errors(rig, filled(rig, { breathing__1__description: 'QA CASCADE' })).sort()).toEqual(['breathing__1__condition', 'breathing__1__picture_1', 'breathing__1__picture_2']);
  });

  it('are one table for the office, without the empty ones', () => {
    const section = appFormBody(noise, filled(noise, { reading__2__place: 'QA PUMP', reading__2__dba: 91.5, reading__2__hearing_protection: 'NO' }), null).sections.find((one) => one.table)!;
    expect(section.table!.columns.map((column) => column.question)).toEqual(['LOCATION / EQUIPMENT TYPE', 'READING (DBA)', 'HEARING PROTECTION REQUIRED?']);
    expect(section.table!.rows).toHaveLength(2);
  });
});

describe('pictures', () => {
  it('are as many as the design has room for', () => {
    const rental = form('RENTAL-EQUIPMENT');
    expect(errors(rental, filled(rental, { pictures: Array(4).fill(PICTURE) }))).toEqual([]);
    expect(errors(rental, filled(rental, { pictures: Array(5).fill(PICTURE) }))).toEqual(['pictures']);
  });
});

describe('the office is told', () => {
  it('what was marked At risk', () => {
    const card = form('BBS-STOP-CARD');
    expect(problems(card, filled(card, { housekeeping: 'AT RISK', chemicals: 'AT RISK' }))).toEqual(['2 points marked At risk']);
  });
  it('what did not pass', () => {
    const rig = form('AXIS-RIG');
    expect(problems(rig, filled(rig, { monitor__1__result: 'FAIL' }))).toEqual(['1 item did not pass the inspection']);
    const equipment = form('CUSTOMER-EQUIPMENT');
    expect(problems(equipment, filled(equipment, { overall_condition: 'OUT OF SERVICE' }))).toEqual(['1 item did not pass the inspection']);
  });
  it('gas outside the limits, and equipment out of calibration', () => {
    const gas = form('GAS-SAMPLING');
    expect(problems(gas, filled(gas, { gas__1__o2: '18', equipment_calibrated: 'NO' })).sort()).toEqual(['1 gas reading outside the limits printed on the form', 'Detection equipment not inspected or out of calibration: answered No']);
  });
  it('that a supervisor was not informed, but not that nobody needed a hospital', () => {
    const incident = form('INCIDENT');
    expect(problems(incident, filled(incident, { supervisor_informed: 'NO', emergency_services: 'NO', hospital: 'NO' }))).toEqual(['Supervisor not informed immediately: answered No']);
  });
});

it('says who signed only for the technician\'s own signature', () => {
  const monitor = form('MONITOR-INSPECTION');
  const signed = appFormBody(monitor, filled(monitor), 'Pat Example').sections.flatMap((section) => section.items).filter((item) => item.kind === 'signature');
  expect(signed.map((item) => [item.question, item.signer])).toEqual([['CUSTOMER SIGNATURE', null], ['TECHNICIAN SIGNATURE', 'Pat Example']]);
});
