/**
 * Ten more forms of the technician app's design, ready to publish. add-field-forms.cjs puts them in the database once, as
 * drafts; from then on the database holds the form and this file no longer matters to it.
 *
 * - Questions and their order are the design's. Choices are the answers the client's own forms really have. No name,
 *   phone number, customer or place is in this file.
 * - What the app keeps with every form is not asked again: who filled it in, when, where the phone was, and the time of the
 *   signature. The company and the work number are asked, because these forms can also be filed without a job.
 * - The phone has no repeating lines, so a group has a fixed number of numbered ones (`reading__2__dba`). What a line needs once it is started has
 *   `validation.requiredInLine`; only what every form must have is `required` on line 1.
 * - The sales ticket is not here: it is sent with POST /jobs/:id/sales-ticket, so its amounts reach billing.
 */
const field = (type) => (id, label, more = {}) => ({ id, type, label, ...more });
const text = field('TEXT');
const number = field('NUMBER');
const time = field('TIME');
const date = field('DATE');
const gps = field('GPS');
const photo = field('PHOTO');
const signature = field('SIGNATURE');
const choice = (id, label, options) => ({ id, type: 'SINGLE_CHOICE', label, options });
const several = (id, label, options) => ({ id, type: 'MULTIPLE_CHOICES', label, options });
const yesNo = (id, label) => choice(id, label, ['YES', 'NO']);
const must = (...fields) => fields.map((one) => ({ ...one, required: true }));
const when = (id, equals, fields) => fields.map((one) => ({ ...one, visibleWhen: { field: id, equals } }));
const section = (id, title, ...fields) => ({ id, title, fields: fields.flat() });

const CONDITION = ['GOOD', 'FAIR', 'REPAIRED', 'REQUIRES REPAIR', 'OUT OF SERVICE'];
const EXTINGUISHER_CONDITION = ['GOOD', 'FAIR', 'REPAIRED', 'REQUIRES SERVICE', 'OUT OF SERVICE'];
const AGENTS = ['ABC', 'BC', 'CO2', 'PK', 'K', 'HALON'];
const SIZES = ['2.5#', '5#', '10#', '20#', '30#'];
const PASS_FAIL = ['PASS', 'FAIL'];
const PASS_FAIL_REPAIR = ['PASS', 'FAIL', 'REPAIR'];
const GAS = 'Number, OL or NA';
const MONTH_YEAR = 'For example: 03/2026';

/** `count` lines. Required questions belong to a line that was started; `first`: line 1 has to be there. */
const lines = (group, count, fields, { first = true } = {}) =>
  Array.from({ length: count }, (_, at) =>
    fields.map(({ required, ...one }) => ({
      ...one,
      id: `${group}__${at + 1}__${one.id}`,
      label: `${at + 1}. ${one.label}`,
      ...(required ? { validation: { ...one.validation, requiredInLine: true } } : {}),
      ...(required && first && at === 0 ? { required: true } : {}),
    })),
  ).flat();
const pictures = (id, label, maxPhotos) => photo(id, label, { validation: { maxPhotos } });

const COMPANY = must(text('company_name', 'COMPANY NAME'));
const WORK_NUMBER = text('work_number', 'WORK NUMBER');
const CONTACT = text('contact', 'CONTACT NAME & PHONE NUMBER');
const PLACE = must(text('location', 'LOCATION NAME / WELL NUMBER / RIG #'));
const company = section('company', 'Company information', COMPANY, WORK_NUMBER, CONTACT);
const EMPLOYEE_SIGNATURE = must(signature('employee_signature', 'EMPLOYEE SIGNATURE'));
const TECHNICIAN_SIGNATURE = must(signature('technician_signature', 'TECHNICIAN SIGNATURE'));

const CUSTOMER_EQUIPMENT = {
  code: 'SF-FIELD-CUSTOMER-EQUIPMENT',
  title: 'Customer Owned Equipment Inspection',
  sections: [
    section('details', 'Submission details', must(text('location', 'LOCATION NAME / EQUIPMENT INFO'))),
    company,
    section('equipment', 'Equipment description',
      must(text('equipment_description', 'EQUIPMENT DESCRIPTION'), choice('overall_condition', 'OVERALL CONDITION', CONDITION)),
      text('comments', 'ADDITIONAL COMMENTS')),
    section('sign_off', 'Sign off', EMPLOYEE_SIGNATURE),
    section('pictures', 'Pictures', pictures('pictures', 'PICTURES', 3)),
  ],
};

