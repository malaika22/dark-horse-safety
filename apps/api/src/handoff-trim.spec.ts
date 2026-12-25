// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DROP_DATASETS, trimPayload } = require('../scripts/handoff-trim.cjs');

describe('handoff-trim (what HandoffRecord keeps)', () => {
  it('keeps only the read fields, plus the row source', () => {
    const row = { source_file: 'f', source_row: 3, submission_number: 'S1', asset_number: 'A', h2s: 10, access_tier: 'x', fields: { BRAND: 'B', 'PICTURE 1': 'https://x' } };
    expect(trimPayload('supp_calibration_gas_readings', row)).toEqual({
      source_file: 'f', source_row: 3, submission_number: 'S1', asset_number: 'A', h2s: 10, fields: { BRAND: 'B' },
    });
  });

  it('drops only what the inspection answers leave out', () => {
    const row = { submission_number: 'S1', person_key: 'p', fields: { 'TIRES OK?': 'YES', SIGNATURE: 'https://s', NOTE: 'https://x', BLANK: ' ', 'Photo 2': 'a.jpg' } };
    expect(trimPayload('supp_fleet_inspection_details', row)).toEqual({ submission_number: 'S1', fields: { 'TIRES OK?': 'YES' } });
  });

  it('drops the payroll warning and leaves other datasets as they are', () => {
    const order = { wo_number: 'W', payroll_summary: { matched: true, gross_pay: 5, warning: 'w' } };
    expect(trimPayload('work_order', order)).toEqual({ wo_number: 'W', payroll_summary: { matched: true, gross_pay: 5 } });
    const incident = { incident_id: 1, anything: 'kept' };
    expect(trimPayload('incident', incident)).toBe(incident);
    expect(DROP_DATASETS.has('supp_work_order_extras')).toBe(true);
    expect(DROP_DATASETS.has('work_order')).toBe(false);
  });
});
