/**
 * What HandoffRecord keeps of the client's raw rows. The database is 1 GB, so datasets and fields no code reads
 * are left out when the loaders write them (load-handoff.cjs, load-supplement.cjs, compact-handoff-records.cjs).
 * The repo files stay as sent: build-reports-handoff.cjs reads some of these fields from data/supplement directly.
 *
 * To read a left-out field later: remove it here and bump VERSION in load-supplement.cjs; the loader rewrites only
 * the rows that change. For a seed dataset add it to RESTORED in load-handoff.cjs (its full load is not re-run).
 */

// No code reads these datasets from the database (checked with grep over src/ and scripts/).
const DROP_DATASETS = new Set([
  // seed files: training certificates, time off and time entries are loaded into their own tables from the files
  'training_person', 'time_off', 'timesheet',
  // supplement tables
  'supp_extra_forms', 'supp_unlinked_safety_forms',
  'supp_unmatched_asset_inspections', 'supp_calibration_due', 'supp_department_by_check', 'supp_other_revenue_details',
  // supp_document_submittals is read: safety-live.sync.ts shows them as compliance documents
  'supp_internal_requests', 'supp_safety_form_details',
  'supp_observed_cadence', 'supp_purchase_orders', 'supp_sales_rep_review',
  'supp_ref_customers_rd', 'supp_ref_asset_ids_2024_07_16', 'supp_ref_items_rd', 'supp_ref_jsa_steps_list',
  'supp_ref_non_emergency_phone_numbers', 'supp_ref_register_description_key', 'supp_ref_register_lines_missing_asset',
  'supp_ref_timesheet_sheet1', 'supp_ref_timesheet_sheet2', 'supp_ref_timesheet_sheet3', 'supp_ref_vehicles',
  // build-reports-handoff.cjs reads these from the packed files, not the database
  'supp_credit_card_expenses', 'supp_reimbursement_requests', 'supp_register_needs_review',
]);

// The only top-level fields read (plus the row's source and submission). `fields` keeps only the listed keys.
const SOURCE = ['source_file', 'source_row', 'submission_number'];
const KEEP = {
  // calibration.service.ts clientGasRecord, customer-owned.service.ts (fields.BRAND)
  supp_calibration_gas_readings: {
    top: ['asset_number', 'device_serial', 'submission_date', 'pass_fail', 'h2s', 'carbon_monoxide', 'lel_methane', 'oxygen',
      'cal_gas_lot_number', 'cal_gas_expiry_date', 'wo_number', 'fields'],
    fields: ['BRAND'],
  },
  // work-orders.service.ts and safety-live.sync.ts (form GPS)
  supp_form_gps: { top: ['form_name', 'parsed', 'latitude', 'longitude', 'submission_date', 'submission_time'] },
  // assets.service.ts reportedHydro
  supp_asset_hydro_6yr_dates: { top: ['asset_number', 'date_parsed', 'submission_date'] },
  // load-handoff-v8.cjs linkTicketEmployees / loadInvoicedTotals; the PO on the ST and billing detail
  supp_sales_ticket_extras: {
    top: ['person_key', 'person_match', 'fields'],
    fields: ['PURCHASE ORDER (IF APPLICABLE)', 'IS THERE A PO, AFE OR COST CODE?'],
  },
  // work-orders.service.ts WO detail: schedule, PO / AFE and subcategory from the client's work order form
  supp_work_order_extras: {
    top: ['fields'],
    fields: ['BE ON LOCATION BY', 'ESTIMATED END DATE', 'ESTIMATED END TIME', 'IS THERE A PO, AFE OR COST CODE REQUIRED?',
      'PO / AFE / COST CODE', 'FIELD SERVICE SUBCATEGORY'],
  },
  // loadInvoicedTotals (R15) and v8-steps/ops-billing.cjs: R3 worked / R4 delta hours on the ticket
  supp_sales_ticket_derived: { top: ['sales_ticket', 'invoiced_total_derived', 'worked_hours_derived', 'worked_hours_basis', 'delta_hours_derived'] },
  // safety-live.sync.ts
  supp_jsa_calibration_due_dates: { top: ['calibration_due_date', 'calibration_due_raw'] },
  // locations.service.ts clientLastJobs (the client's last job date of sites with no work order) and
  // v8-steps/people-places.cjs (sites of the same name under another customer)
  location: { top: ['location_name', 'customer_name', 'last_job_date', 'latitude', 'longitude', 'county_derived', 'state_derived', 'city_derived', 'location_kind'] },
};