const NOISE = {
  code: 'SF-FIELD-NOISE',
  title: 'Noise Exposure Monitoring',
  sections: [
    section('details', 'Submission details', PLACE),
    company,
    section('readings', 'Continuous monitoring results',
      lines('reading', 10, must(
        text('place', 'LOCATION / EQUIPMENT TYPE'),
        number('dba', 'READING (DBA)', { validation: { min: 0, max: 200 } }),
        yesNo('hearing_protection', 'HEARING PROTECTION REQUIRED?'),
      ))),
    section('summary', 'Summary', text('comments', 'COMMENTS')),
    section('sign_off', 'Sign off', EMPLOYEE_SIGNATURE),
  ],
};

const RENTAL = {
  code: 'SF-FIELD-RENTAL-EQUIPMENT',
  title: 'Rental Equipment Report',
  sections: [
    section('details', 'Submission details', must(text('location', 'LOCATION'), choice('task', 'TASK', ['INSPECTION', 'CHECK OUT', 'CHECK IN']))),
    company,
    section('asset', 'Asset number',
      must(text('asset_number', 'ASSET NUMBER'), choice('equipment_condition', 'EQUIPMENT CONDITION', CONDITION), text('asset_description', 'ASSET DESCRIPTION'))),
    section('pictures', 'Picture of equipment', pictures('pictures', 'PICTURE OF EQUIPMENT', 4)),
    section('summary', 'Summary', text('notes', 'NOTES')),
    section('sign_off', 'Sign off', TECHNICIAN_SIGNATURE),
  ],
};

const MONITOR = {
  code: 'SF-FIELD-MONITOR-INSPECTION',
  title: 'Monitor Inspection',
  sections: [
    section('details', 'Submission details', PLACE),
    company,
    section('cylinder', 'Gas cylinder information', must(text('lot_number', 'LOT NUMBER'), date('expiration_date', 'EXPIRATION DATE')), text('temperature', 'TEMPERATURE')),
    section('monitors', 'Monitors',
      lines('monitor', 10, [...must(text('serial', 'SERIAL NUMBER'), text('brand', 'BRAND'), choice('result', 'PASS OR FAIL', PASS_FAIL)), text('replaced', 'REPLACED')])),
    section('summary', 'Summary', text('comments', 'COMMENTS')),
    section('sign_off', 'Sign off', must(signature('customer_signature', 'CUSTOMER SIGNATURE')), TECHNICIAN_SIGNATURE),
  ],
};

const VENDOR_PO = {
  code: 'SF-FIELD-VENDOR-PO',
  title: 'Vendor Purchase Order',
  sections: [
    section('order', 'Order details',
      must(
        text('vendor_name', 'VENDOR NAME'),
        choice('purchase_type', 'PURCHASE TYPE', [
          'INTERNAL COST OF GOODS', 'COST OF GOODS SOLD', 'RESALE', 'INTERNAL INVENTORY', 'PRODUCT RESALE', 'INTERNAL RESTOCK', 'INTERNAL CONSUMABLE RESTOCK', 'CAPITAL ASSET PURCHASE', 'OTHER',
        ]),
        choice('shipping_method', 'SHIPPING METHOD', ['IN-PERSON PICK UP', 'REGULAR SHIPPING']),
        text('invoice_number', 'INVOICE / SALES ORDER / QUOTE'),
      )),
    // The design calls the third question "PASS OR FAIL" over the answer 1.00; the client's own form asks for the quantity.
    section('items', 'Items',
      lines('item', 10, must(
        text('description', 'ITEM NUMBER OR DESCRIPTION'),
        number('unit_price', 'UNIT PRICE', { validation: { min: 0 } }),
        number('quantity', 'QUANTITY', { validation: { min: 0 } }),
        number('total', 'TOTAL', { validation: { min: 0 } }),
      ))),
    section('summary', 'Summary', text('comments', 'COMMENTS')),
    section('sign_off', 'Sign off', must(text('approved_by_name', 'APPROVED BY NAME'), signature('approved_by_signature', 'APPROVED BY'))),
  ],
};

const GAS_SAMPLING = {
  code: 'SF-FIELD-GAS-SAMPLING',
  title: 'Gas Sampling & Monitoring Report',
  sections: [
    section('details', 'Submission details', PLACE),
    section('company', 'Company information', COMPANY, WORK_NUMBER, CONTACT,
      must(
        several('equipment_type', 'DETECTION EQUIPMENT TYPE', ['BW MAX XT II', 'RAE TUBE PULLER', 'BENZENE METER']),
        text('equipment_serial', 'EQUIPMENT SERIAL NUMBER'),
        yesNo('equipment_calibrated', 'HAS YOUR EQUIPMENT BEEN INSPECTED & WITHIN CALIBRATION?'),
      )),
    section('gas', 'Gas readings',
      lines('gas', 10, must(
        time('time', 'TESTING TIME'),
        text('o2', 'O2 (19.5% - 23.5%)', { placeholder: GAS }),
        text('lel', 'LEL (10%-20%)', { placeholder: GAS }),
        text('h2s', 'H2S (0PPM - 10PPM)', { placeholder: GAS }),
        text('co', 'CO (35PPM - 200PPM)', { placeholder: GAS }),
      ))),
    section('summary', 'Summary', text('notes', 'NOTES')),
    section('sign_off', 'Sign off', TECHNICIAN_SIGNATURE),
  ],
};

