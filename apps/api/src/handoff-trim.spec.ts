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
    const pic = 'https://www.gocanvas.com/values/26316214589';
    const row = { submission_number: 'S1', person_key: 'p', fields: { 'TIRES OK?': 'YES', SIGNATURE: pic, NOTE: 'https://x', BLANK: ' ', 'Photo 2': 'a.jpg', 'PICTURE OF EQUIPMENT': pic, 'CYLINDER #1 PSI': pic } };
    expect(trimPayload('supp_fleet_inspection_details', row)).toEqual({
      submission_number: 'S1', fields: { 'TIRES OK?': 'YES', 'PICTURE OF EQUIPMENT': pic, 'CYLINDER #1 PSI': pic },
    });
  });

  it('drops the payroll warning and the pay amounts of a work order, and leaves other datasets as they are', () => {
    const summary = { matched: true, checks_matched: 1, regular_hours: 8, matched_via_alias: false };
    const pay = { gross_pay: 5, regular_pay: 5, overtime_pay: 0, pto_pay: 0, unclassified_pay: 0, other_pay: 0 };
    const order = { wo_number: 'W', payroll_summary: { ...summary, ...pay, warning: 'w' } };
    expect(trimPayload('work_order', order)).toEqual({ wo_number: 'W', payroll_summary: summary });
    const incident = { incident_id: 1, anything: 'kept' };
    expect(trimPayload('incident', incident)).toBe(incident);
    expect(DROP_DATASETS.has('supp_extra_forms')).toBe(true);
    expect(DROP_DATASETS.has('work_order')).toBe(false);
  });

  it('never keeps pay amounts in plain rows', () => {
    const check = { employee_name: 'A, B', check_date: '2026-10-09', regular_hours: 80, gross_pay: 1, regular_pay: 1, overtime_pay: 0, pto_pay: 0, unclassified_pay: 0, other_pay: 0 };
    expect(trimPayload('payroll_check', check)).toEqual({ employee_name: 'A, B', check_date: '2026-10-09', regular_hours: 80 });
    expect(trimPayload('supp_pay_cycles', { code: '2026-20', totalHours: 5, totalAmount: 9 })).toEqual({ code: '2026-20', totalHours: 5 });
    expect(trimPayload('supp_off_cycle_runs', { code: 'X', hours: 1, amount: 9 })).toEqual({ code: 'X', hours: 1 });
  });

  it('keeps the datasets and fields the screens read again', () => {
    for (const dataset of ['time_correction', 'supp_work_order_extras', 'supp_extra_forms_v8', 'supp_employee_pto_by_type',
      'supp_login_users', 'supp_off_cycle_runs', 'supp_expenses']) expect(DROP_DATASETS.has(dataset)).toBe(false);
    const ticket = { submission_number: '2023 1-ST', person_key: 'P', email: 'x', fields: { 'PURCHASE ORDER (IF APPLICABLE)': 'PO1', COMMENTS: 'c' } };
    expect(trimPayload('supp_sales_ticket_extras', ticket)).toEqual({
      submission_number: '2023 1-ST', person_key: 'P', fields: { 'PURCHASE ORDER (IF APPLICABLE)': 'PO1' },
    });
    const order = { submission_number: '2023 1-WOR', employee_name: 'E', fields: { 'BE ON LOCATION BY': '08:00 AM', 'EQUIPMENT NEEDED': 'x' } };
    expect(trimPayload('supp_work_order_extras', order)).toEqual({ submission_number: '2023 1-WOR', fields: { 'BE ON LOCATION BY': '08:00 AM' } });
    const expense = { code: 'E1', receipt_storage_keys: ['media-restricted/1.jpg'] };
    expect(trimPayload('supp_expenses', expense)).toBe(expense);
  });
});
