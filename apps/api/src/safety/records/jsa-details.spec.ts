import { formMediaIds, jsaDetail, merge } from './jsa-details';
import type { PermitRecord } from './permits.data';

// Packed like pack-supplement.cjs: the header on the first row only, then one row per sign-off / job step.
const rows = [
  {
    source_row: 3,
    fields: { 'Section Name': 'JOB STEP', 'JOB STEP': 'Driving', HAZARD: 'Traffic', MITIGATION: '' },
  },
  {
    source_row: 1,
    fields: {
      'Section Name': 'NAME', NAME: 'Test Person', SIGNATURE: 'https://www.gocanvas.com/values/111', 'TIME STAMP': '07:05 AM',
      'COMPANY & POSITION': 'DHS tech', 'IS TRAINING VALID?': 'YES',
      'JOB DESCRIPTION': 'Air monitoring', 'JOB START TIME': '07:00 AM', 'JOB END TIME': '05:00 PM', 'COMPANY HSE REP': 'Rep One',
      EMS: '', 'NEAREST HOSPITAL & PHONE NUMBER': 'General 555-0100', 'HAVE YOU WALKED YOUR WORK AREA?': 'YES',
      'WHAT IS THE DOCUMENTATION ID NUMBER OF THE SUBMITTED REPORT?': "'-",
      'MUSTER POINT (TAKE SCREENSHOT OF LOCATION FROM MAPS & MARK)': 'http://www.gocanvas.com/values/222',
      'SELECT THE REQUIRED PPE': 'GLOVES\r\nFR CLOTHING',
    },
  },
  { source_row: 2, fields: { 'Section Name': 'JOB STEP', 'JOB STEP': 'Rig up', HAZARD: 'Pinch points', MITIGATION: 'Gloves' } },
];
const site = {
  emsEmergency: '555-0199', fireEmergency: null, policeEmergency: null, nearestHospital: null, hospitalPhone: null,
  musterPoint: null, emergencySource: { ems: { value: '555-0199', label: 'verify' } },
};

describe('jsaDetail', () => {
  const detail = jsaDetail(rows, site);
  const field = (label: string) => detail.fields.find((item) => item.label === label)?.value;

  it('reads the header once and falls back to the site record for blank emergency numbers', () => {
    expect(field('JOB START / END')).toBe('07:00 AM – 05:00 PM');
    expect(field('COMPANY HSE REP')).toBe('Rep One');
    expect(field('EMS')).toBe('555-0199 · SITE RECORD · VERIFY');
    expect(field('NEAREST HOSPITAL')).toBe('General 555-0100');
    expect(field('MUSTER POINT')).toBe('SCREENSHOT ON THE FORM');
    expect(field('REQUIRED PPE')).toBe('GLOVES · FR CLOTHING');
    expect(field('EQUIPMENT INSPECTION DOC #')).toBeUndefined();
  });

  it('lists checks, job steps in form order with controls, sign-offs and the form media ids', () => {
    expect(detail.sections[0]).toEqual({ title: 'PRE-JOB CHECKS', items: [{ title: 'HAVE YOU WALKED YOUR WORK AREA?', note: '', status: 'YES' }] });
    expect(detail.sections[1].items).toEqual([
      { title: 'Rig up', note: 'HAZARD: Pinch points · CONTROL: Gloves', status: 'CONTROLLED' },
      { title: 'Driving', note: 'HAZARD: Traffic · NO CONTROL LISTED', status: 'MISSING CONTROL' },
    ]);
    expect(detail.hazards).toBe(2);
    expect(detail.signoffs).toEqual([{ name: 'T. PERSON', role: 'DHS TECH', meta: '07:05 AM · TRAINING VALID: YES', status: 'SIGNED' }]);
    expect([...detail.mediaIds].sort()).toEqual(['111', '222']);
  });

  it('adds the ticked "other hazards" to the count, but not NONE', () => {
    const ticked = (value: string) => jsaDetail([...rows, { source_row: 0, fields: { 'CHECK ALL THAT APPLY:': value } }], null).hazards;
    expect(ticked('MOVING OBJECTS\r\nSIMOPS')).toBe(4);
    expect(ticked('NONE')).toBe(2);
  });

  it('merges into a copy and keeps the record’s own location and the technician once', () => {
    const record = {
      id: 'X-JSA', type: 'JSA', wo: '1', hazards: 0, photos: [],
      fields: [{ label: 'JOB DESCRIPTION', value: 'AIR' }, { label: 'LOCATION / WELL', value: 'WELL 1' }],
      sections: [], signoffs: [{ name: 'T. PERSON', role: 'TECHNICIAN', meta: '', status: 'SIGNED' }],
    } as unknown as PermitRecord;
    const merged = merge(record, jsaDetail([...rows, { source_row: 9, fields: { 'LOCATION NAME / WELL NUMBER / RIG #': 'TYPED' } }], null), [
      { url: 'https://r2/media/222.jpg', kind: 'photo', columnName: 'muster point' },
    ]);
    expect(merged.fields.slice(0, 2)).toEqual([{ label: 'JOB DESCRIPTION', value: 'Air monitoring' }, { label: 'LOCATION / WELL', value: 'WELL 1' }]);
    expect(merged.signoffs.map((person) => person.role)).toEqual(['DHS TECH']);
    expect(merged.photos).toEqual([{ url: 'https://r2/media/222.jpg', kind: 'photo', columnName: 'MUSTER POINT' }]);
    expect(record.fields).toHaveLength(2);
  });
});

describe('formMediaIds', () => {
  it('finds the GoCanvas value ids anywhere in a permit, crew and sheet rows included', () => {
    const ids = formMediaIds([
      [{ form: { technician_signature: 'https://www.gocanvas.com/values/10', personnel: [{ signature: 'http://www.gocanvas.com/values/11' }], date: '2026-01-09' } }],
      [{ payload: { fields: { 'DARK HORSE SAFETY TECHNICIAN #1': 'https://www.gocanvas.com/values/12', NAME: 'x' } } }],
    ]);
    expect([...ids].sort()).toEqual(['10', '11', '12']);
  });
});