const SAFE_OR_NOT = [
  ['smaller_loads', 'SMALLER LOADS'], ['fall_hazards', 'FALL HAZARDS'], ['trained_on_task', 'TRAINED ON TASK'], ['dont_twist_body', "DON'T TWIST BODY"], ['chemicals', 'CHEMICALS'],
  ['ask_for_help', 'ASK FOR HELP'], ['trained_on_bbs', 'TRAINED ON BBS'], ['get_close_to_item', 'GET CLOSE TO ITEM'], ['adjacent_work', 'ADJACENT WORK'], ['not_rushing', 'NOT RUSHING'],
  ['eye_head', 'EYE / HEAD'], ['aware_of_hazards', 'AWARE OF HAZARDS'], ['tools_are_safe', 'TOOLS ARE SAFE'], ['housekeeping', 'HOUSEKEEPING'], ['proper_ppe', 'PROPER PPE'],
  ['prompt_clean_up', 'PROMPT CLEAN UP'], ['lock_out_tag_out', 'LOCK OUT / TAG OUT'], ['tripping_hazards', 'TRIPPING HAZARDS'], ['proper_position', 'PROPER POSITION'],
];
const BBS = {
  code: 'SF-FIELD-BBS-STOP-CARD',
  title: 'BBS Stop Card',
  sections: [
    section('site', 'Job site information',
      COMPANY,
      must(text('location', 'LOCATION'), text('job_type', 'JOB TYPE'), choice('observation_type', 'TYPE OF OBSERVATION', ['OBSERVATION', 'COACHING', 'STOP WORK', 'FOLLOW UP']))),
    section('scorecard', 'Scorecard', must(...SAFE_OR_NOT.map(([id, label]) => choice(id, label, ['SAFE', 'AT RISK'])))),
    section('picture', 'Picture', pictures('picture', 'PICTURE', 1)),
    section('acknowledgement', 'Employee acknowledgement', text('comments', 'COMMENTS'), EMPLOYEE_SIGNATURE),
  ],
};

const EXTINGUISHER = {
  code: 'SF-FIELD-FIRE-EXTINGUISHER',
  title: 'Fire Extinguisher Inspection',
  sections: [
    section('company', 'Company information', COMPANY, CONTACT, WORK_NUMBER, PLACE),
    section('extinguisher', 'Fire extinguisher inspection',
      must(
        text('extinguisher_location', 'LOCATION'),
        text('serial', 'SERIAL NUMBER'),
        choice('agent', 'AGENT', AGENTS),
        text('brand', 'BRAND'),
        choice('size', 'SIZE', SIZES),
        text('six_year_date', '6 YR DATE', { placeholder: MONTH_YEAR }),
        text('hydro_date', 'HYDRO DATE', { placeholder: MONTH_YEAR }),
        choice('condition', 'CONDITION', EXTINGUISHER_CONDITION),
        choice('service_performed', 'SERVICE PERFORMED', ['MONTHLY', 'ANNUAL', '6 YEAR', 'RECHARGE', 'REPAIR', 'NEW', 'OUT OF SERVICE', 'OTHER']),
      )),
    section('summary', 'Summary', text('comments', 'COMMENTS'), EMPLOYEE_SIGNATURE),
  ],
};