// Fields dropped from datasets whose other fields are read whole.
const DROP = {
  // inspections.service.ts answersOf shows every field but signatures, photos, links and blanks, and formPhotos
  // shows the form's pictures from their GoCanvas value links; signatures and other links are unused.
  supp_fleet_inspection_details: {
    top: ['person_key', 'person_match', 'wo_match_status', 'access_tier', 'source_sheet'],
    field: (label, value) => {
      const text = String(value ?? '').trim();
      if (!text || /SIGNATURE/.test(label.toUpperCase())) return true;
      const picture = /^https?:\/\/(www\.)?gocanvas\.com\/values\/\d+$/i.test(text);
      return !picture && (/PICTURE|PHOTO/.test(label.toUpperCase()) || /^https?:\/\//i.test(text));
    },
  },
};

// Pay amounts are restricted: they live only in encrypted RestrictedRecord rows (dataset app.pay_amounts, written by
// v8-steps/pay-amounts.cjs and seal-pay.cjs), never in plain HandoffRecord rows.
const PAY_FIELDS = {
  payroll_check: ['gross_pay', 'regular_pay', 'overtime_pay', 'pto_pay', 'unclassified_pay', 'other_pay'],
  supp_pay_cycles: ['totalAmount'],
  supp_off_cycle_runs: ['amount'],
};
for (const [dataset, top] of Object.entries(PAY_FIELDS)) DROP[dataset] = { top };
// The same six amounts inside each work order's payroll_summary (what the people on the job were paid). The hours
// and the match flags beside them are not pay and stay. seal-pay.cjs seals these from the rows, or from the repo
// file where a load has already left them out.
const PAY_INSIDE = { work_order: { object: 'payroll_summary', fields: PAY_FIELDS.payroll_check } };

const pick = (object, keys) => {
  const out = {};
  for (const key of keys) if (object && Object.prototype.hasOwnProperty.call(object, key)) out[key] = object[key];
  return out;
};

/** The payload as stored: the same object when nothing is dropped. */
function trimPayload(dataset, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const inside = PAY_INSIDE[dataset];
  const summary = inside && payload[inside.object];
  if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
    // work-orders.service.ts reads the hours and match flags of payroll_summary: never its warning text, and the pay
    // amounts only from their encrypted copy
    const dropped = ['warning', ...inside.fields].filter((key) => summary[key] !== undefined);
    if (!dropped.length) return payload;
    const kept = { ...summary };
    for (const key of dropped) delete kept[key];
    return { ...payload, [inside.object]: kept };
  }
  const keep = KEEP[dataset];
  if (keep) {
    const out = pick(payload, [...SOURCE, ...keep.top]);
    if (keep.fields && out.fields && typeof out.fields === 'object') out.fields = pick(out.fields, keep.fields);
    return out;
  }
  const drop = DROP[dataset];
  if (drop) {
    const out = { ...payload };
    for (const key of drop.top) delete out[key];
    if (drop.field && out.fields && typeof out.fields === 'object') {
      out.fields = Object.fromEntries(Object.entries(out.fields).filter(([label, value]) => !drop.field(label, value)));
    }
    return out;
  }
  return payload;
}

module.exports = { DROP_DATASETS, PAY_FIELDS, PAY_INSIDE, trimPayload };