const INCIDENT = {
  code: 'SF-FIELD-INCIDENT',
  title: 'Incident Investigation Report',
  sections: [
    section('incident', 'Incident information',
      text('client_name', 'CLIENT NAME (IF APPLICABLE)'),
      must(
        date('report_date', 'REPORT DATE'),
        choice('incident_type', 'INCIDENT TYPE', [
          'PROPERTY DAMAGE / THEFT', 'EMPLOYEE INJURY / ILLNESS', 'MOTOR VEHICLE ACCIDENT', 'THIRD PARTY / SUBCONTRACTOR INJURY', 'ENVIRONMENTAL', 'CUSTOMER OR CITIZEN INJURY', 'JOB RELATED ILLNESS',
        ]),
        gps('incident_location', 'INCIDENT LOCATION'),
      )),
    section('general', 'General information',
      must(
        several('weather', 'WEATHER CONDITIONS', ['SUNNY', 'HOT', 'WINDY', 'COLD', 'CLOUDY', 'RAINING', 'SNOWING']),
        yesNo('supervisor_informed', 'WAS THE SUPERVISOR INFORMED IMMEDIATELY?'),
        yesNo('emergency_services', 'WERE EMERGENCY SERVICES CONTACTED?'),
      ),
      when('emergency_services', 'YES', [yesNo('ambulance', 'IF YES, WAS AN AMBULANCE DISPATCHED?')]),
      must(yesNo('hospital', 'WAS THE EMPLOYEE TAKEN TO THE HOSPITAL?')),
      text('equipment_involved', 'LIST ANY EQUIPMENT INVOLVED'),
      text('body_parts', 'WHICH BODY PARTS WERE INJURED'),
      text('root_cause', 'LIST THE ROOT CAUSE OF THE ACCIDENT / INCIDENT'),
      text('witnesses', 'NAMES OF WITNESSES'),
      text('actions', 'ACTIONS RECOMMENDED OR TO BE TAKEN TO PREVENT RECURRENCE')),
    section('pictures', 'Pictures of damage', pictures('pictures', 'PICTURES OF DAMAGE', 6)),
    section('summary', 'Summary',
      must(text('investigator_name', 'INVESTIGATOR NAME'), text('supervisor_name', 'SUPERVISOR NAME'), signature('investigator_signature', 'INVESTIGATOR SIGNATURE'), signature('supervisor_signature', 'SUPERVISOR SIGNATURE'))),
  ],
};

const EQUIPMENT = [
  ...must(text('description', 'EQUIPMENT DESCRIPTION')),
  text('serial', 'SERIAL # (IF APPLICABLE)'),
  text('expiration_date', 'EXPIRATION DATE (IF APPLICABLE)', { placeholder: MONTH_YEAR }),
  ...must(choice('condition', 'OVERALL CONDITION', CONDITION), photo('picture_1', 'PICTURE #1'), photo('picture_2', 'PICTURE #2')),
];
const RIG = {
  code: 'SF-FIELD-AXIS-RIG',
  title: 'Axis Energy - Rig Inspection',
  sections: [
    section('rig', 'Rig details',
      must(text('work_number', 'WORK NUMBER'), text('contact', 'CONTACT NAME & PHONE NUMBER'), text('rig_number', 'RIG #'), text('job_number', 'JOB #')),
      pictures('location_sign', 'LOCATION SIGN', 1)),
    section('extinguishers', 'Fire extinguisher inspection',
      lines('extinguisher', 6, must(
        text('serial', 'SERIAL NUMBER'),
        choice('agent', 'AGENT', AGENTS),
        text('brand', 'BRAND'),
        choice('size', 'SIZE', SIZES),
        text('manufacture_date', 'MANF DATE', { placeholder: 'Year' }),
        text('annual_due_date', 'ANNUAL DUE DATE', { placeholder: MONTH_YEAR }),
        text('six_year_date', '6 YR DATE', { placeholder: 'Year' }),
        text('hydro_date', 'HYDRO DATE', { placeholder: 'Year' }),
        choice('condition', 'CONDITION', EXTINGUISHER_CONDITION),
        photo('gauge_photo', 'GAUGE PHOTO'),
        photo('tag_photo', 'TAG / INSPECTION PHOTO'),
      ))),
    section('monitors', 'Monitor inspection',
      lines('monitor', 9, must(text('serial', 'SERIAL NUMBER'), text('brand', 'BRAND'), choice('result', 'PASS / FAIL / REPAIR', PASS_FAIL_REPAIR), photo('front_photo', 'FRONT PHOTO'), photo('back_photo', 'BACK PHOTO')))),
    // Many rigs have neither, so no line has to be there.
    section('equipment', 'Equipment description', lines('equipment', 6, EQUIPMENT, { first: false })),
    section('breathing', 'Breathing air equipment inspection', lines('breathing', 4, EQUIPMENT, { first: false })),
    section('summary', 'Summary', text('comments', 'ADDITIONAL COMMENTS')),
    section('sign_off', 'Sign off', TECHNICIAN_SIGNATURE, must(signature('approved_by_signature', 'APPROVED BY'))),
  ],
};

const FIELD_FORMS = [CUSTOMER_EQUIPMENT, NOISE, RENTAL, MONITOR, VENDOR_PO, GAS_SAMPLING, BBS, EXTINGUISHER, INCIDENT, RIG];

module.exports = { FIELD_FORMS };
