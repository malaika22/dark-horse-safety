import type { ReadyFormCode } from './ready-forms';

/**
 * The forms an admin can pick under Safety → Form templates → New form: the client's approved forms, and three separate
 * permits the client also files. Picking one makes a draft with its questions (SafetyFormsService.createFromTemplate);
 * from then on the database holds that form, and a change here only reaches forms made later.
 *
 * - The client's approved paper says which questions there are, their order, sections and words; plain typing mistakes are
 *   put right. What the app makes by itself (logo, form number, who sent it, when and where) is never a question.
 * - Choices are the answers the client's forms really have. No name, phone number, customer or place is in this file.
 * - `required`: at least 98 of 100 of the client's forms that asked it have an answer. Never a picture, and never what is
 *   only known after the work (exit times, the end of the job), because a form is filed once, often before the work.
 * - The phone has no repeating lines, so a group has a fixed number of them: field `crew__2__name`, question "2. NAME".
 *   About nine in ten of the client's forms fit. What a line needs is required on the first line, and on any other once
 *   it is started (`requiredInLine`). The form viewer makes a table of them again (form-view appFormBody), one per section.
 * - Labels stay in capitals: form-checks and safety-questions know the client's questions by them.
 * - `leftOut`: every question of the client's form that is not asked, with the reason (ready-forms.spec.ts checks that
 *   none is missing).
 * - `edition` goes up when the questions change: a form made from an older one is then told about the newer.
 */

type Field = {
  id: string;
  type: 'TEXT' | 'NUMBER' | 'DATE' | 'TIME' | 'GPS' | 'PHOTO' | 'SIGNATURE' | 'CHECKBOX' | 'SINGLE_CHOICE' | 'MULTIPLE_CHOICES' | 'STATIC_TEXT';
  label: string;
  placeholder?: string;
  required?: boolean;
  options?: string[];
  validation?: { requiredInLine?: true; maxPhotos?: number };
  visibleWhen?: { field: string; equals: string };
};
type Section = { id: string; title: string; fields: Field[] };
export type ReadyForm = {
  code: ReadyFormCode;
  edition: number;
  title: string;
  /** What it is for, in one line. */
  about: string;
  /** One of the approved forms; the others are separate permits the client also files. */
  approved: boolean;
  /** The client's form in data/form-layouts.json.gz, where its older questions are. */
  layout?: string;
  sections: Section[];
  leftOut: Array<[section: string, questions: string[], why: string]>;
};

const YES_NO = ['YES', 'NO'];
const DONE = ['COMPLETED', 'NOT REQUIRED'];
const GAS = 'Number, OL or NA';
const PHONE = 'Phone number';
const OTHER_PLACE = "Only when it is not the job's own location";

type More = Pick<Field, 'placeholder' | 'validation'>;
const field = (type: Field['type']) => (id: string, label: string, more: More = {}): Field => ({ id, type, label, ...more });
const text = field('TEXT');
const number = field('NUMBER');
const date = field('DATE');
const time = field('TIME');
const position = field('GPS');
const photo = field('PHOTO');
/** Several pictures in one question, where the paper prints "PICTURE #1", "PICTURE #2" ... */
const pictures = (id: string, label: string, maxPhotos: number) => photo(id, label, { validation: { maxPhotos } });
const signature = field('SIGNATURE');
/** Words to read; nothing to answer. */
const read = field('STATIC_TEXT');
/** A statement to agree with: yes or no. */
const check = field('CHECKBOX');
const choice = (id: string, label: string, options: string[]): Field => ({ id, type: 'SINGLE_CHOICE', label, options });
const several = (id: string, label: string, options: string[]): Field => ({ id, type: 'MULTIPLE_CHOICES', label, options });
const yesNo = (id: string, label: string) => choice(id, label, YES_NO);

const must = (...fields: Field[]) => fields.map((one): Field => ({ ...one, required: true }));
const when = (id: string, equals: string, fields: Field[]) => fields.map((one): Field => ({ ...one, visibleWhen: { field: id, equals } }));
/**
 * `count` lines of the same questions. What is required belongs to every line that was started; `first`: line 1 has to be
 * there.
 */
const lines = (group: string, count: number, fields: Field[], { first = true, inLine = true } = {}) =>
  Array.from({ length: count }, (_, at) =>
    fields.map(({ required, ...one }): Field => ({
      ...one,
      id: `${group}__${at + 1}__${one.id}`,
      label: count > 1 ? `${at + 1}. ${one.label}` : one.label,
      ...(required && inLine ? { validation: { ...one.validation, requiredInLine: true as const } } : {}),
      ...(required && first && at === 0 ? { required: true } : {}),
    })),
  ).flat();
/** The three separate permits are on live already, so they stay as they were: only their line 1 asks for it. */
const LIVE = { inLine: false };
const section = (id: string, title: string, ...fields: Array<Field | Field[]>): Section => ({ id, title, fields: fields.flat() });

const FILED = 'The app keeps the customer, the job, the date and the technician with every form';
/** Printed on every approved form, and never a question: a filed form says it once, above its answers. */
const SYSTEM_MADE: ReadyForm['leftOut'][number] = [
  'Every page',
  ['LOGO', 'NO.', 'EMPLOYEE NAME', 'SUBMISSION DATE', 'SUBMISSION TIME', 'SUBMISSION LOCATION', 'SUBMISSION ID', 'SUBMITTED BY', 'CAPTURED AT', 'PAGE'],
  'The app makes it by itself: the form number, who sent it, when and where',
];
const PLACE = text('location', 'LOCATION NAME / WELL NUMBER / RIG #', { placeholder: OTHER_PLACE });
const CONTACT = text('contact', 'CONTACT NAME & PHONE NUMBER');

/** One of the 13 life-saving rules: its statements to read, then where the job stands on it. */
const rule = (id: string, name: string, ...statements: string[]) => [
  read(`${id}_statements`, `${name}\n${statements.map((one, at) => (at ? `${at}. ${one}` : one)).join('\n')}`),
  ...must(choice(id, name, ['COMPLETE', 'NOT APPLICABLE'])),
];

const JSA: ReadyForm = {
  code: 'SF-READY-JSA',
  edition: 2,
  title: 'Job Safety Analysis',
  about: 'The hazards of the job, the 13 life-saving rules and the sign-off of the crew, before the work starts.',
  approved: true,
  layout: 'JOB SAFETY ANALYSIS',
  sections: [
    section('job', 'Job details',
      CONTACT,
      must(text('company_hse_rep', 'COMPANY HSE REP')),
      PLACE,
      must(
        text('job_description', 'JOB DESCRIPTION'),
        time('job_start_time', 'JOB START TIME'),
        text('supervisor', 'NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER'),
      )),
    section('emergency', 'Emergency information',
      must(
        text('phone_non_emergency', 'NON-EMERGENCY PHONE NUMBERS', { placeholder: PHONE }),
        text('phone_police', 'POLICE', { placeholder: PHONE }),
        text('phone_ems', 'EMS', { placeholder: PHONE }),
        text('phone_fire', 'FIRE', { placeholder: PHONE }),
        text('nearest_hospital', 'NEAREST HOSPITAL & PHONE NUMBER'),
      ),
      read('stop_work', 'DURING THE TASK, IF SAFEGUARDS ARE NO LONGER IN PLACE OR EFFECTIVE, STOP WORK'),
      must(text('emergency_procedures', 'EMERGENCY RESPONSE PROCEDURES'))),
    section('life_saving_rules', 'Life-saving rule steps',
      rule('rule_confined_space', 'CONFINED SPACE ENTRY',
        'OBTAIN AUTHORIZATION BEFORE ENTERING A CONFINED SPACE',
        'I CONFIRM ENERGY SOURCES ARE ISOLATED',
        'I CONFIRM ATMOSPHERE HAS BEEN TESTED AND IS MONITORED',
        'I CHECKED AND USE MY BREATHING APPARATUS WHEN REQUIRED',
        'I CONFIRM THERE IS AN ATTENDANT STANDING BY',
        'I CONFIRM A RESCUE PLAN IS IN PLACE',
        'I OBTAIN AUTHORIZATION TO ENTER'),
      rule('rule_bypassing_controls', 'BYPASSING SAFETY CONTROLS',
        'OBTAIN AUTHORIZATION BEFORE OVERRIDING OR DISABLING SAFETY CONTROLS',
        'I UNDERSTAND & USE SAFETY-CRITICAL EQUIPMENT & PROCEDURES WHICH APPLY TO MY TASK',
        'I OBTAIN AUTHORIZATION BEFORE DISABLING OR OVERRIDING SAFETY EQUIPMENT',
        'I OBTAIN AUTHORIZATION BEFORE DEVIATING FROM PROCEDURE',
        'I OBTAIN AUTHORIZATION BEFORE CROSSING A BARRIER'),
      rule('rule_energy_isolation', 'ENERGY ISOLATION',
        'VERIFY ISOLATION & ZERO ENERGY BEFORE WORK BEGINS',
        'I HAVE IDENTIFIED ALL ENERGY SOURCES',
        'I CONFIRM THAT HAZARDOUS ENERGY SOURCES HAVE BEEN ISOLATED, LOCKED & TAGGED',
        'I HAVE CHECKED THERE IS ZERO ENERGY & TESTED FOR RESIDUAL OR STORED ENERGY',
        'I NEVER REMOVE OR TAMPER WITH ENERGY CONTROL DEVICES WITHOUT AUTHORIZATION',
        'I CONFIRM EQUIPMENT IS BACK TO SAFE OPERATING CONDITION PRIOR TO RE-ENERGIZING'),
      rule('rule_electrical', 'ELECTRICAL',
        'VERIFY ALL ELECTRICAL SOURCES ARE ACCOUNTED FOR BEFORE WORK BEGINS',
        'I HAVE INSPECTED ALL ELECTRICAL EQUIPMENT',
        'I HAVE VERIFIED ALL LOCK OUT, TAG OUT AND VERIFICATION HAS BEEN COMPLETED',
        'MAINTAIN CLEAR DISTANCE FROM LIVE ELECTRICAL PANELS'),
      rule('rule_excavation', 'EXCAVATION',
        'OBTAIN AUTHORIZATION BEFORE DIGGING OR ENTERING EXCAVATIONS',
        'I OBTAIN AUTHORIZATION PRIOR TO PERFORMING ANY GROUND DISTURBANCE ACTIVITIES',
        'I CONFIRM UNDERGROUND UTILITIES AND STRUCTURES ARE LOCATED, DE-ENERGIZED OR PROTECTED',
        'I CONFIRM HAZARD CONTROLS AND CONFINED SPACE ENTRY AS REQUIRED',
        'I MONITOR FOR CHANGING CONDITIONS AND EXIT AS APPROPRIATE'),
      rule('rule_mechanical_lifting', 'SAFE MECHANICAL LIFTING',
        'PLAN LIFTING OPERATIONS & CONTROL THE AREA',
        'I CONFIRM THAT THE EQUIPMENT & LOAD HAVE BEEN INSPECTED AND ARE FIT FOR PURPOSE',
        'I ONLY OPERATE EQUIPMENT THAT I AM QUALIFIED TO USE',
        'I ESTABLISH AND OBEY BARRIERS AND EXCLUSION ZONES',
        'I NEVER WALK UNDER SUSPENDED LOAD',
        'I UNDERSTAND THE LIFT PLAN PRIOR TO STARTING WORK & KEEP HANDS OFF LOAD UNLESS AUTHORIZED',
        'I ESTABLISH & MAINTAIN COMMUNICATION WITH LIFTING & RIGGING PERSONNEL'),
      rule('rule_hot_work', 'HOT WORK',
        'CONTROL FLAMMABLE & IGNITION SOURCES',
        'I IDENTIFY & CONTROL IGNITION SOURCES',
        'BEFORE STARTING ANY HOT WORK, I CONFIRM FLAMMABLE MATERIAL HAS BEEN REMOVED OR ISOLATED',
        'BEFORE STARTING ANY HOT WORK, I OBTAIN AUTHORIZATION',
        'BEFORE STARTING ANY HOT WORK IN HAZARDOUS AREA, I CONFIRM A GAS TEST HAS BEEN COMPLETED',
        'BEFORE STARTING ANY HOT WORK IN HAZARDOUS AREA, I CONFIRM GAS WILL BE MONITORED CONTINUALLY'),
      rule('rule_mobile_equipment', 'WORKING AROUND MOBILE EQUIPMENT',
        'SEE & BE SEEN, MAINTAIN A SAFE DISTANCE',
        'I PLAN WORK TO SEPARATE WORKERS AND MOBILE EQUIPMENT',
        'I ONLY OPERATE MOBILE EQUIPMENT IF QUALIFIED AND USE SPOTTER WHEN REQUIRED',
        'I VERIFY SAFETY DEVICES ARE FUNCTIONAL ON MOBILE EQUIPMENT',
        'I ESTABLISH CLEAR MEANS OF COMMUNICATION WITH EQUIPMENT OPERATOR',
        "I STAY OUT OF THE EQUIPMENT'S EXCLUSION ZONE WHEN IN OPERATION",
        'I CONFIRM CONTROLS ARE IN PLACE TO PREVENT UNINTENTIONAL MOVEMENT OF MOBILE EQUIPMENT AND / OR LOADS'),
      rule('rule_heights', 'WORKING AT HEIGHTS',
        'PROTECT YOURSELF AGAINST A FALL WHEN WORKING AT HEIGHT',
        'I INSPECT ANY FALL PROTECTION EQUIPMENT BEFORE USE',
        'I SECURE TOOLS & WORK MATERIALS TO PREVENT DROPPED OBJECTS',
        'I TIE-OFF 100% TO APPROVED ANCHOR POINTS WHILE OUTSIDE PROTECTED AREA',
        'I HAVE VALIDATED PROMPT RESCUE CAPABILITY WHEN WEARING FALL PROTECTION',
        'I WILL FOLLOW SAFE WORK PRACTICES WHEN CLIMBING, DESCENDING OR WORKING FROM LADDERS'),
      rule('rule_breaking_containment', 'BREAKING CONTAINMENT',
        'MANAGE IGNITION SOURCES & EXPOSURE TO ENERGY & HAZARDOUS SUBSTANCES',
        'I VERIFY OPENING / BREAK LOCATION(S)',
        'I CONFIRM ENERGY ISOLATION IS COMPLETE',
        'I MANAGE IGNITION SOURCES & CONFIRM GAS TESTING IS COMPLETED WHEN REQUIRED',
        'I USE APPROPRIATE PPE & DEFENSIVE BEHAVIORS WHEN OPENING PROCESS EQUIPMENT'),
      rule('rule_driving', 'DRIVING',
        'FOLLOW SAFE DRIVING RULES',
        'I ALWAYS WEAR A SEATBELT',
        'I DO NOT EXCEED THE SPEED LIMIT & REDUCE MY SPEED FOR ROAD CONDITIONS',
        'I DO NOT USE PHONE OR OPERATE DEVICE WHILE DRIVING',
        'I AM FIT, RESTED & FULLY ALERT WHILE DRIVING',
        'I FOLLOW JOURNEY MANAGEMENT REQUIREMENTS'),
      rule('rule_work_authorization', 'WORK AUTHORIZATION',
        'WORK WITH A VALID PERMIT WHEN REQUIRED',
        'I HAVE CONFIRMED IF A PERMIT IS REQUIRED',
        'I AM AUTHORIZED TO PERFORM THE WORK',
        'I UNDERSTAND THE PERMIT',
        'I HAVE CONFIRMED THAT HAZARDS ARE CONTROLLED, AND IT IS SAFE TO START',
        'I STOP AND REASSESS IF CONDITIONS CHANGE'),
      rule('rule_line_of_fire', 'LINE OF FIRE',
        'KEEP YOURSELF & OTHERS OUT OF THE LINE OF FIRE',
        'I POSITION MYSELF TO AVOID MOVING OBJECTS',
        'I POSITION MYSELF TO AVOID VEHICLES',
        'I POSITION MYSELF TO AVOID PRESSURE RELEASES',
        'I POSITION MYSELF TO AVOID DROPPED OBJECTS',
        'I ESTABLISH & OBEY BARRIERS & EXCLUSION ZONES',
        'I TAKE ACTION TO SECURE LOOSE OBJECTS & REPORT POTENTIAL DROPPED OBJECTS')),
    section('other_hazards', 'Other hazards',
      read('other_hazards_heading', 'ADDITIONAL HIGH POTENTIAL CONSEQUENCE HAZARDS PRESENT'),
      must(
        several('hazards', 'CHECK ALL THAT APPLY:', [
          'NONE', 'MOVING OBJECTS', 'HAZARDOUS SUBSTANCES', 'NOISE & VIBRATION', 'STORED ENERGY', 'LIGHTING & VISIBILITY', 'SIMOPS', 'THERMAL ENERGY', 'RADIATION',
        ]),
        yesNo('other_hazards', 'ARE THERE ANY OTHER ADDITIONAL HAZARDS THAT NEED TO BE ADDRESSED?'),
      )),
    section('extra_steps', 'Extra job steps',
      when('other_hazards', 'YES', lines('step', 3, must(
        text('job_step', 'HIGH POTENTIAL CONSEQUENCES TASK STEP'),
        text('hazard', 'POTENTIAL HAZARDS & CONSEQUENCES'),
        text('mitigation', 'MITIGATION / SAFEGUARDS / ACTIONS'),
      )))),
    section('crew', 'Crew sign-off',
      lines('crew', 10, [
        ...must(text('name', 'NAME'), text('company_position', 'COMPANY & POSITION'), signature('signature', 'SIGNATURE'), time('time', 'TIME STAMP')),
        photo('training_photo', 'TRAINING VERIFICATION'),
      ])),
    section('end', 'End of the job',
      must(signature('technician_signature', 'TECHNICIAN SIGNATURE')),
      time('job_end_time', 'JOB END TIME'),
      text('comments', 'COMMENTS'),
      photo('pictures', 'PICTURES FOR REFERENCE')),
  ],
  leftOut: [
    SYSTEM_MADE,
    ['Job details', ['COMPANY NAME', 'WORK NUMBER', 'WORK ORDER NUMBER'], FILED],
    ['Job details', ['COORDINATES'], 'The app sends where the phone was with the form'],
    ['Job details', ['JOB STOP TIME'], 'Asked until 2022; JOB END TIME took its place'],
    ['Job details', ['DOC #S FOR ADDITIONAL DOCUMENTATION (ASSET INSPECTION, MONITOR REPORT, CONFINED SPACE PERMIT, HOT WORK PERMIT, ETC) ... IF REPORTS ARE NOT REQUIRED, PUT "N/A"'], 'Asked from February to August 2023 only'],
    ['Emergency information', ['MUSTER POINT (TAKE SCREENSHOT OF LOCATION FROM MAPS & MARK)'], 'Asked until January 2026; not on the approved form'],
    ['Extra job steps', ['STATUS'], 'Asked in January and February 2026 only; not on the approved form'],
    ['Checks before work', [
      'HAVE YOU WALKED YOUR WORK AREA?',
      'ARE YOU WORKING AROUND LIVE SYSTEMS?',
      'ARE ALL EMPLOYEES/CREW MEMBERS TRAINED ON THE TASK TO BE COMPLETED?',
      'IS AN SDS REVIEW NECESSARY FOR THIS TASK?',
      'IS AIR MONITORING REQUIRED?',
      'ARE ANY ADDITIONAL WORK PERMITS REQUIRED FOR THIS TASK?',
      'ARE ALL PERSONNEL ON LOCATION AWARE OF THE EVACUATION ROUTES?',
      'ARE ALL PERSONNEL WEARING THE PPE REQUIRED FOR THIS TASK?',
      'ARE THE REQUIRED TOOLS AND MATERIALS AVAILABLE?',
      'HAVE ALL TOOLS / EQUIPMENT BEEN INSPECTED BEFORE USED?',
      'DOES THE TASK INVOLVE A CONFINED SPACE?',
      'HAS EMERGENCY EQUIPMENT SUCH AS FIRE EXTINGUISHERS, EYE WASH STATIONS, SAFETY SHOWERS, AND PHONES BEEN LOCATED?',
      'IF THE WORK AREA IS CONGESTED, HAS THE WORK PLAN BEEN COORDINATED WITH OTHER CRAFTS?',
      'DOES THE CREW HAVE ALL REQUIRED TRAINING CARDS? (H2S, FIT TEST, CONFINED SPACE ENTRY, ETC)?',
    ], 'Asked until January 2026; the 13 life-saving rules took their place on the approved form'],
    ['Protective equipment', ['SELECT THE REQUIRED PPE'], 'Asked until January 2026; not on the approved form'],
    ['Language', ['IS THERE A LANGUAGE BARRIER BETWEEN ON-SITE SAFETY & CREW?', 'NAME OF CREW MEMBER TRANSLATING', 'SIGNATURE OF TRANSLATOR'], 'Asked until January 2026; not on the approved form'],
    ['Crew sign-off', ['IS TRAINING VALID?'], 'Asked until January 2026; the approved form asks for a picture of the training card only'],
    ['Job steps', ['JOB STEP', 'HAZARD', 'MITIGATION', 'STATUS'], 'Asked until January 2026; the 13 life-saving rules and Extra job steps took their place'],
    ['Equipment checks', [
      'IS YOUR 4 GAS IN CALIBRATION?',
      'CALIBRATION DUE DATE',
      'HAVE YOU COMPLETED YOUR EQUIPMENT INSPECTION?',
      'STOP - PLEASE EXPLAIN WHY YOU HAVE NOT COMPLETED AN EQUIPMENT INSPECTION',
      'WHAT IS THE DOCUMENTATION ID NUMBER OF THE SUBMITTED REPORT?',
    ], 'Asked until January 2026; not on the approved form'],
    ['Rescue', ['RESCUE PROCEDURES'], 'Asked until May 2022; it is on the permits and the rescue plan'],
    ['End of the job', ['COMPANY REP SIGNATURE'], 'Asked until May 2022'],
  ],
};

const CONFINED = 'type_confined_space';
const HOT = 'type_hot_work';
const LOTO = 'type_loto';
const PTW: ReadyForm = {
  code: 'SF-READY-PTW',
  edition: 2,
  title: 'General Permit to Work',
  about: 'One permit for confined space, hot work and lock-out, with gas readings, the rescue plan and the crew.',
  approved: true,
  layout: 'PERMIT TO WORK',
  sections: [
    section('job', 'Job details',
      must(CONTACT),
      PLACE,
      must(
        text('supervisor', 'NAME OF SUPERVISOR ON SITE IN CHARGE OF CREW'),
        // One permit can be of several types, and the phone shows a part of the form by one answer.
        yesNo(CONFINED, 'PERMIT TYPE: CONFINED SPACE PERMIT'),
        yesNo(HOT, 'PERMIT TYPE: HOT WORK PERMIT'),
        yesNo(LOTO, 'PERMIT TYPE: LOTO PERMIT (ENERGY CONTROL)'),
        text('job_description', 'PURPOSE OF PERMIT (JOB DESCRIPTION)'),
        time('start_time', 'START TIME'),
        time('expiration_time', 'EXPIRATION TIME'),
      )),
    section('briefing', 'Briefing and communication',
      must(
        yesNo('pre_job_meeting', 'HAS PRE-JOB MEETING BEEN CONDUCTED?'),
        text('jsa_number', 'JSA DOCUMENT #'),
        yesNo('communication_method', 'HAVE YOU ESTABLISHED A COMMUNICATION METHOD ON LOCATION WHILE WORK IS BEING PERFORMED?'),
        text('how_communicate', 'HOW WILL YOU AND THE CREW COMMUNICATE?', { placeholder: 'For example: audible signal' }),
        several('weather', 'WHAT IS THE WEATHER CONDITION?', ['SUNNY', 'HOT', 'WINDY', 'COLD', 'RAINING', 'SNOWING']),
        check('procedures_understood', 'I HAVE COMMUNICATED WITH THE CREW AND THEY UNDERSTAND ALL PROCEDURES ARE TO BE FOLLOWED AND COMPLETED PRIOR TO ANY SERVICE OR MAINTENANCE WORK AND / OR BEFORE ANY AREA WHERE PERMITTED WORK POSES A HAZARD TO THE EMPLOYEE. FAILURE TO FOLLOW PROCEDURE MAY RESULT IN DISCIPLINARY ACTION UP TO AND INCLUDING BEING REMOVED FROM THE JOB SITE.'),
      )),
    section('monitors', 'Gas monitors',
      lines('monitor', 2, [
        ...must(text('make_model', 'MAKE & MODEL')),
        photo('photo', 'EQUIPMENT PHOTO'),
        ...must(text('serial', 'SERIAL NUMBER'), text('calibrated', 'LAST CALIBRATION DATE')),
      ])),
    section('gas', 'Gas readings',
      lines('gas', 8, must(
        time('time', 'TESTING TIME'),
        text('place', 'SAMPLE LOCATION'),
        text('o2', 'O2 (19.5% - 23.5%)', { placeholder: GAS }),
        text('lel', 'LEL (10%-20%)', { placeholder: GAS }),
        text('h2s', 'H2S (0PPM - 10PPM)', { placeholder: GAS }),
        text('co', 'CO (35PPM - 200PPM)', { placeholder: GAS }),
        text('norm', 'NORM (<50 uR/Hr)', { placeholder: GAS }),
        text('benzene', 'BENZENE (0PPM - 1PPM / 1PPM TWA)', { placeholder: GAS }),
      ))),
    section('extinguishers', 'Fire extinguishers',
      when(HOT, 'YES', lines('extinguisher', 1, [
        ...must(text('serial', 'SERIAL NUMBER'), text('size_agent', 'SIZE & AGENT', { placeholder: 'For example: 20# ABC' }), choice('condition', 'CONDITION', ['EXCELLENT', 'GOOD', 'FAIR', 'REQUIRES SERVICE'])),
        photo('photo', 'EQUIPMENT LOCATION PHOTO'),
      ]))),
    section('hot_work', 'Hot work',
      when(HOT, 'YES', must(
        yesNo('hot_belts', 'BELTS, CONVEYORS OR FEEDERS'),
        yesNo('hot_tank_tops', 'TANK TOPS'),
        yesNo('hot_cooling_towers', 'COOLING TOWERS'),
        yesNo('hot_explosive_tanks', 'EXPLOSIVE STORAGE TANKS'),
        yesNo('hot_combustibles', 'COMBUSTIBLES'),
        yesNo('hot_fuel', 'FUEL IN PIPES OR STORAGE AREAS'),
        yesNo('hot_flotation_cells', 'FLOTATION CELLS'),
        yesNo('hot_liquid_oxygen', 'LIQUID OXYGEN STORAGE'),
        yesNo('hot_reagents', 'REAGENT STORAGE AREAS'),
        yesNo('hot_rubber_lines', 'RUBBER LINE HOPPERS & PIPES'),
        yesNo('hot_service_trucks', 'SERVICE TRUCKS'),
        choice('hot_combustibles_removed', 'HAVE YOU REMOVED OR PROTECTED ALL COMBUSTIBLE MATERIALS WITHIN 30FT OF THE WORK AREA?', [...YES_NO, 'NOT APPLICABLE']),
        yesNo('hot_extinguisher_near', 'HAVE YOU POSITIONED A FIRE EXTINGUISHER WITHIN 2.5FT OF YOUR WORK AREA?'),
        yesNo('hot_fire_watch', 'HAS A TRAINED AND COMPETENT FIRE WATCH BEEN ASSIGNED TO ENSURE THE AREA IS SAFE WHILE WORK IS IN PROGRESS?'),
        yesNo('hot_fire_watch_stays', 'HAVE YOU MADE THE FIRE WATCH AWARE THEY MUST REMAIN IN THE AREA FOR AT LEAST 30 MINUTES AFTER HOT WORK IS COMPLETED?'),
        choice('hot_signage', 'IS SIGNAGE REQUIRED?', [...YES_NO, 'NOT APPLICABLE']),
      ))),
    section('confined_space', 'Confined space',
      when(CONFINED, 'YES', must(
        choice('space_permit', 'PERMIT TYPE', ['PERMIT REQUIRED', 'NON-PERMIT REQUIRED']),
        choice('space_elevation', 'ELEVATION', ['NON-ELEVATED', 'ELEVATED']),
        choice('space_portal', 'PORTAL SIZE', ['NON-RESTRICTED', 'RESTRICTED']),
        choice('space_access', 'SPACE ACCESS', ['HORIZONTAL', 'VERTICAL']),
        choice('space_configuration', 'INTERNAL CONFIGURATION', ['OPEN', 'OBSTRUCTED']),
        text('space_information', 'PROVIDE INFORMATION ON THE SPACE BEING ENTERED. TANK SERIAL #'),
        choice('space_lines', 'LINE(S) BROKEN - CAPPED - BLANKED', DONE),
        choice('space_ventilation', 'VENTILATION', DONE),
        choice('space_purge', 'PURGE - FLUSH & VENT', DONE),
        choice('space_secured', 'SECURED AREA', DONE),
      ))),
    section('rescue', 'Rescue plan',
      when(CONFINED, 'YES', [
        ...must(choice('rescue_method', 'METHODS OF RESCUE', ['EXTERNAL', 'INTERNAL', 'ANCHOR OVERHEAD', 'HAULING SYSTEM REQUIRED', 'NONE OF THESE'])),
        choice('rescue_anchorage', 'ANCHORAGE INFORMATION', ['BEAM', 'STAIRWELL', 'SUPPORT COLUMN', 'SUPPORT STRUT', 'OTHER']),
        ...must(
          text('rescue_summary', 'SUMMARIZATION OF ON-SITE RESCUE PLAN'),
          yesNo('rescue_pre_rigging', 'IS PRE-RIGGING REQUIRED?'),
          several('rescue_equipment', 'RESCUE EQUIPMENT REQUIRED', [
            'BODY HARNESS', 'SAFETY LINES', 'HAULING SYSTEM', 'SHOCK ABSORBERS', 'ANCHOR STRAPS', 'PULLEYS', 'CARABINERS', 'ASCENDERS', 'WEBBING',
          ]),
        ),
      ])),
    section('breathing', 'Breathing equipment',
      lines('breathing', 3, [text('asset', 'ASSET NUMBER'), photo('photo', 'EQUIPMENT PHOTO'), choice('condition', 'CONDITION', ['EXCELLENT', 'GOOD', 'FAIR', 'REQUIRES SERVICE'])])),
    section('crew', 'Crew sign-off',
      lines('crew', 5, [
        ...must(
          text('name_company', 'NAME & COMPANY'),
          signature('signature', 'SIGNATURE'),
          time('time', 'TIME STAMP'),
          choice('duty', 'DUTY', ['RESCUE', 'ENTRANT', 'ATTENDANT', 'FIRE WATCH', 'CREW MEMBER', 'SUPERVISOR', 'HSE', 'COMPANY REP']),
        ),
        photo('training_photo', 'TRAINING VERIFICATION'),
      ])),
    section('entry_log', 'Entry log',
      when(CONFINED, 'YES', lines('entry', 6, [time('in', 'ENTRY TIME'), text('name', 'NAME OF ENTRANT'), time('out', 'EXIT TIME')]))),
    section('loto', 'Lock-out and tag-out',
      when(LOTO, 'YES', [
        photo('loto_photo', 'EQUIPMENT LOCATION PHOTO'),
        ...must(text('loto_sources', 'ENERGY SOURCES BEING ISOLATED')),
        text('loto_information', 'ADDITIONAL INFORMATION'),
        ...must(
          yesNo('loto_verified', 'DID YOU VERIFY ENERGY ISOLATION?'),
          choice('loto_notify', '1. NOTIFY EMPLOYEES', DONE),
          choice('loto_review', '2. REVIEW PROCEDURES', DONE),
          choice('loto_shutdown', '3. SHUTDOWN EQUIPMENT', DONE),
          choice('loto_disconnect', '4. DISCONNECT / ISOLATE ENERGY SOURCES', DONE),
          choice('loto_lockout', '5. APPLY LOCKOUT CONTROLS', DONE),
          choice('loto_release', '6. RELEASE ENERGY', DONE),
          choice('loto_verify_controls', '7. VERIFY CONTROLS', DONE),
        ),
      ])),
    section('end', 'End of the job',
      text('notes', 'NOTES & COMMENTS'),
      yesNo('equipment_put_away', 'ALL DARK HORSE SAFETY TOOLS & EQUIPMENT HAVE BEEN CLEANED AND PUT AWAY'),
      must(signature('technician_1_signature', 'DARK HORSE SAFETY TECHNICIAN #1')),
      signature('technician_2_signature', 'DARK HORSE SAFETY TECHNICIAN #2'),
      pictures('photos', 'PHOTOS', 4)),
  ],
  leftOut: [
    SYSTEM_MADE,
    ['Job details', ['COMPANY NAME', 'WORK NUMBER'], FILED],
    ['Job details', ['PERMIT TYPE'], 'Asked as one Yes or No for each type, so each can open its own part. The type "On-site rescue plan only" is the form On-Site Rescue Plan'],
  ],
};

const NUMBERS = must(
  text('phone_fire', 'EMERGENCY PHONE NUMBER - FIRE', { placeholder: PHONE }),
  text('phone_ambulance', 'EMERGENCY PHONE NUMBER - AMBULANCE', { placeholder: PHONE }),
  text('phone_rescue', 'EMERGENCY PHONE NUMBER - RESCUE', { placeholder: PHONE }),
  text('phone_customer_safety', 'EMERGENCY PHONE NUMBER - CUSTOMER SAFETY REP', { placeholder: PHONE }),
);

const HOT_WORK: ReadyForm = {
  code: 'SF-READY-PTW-HOT-WORK',
  edition: 1,
  title: 'Hot Work Permit',
  about: 'A permit for hot work alone: what is near, the fire watch, extinguishers and gas readings.',
  approved: false,
  layout: 'HOT WORK PERMIT',
  sections: [
    section('job', 'Job details',
      must(CONTACT),
      PLACE,
      must(
        time('job_start_time', 'JOB START TIME'),
        time('expiration_time', 'EXPIRATION TIME'),
        text('supervisor', 'NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER'),
      )),
    section('emergency', 'Emergency numbers', NUMBERS),
    section('hazards', 'Hot work on or near',
      must(
        yesNo('near_belts', 'BELTS, CONVEYORS & FEEDERS'),
        yesNo('near_tank_tops', 'TANK TOPS'),
        yesNo('near_cooling_towers', 'COOLING TOWERS'),
        yesNo('near_explosive_tanks', 'EXPLOSIVE STORAGE TANKS'),
        yesNo('near_combustibles', 'COMBUSTIBLES (OIL, GAS, GREASE, ETC.)'),
        yesNo('near_fuel', 'FUEL, OIL LPG STORAGE AREAS & PIPES'),
        yesNo('near_flotation_cells', 'FLOTATION CELLS'),
        yesNo('near_liquid_oxygen', 'LIQUID OXYGEN STORAGE AREAS & PIPES'),
        yesNo('near_reagents', 'REAGENT STORAGE AREAS & PIPES'),
        yesNo('near_rubber_lines', 'RUBBER LINE HOPPERS & PIPES'),
        yesNo('near_service_trucks', 'SERVICE TRUCKS'),
      )),
    section('checks', 'Checks before work',
      must(
        yesNo('isolations', 'HAVE ALL EQUIPMENT ISOLATIONS REQUIRED BEEN IDENTIFIED AND ISOLATED?'),
        yesNo('other_permits', 'HAVE OTHER PERMIT REQUIREMENTS BEEN IDENTIFIED AND COMPLETED (ENERGY CONTROL, CONFINED SPACE, ETC)?'),
        yesNo('people_told', 'HAVE YOU COMMUNICATED THE JOB UNDERTAKEN WITH THE PEOPLE AROUND YOUR WORK AREA?'),
        yesNo('combustibles_removed', 'HAVE YOU REMOVED OR PROTECTED ALL COMBUSTIBLE MATERIALS WITHIN 30FT OF THE WORK AREA?'),
        yesNo('equipment_protected', 'HAVE YOU PROVIDED PROTECTION FOR CONVEYORS, ELECTRICAL CABLES, LIQUID OR PNEUMATIC HOSES, INSTRUMENTS, ETC?'),
        yesNo('barriers', 'HAVE YOU INSTALLED ADEQUATE BARRIERS, BARRICADES, SCREENS, ETC TO PROTECT PEOPLE & EQUIPMENT?'),
        yesNo('signage', 'HAVE YOU INSTALLED ADEQUATE SIGNAGE?'),
        yesNo('ppe', 'DO ALL PERSONNEL HAVE ADEQUATE PPE FOR THE TASKS BEING PERFORMED?'),
        yesNo('phone_located', 'HAS THE NEAREST RADIO OR TELEPHONE BEEN LOCATED IN CASE OF EMERGENCY?'),
        yesNo('extinguisher_near', 'DO YOU HAVE ACCESS TO SUITABLE FIRE EXTINGUISHING EQUIPMENT WITHIN 2.5FT OF YOUR WORK SITE?'),
        yesNo('fire_watch', 'IS A COMPETENT FIRE WATCH REQUIRED TO ENSURE THE AREA IS SAFE WHILE WORK IS IN PROGRESS?'),
        yesNo('fire_watch_after', 'IS A COMPETENT FIRE WATCH REQUIRED FOR 30 MINUTES AFTER HOT WORK HAS BEEN COMPLETED?'),
        yesNo('electrical_hazards', 'HAVE ELECTRICAL HAZARDS BEEN IDENTIFIED?'),
      )),
    section('extinguishers', 'Fire extinguishers',
      lines('extinguisher', 1, [
        text('place', 'LOCATION'),
        text('serial', 'SERIAL #'),
        text('agent', 'AGENT', { placeholder: 'For example: ABC' }),
        text('brand', 'BRAND'),
        choice('size', 'SIZE', ['2.5#', '5#', '10#', '20#', '30#']),
        yesNo('in_date', '6 YR & HYDRO IN DATE?'),
        choice('condition', 'CONDITION', ['EXCELLENT', 'GOOD', 'FAIR', 'REQUIRES SERVICE']),
      ])),
    section('gas', 'Gas readings',
      lines('gas', 8, [
        ...must(time('time', 'TEST TIME'), text('o2', 'O2 (19.5% - 23.5%)', { placeholder: GAS })),
        text('lel', 'LEL (10% - 20%)', { placeholder: GAS }),
        ...must(text('h2s', 'H2S (0PPM - 10PPM)', { placeholder: GAS }), text('co', 'CO (35PPM - 200PPM)', { placeholder: GAS })),
        text('norm', 'NORM (<50 uR/Hr)', { placeholder: GAS }),
        text('benzene', 'BENZENE / C6H6 (0PPM - 1PPM)', { placeholder: GAS }),
      ], LIVE)),
    section('crew', 'Crew sign-off',
      lines('crew', 4, must(text('name', 'NAME'), time('time', 'TIME STAMP'), signature('signature', 'SIGNATURE')), LIVE)),
    section('end', 'End of the job',
      must(signature('technician_signature', 'TECHNICIAN SIGNATURE')),
      text('company_rep_name', 'COMPANY REP NAME'),
      signature('company_rep_signature', 'COMPANY REP SIGNATURE'),
      photo('pictures', 'PICTURES FOR REFERENCE')),
  ],
  leftOut: [
    ['Job details', ['COMPANY NAME', 'WORK NUMBER'], FILED],
    ['End of the job', ['TECHNICIAN NAME'], FILED],
  ],
};

const CONFINED_SPACE: ReadyForm = {
  code: 'SF-READY-PTW-CONFINED-SPACE',
  edition: 1,
  title: 'Confined Space Permit',
  about: 'A permit for one confined space alone: checks before entry, gas readings, entry log and crew.',
  approved: false,
  layout: 'CONFINED SPACE PERMIT',
  sections: [
    section('job', 'Job details',
      must(CONTACT),
      PLACE,
      must(
        text('purpose', 'PURPOSE OF ENTRY'),
        time('entry_start_time', 'ENTRY START TIME'),
        time('expiration_time', 'EXPIRATION TIME'),
        text('supervisor', 'NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER'),
        text('space_information', 'SPACE INFORMATION (TANK #)'),
      )),
    section('checks', 'Checks before entry',
      must(
        choice('pre_job_meeting', 'HAS PRE-JOB MEETING BEEN CONDUCTED?', DONE),
        choice('lock_out', 'LOCK OUT / DE-ENERGIZE / TEST', DONE),
        choice('lines_broken', 'LINE(S) BROKEN - CAPPED - BLANKED', DONE),
        choice('purge', 'PURGE - FLUSH & VENT', DONE),
        choice('ventilation', 'VENTILATION', DONE),
        choice('scba', 'SCBA(S)', DONE),
        choice('escape_equipment', 'EMERGENCY ESCAPE RETRIEVAL EQUIPMENT', DONE),
        choice('communication_devices', 'COMMUNICATION DEVICES', DONE),
        choice('atmosphere_monitors', 'ATMOSPHERE MONITORING DEVICE(S)', DONE),
        choice('secure_area', 'SECURE AREA (POST & FLAGS)', DONE),
        choice('resuscitator', 'RESUSCITATOR', DONE),
        choice('standby_personnel', 'STANDBY SAFETY PERSONNEL', DONE),
        choice('harness', 'FULL BODY HARNESS WITH "D" RING', DONE),
        choice('fire_extinguishers', 'FIRE EXTINGUISHERS', DONE),
        choice('lighting', 'LIGHTING (EXPLOSION PROOF)', DONE),
        choice('protective_clothing', 'PROTECTIVE CLOTHING', DONE),
        choice('respirators', 'RESPIRATOR(S) - AIR PURIFYING', DONE),
        choice('hot_work_permit', 'HOT WORK PERMIT', DONE),
        choice('hot_work_outside', 'CAN HOT WORK BE MOVED OUTSIDE?', [...YES_NO, 'NOT REQUIRED']),
      )),
    section('space', 'The space',
      must(
        choice('space_permit', 'PERMIT', ['REQUIRED', 'NOT REQUIRED']),
        choice('space_configuration', 'INTERNAL CONFIGURATION', ['OPEN', 'OBSTRUCTED']),
        choice('space_elevation', 'ELEVATION', ['NON-ELEVATED', 'ELEVATED']),
        choice('space_portal', 'PORTAL SIZE', ['UNRESTRICTED', 'RESTRICTED']),
        choice('space_access', 'SPACE ACCESS', ['HORIZONTAL', 'VERTICAL']),
      )),
    section('monitors', 'Gas monitors',
      must(text('monitor_1', '1. MAKE, MODEL & SERIAL NUMBER')),
      text('monitor_2', '2. MAKE, MODEL & SERIAL NUMBER'),
      must(number('outside_temperature', 'OUTSIDE TEMPERATURE', { placeholder: 'Degrees F' }))),
    section('gas', 'Gas readings',
      lines('gas', 7, [
        ...must(
          time('time', 'TESTING TIME'),
          text('o2', 'O2 (19.5% - 23.5%)', { placeholder: GAS }),
          text('lel', 'LEL (10%-20%)', { placeholder: GAS }),
          text('h2s', 'H2S (0PPM - 10PPM)', { placeholder: GAS }),
          text('co', 'CO (35PPM - 200PPM)', { placeholder: GAS }),
        ),
        text('norm', 'NORM (<50 uR/Hr)', { placeholder: GAS }),
        text('benzene', 'BENZENE (0PPM - 1PPM / 1PPM TWA)', { placeholder: GAS }),
      ], LIVE)),
    section('entry_log', 'Entry log',
      lines('entry', 5, [text('name', 'NAME'), time('in', 'ENTRY TIME'), time('out', 'EXIT TIME')])),
    section('crew', 'Crew sign-off',
      lines('crew', 5, must(
        text('name', 'NAME'),
        choice('duty', 'DUTY', ['ENTRANT', 'RESCUE', 'ATTENDANT', 'SUPERVISOR']),
        yesNo('training_valid', 'IS CONFINED SPACE TRAINING VALID?'),
        time('time', 'TIME STAMP'),
        signature('signature', 'SIGNATURE'),
      ), LIVE)),
    section('rescue', 'Rescue', must(text('rescue_procedures', 'RESCUE PROCEDURES'))),
    section('end', 'End of the job',
      must(signature('technician_signature', 'TECHNICIAN SIGNATURE'), signature('company_rep_signature', 'COMPANY REP SIGNATURE')),
      photo('pictures', 'PICTURES FOR REFERENCE'),
      text('comments', 'COMMENT SECTION')),
  ],
  leftOut: [
    ['Job details', ['COMPANY NAME', 'WORK NUMBER'], FILED],
    ['Emergency numbers', ['EMERGENCY PHONE NUMBER - FIRE', 'EMERGENCY PHONE NUMBER - AMBULANCE', 'EMERGENCY PHONE NUMBER - RESCUE', 'EMERGENCY PHONE NUMBER - CUSTOMER SAFETY REP', 'DEVON LOCATION ONLY'], 'Asked until February 2023; the client took them off this permit'],
  ],
};

const RESCUE_PLAN: ReadyForm = {
  code: 'SF-READY-PTW-RESCUE-PLAN',
  edition: 1,
  title: 'On-Site Rescue Plan',
  about: 'How people are brought out of a confined space, by whom and with what equipment.',
  approved: false,
  layout: 'ON-SITE RESCUE PLAN',
  sections: [
    section('job', 'Job details',
      must(CONTACT),
      text('location', 'LOCATION', { placeholder: OTHER_PLACE })),
    section('before', 'Before the job',
      must(
        choice('weather', 'WEATHER', ['HOT', 'COLD', 'WINDY', 'RAIN']),
        text('wind', 'WIND SPEED & DIRECTION'),
        several('work_permits', 'ARE WORK PERMITS REQUIRED? IF SO, WHICH ONES?', ['NO', 'CONFINED SPACE', 'HOT WORK', 'WORK AT HEIGHTS', 'ENERGY CONTROL']),
        yesNo('training_verified', 'HAS TRAINING ON TASK BEEN VERIFIED?'),
        check('verified_before_entry', [
          'PLEASE CHECK TO VERIFY THE FOLLOWING:',
          'PRIOR TO ENTRY AND / OR WORK IN THE CONFINED SPACE:',
          '1. THE ENTRY SUPERVISOR WILL ENSURE THAT THE ATTACHED "ON-SITE RESCUE PLAN" FOR THE SPACE HAS BEEN COMPLETED AND THAT',
          'ALL THE RESCUE EQUIPMENT IDENTIFIED IN THE PLAN IS AVAILABLE TO AFFECT A RESCUE IN THE CONFINED SPACE.',
          '2. THE ENTRY SUPERVISOR WILL ENSURE THAT AN ADEQUATE NUMBER OF APPROPRIATELY TRAINED PERSONS (AS DOCUMENTED BELOW)',
          'ARE AVAILABLE FOR IMMEDIATE IMPLEMENTATION OF THESE ON-SITE RESCUE PROCEDURES THAT APPLY TO THE CONFINED SPACE.',
          '3. THE ENTRY SUPERVISOR WILL REVIEW ALL EMERGENCY PROCEDURES, INCLUDING PROCEDURES RELATING TO EMERGENCIES OUTSIDE',
          'THE CONFINED SPACE WITH ALL ENTRANTS AND OTHER RELATED PERSONNEL.',
          '4. THE ATTENDANT ESTABLISHES COMMUNICATION WITH ALL WORKERS, USING THE MEANS DESCRIBED IN THE ON-SITE RESCUE PLAN.',
        ].join('\n')),
        check('verified_during_entry', [
          'PLEASE CHECK TO VERIFY THE FOLLOWING:',
          'ON ENTRY AND WHILE WORKING IN THE CONFINED SPACE:',
          '1. THE ATTENDANT WHO IS STATIONED OUTSIDE AND NEAR THE ENTRANCE TO THE CONFINED SPACE AS DESCRIBED IN THE ATTACHED "ON-SITE RESCUE PLAN" REMAINS IN CONSTANT COMMUNICATION WITH ALL WORKERS INSIDE THE CONFINED SPACE.',
          '2. THE ATTENDANT MUST BE NOTIFIED IMMEDIATELY IF AN ENTRANT RECOGNIZES: UNUSUAL ACTIONS OR BEHAVIORS, AN UNEXPECTED HAZARD, AN UNSAFE ACT OR DETECTS A CONDITION PROHIBITED BY THE PERMIT',
          '3. ENTRANTS MUST EXIT THE CONFINED SPACE AS QUICKLY AS POSSIBLE, WHEN: AN ORDER TO EVACUATE IS GIVEN BY THE ATTENDANT OR ENTRY SUPERVISOR, AN ENTRANT RECOGNIZES A SIGN OR SYMPTOM OF OVER-EXPOSURE, AN UNACCEPTABLE CONDITION ARISES OR AN EVACUATION ALARM IS ACTIVATED.',
        ].join('\n')),
        check('verified_rescue', [
          'PLEASE CHECK TO VERIFY THE FOLLOWING:',
          'IN THE EVENT OF A CONFINED SPACE RESCUE:',
          'THE ATTENDANT DOES NOT ENTER THE CONFINED SPACE BUT IMMEDIATELY SUMMONS A RESCUE RESPONSE FROM THE ON-SITE RESCUE TEAM, USING THE MEANS OF COMMUNICATION DESCRIBED IN THE ON-SITE RESCUE PLAN.',
        ].join('\n')),
      )),
    section('team', 'Rescue team',
      must(text('rescue_tech_1', 'RESCUE TECH #1 & LOCATION')),
      text('rescue_tech_2', 'RESCUE TECH #2 & LOCATION'),
      text('rescue_tech_3', 'RESCUE TECH #3 & LOCATION'),
      text('rescue_tech_4', 'RESCUE TECH #4 & LOCATION'),
      text('rescue_tech_5', 'RESCUE TECH #5 & LOCATION'),
      must(
        choice('attendant_to_rescue', 'ATTENDANT TO RESCUE PERSONNEL', ['AUDIBLE SIGNAL', 'PHONE']),
        choice('attendant_to_workers', 'ATTENDANT TO WORKERS', ['AUDIBLE SIGNAL', 'ROPE SIGNAL', 'PHONE']),
      )),
    section('plan', 'Rescue plan',
      must(
        choice('rescue_method', 'METHODS OF RESCUE', ['EXTERNAL', 'INTERNAL', 'HAULING SYSTEM REQUIRED', 'NONE OF THE ABOVE']),
        choice('anchorage', 'ANCHORAGE INFORMATION', ['STAIRWELL', 'SUPPORT COLUMN', 'SUPPORT STRUT', 'OTHER']),
        yesNo('pre_rigging', 'IS "PRE-RIGGING" REQUIRED?'),
        text('summary', 'SUMMARIZATION OF ON-SITE RESCUE PLAN'),
        several('equipment', 'RESCUE EQUIPMENT REQUIREMENTS', [
          'SAFETY LINES', 'BODY HARNESS', 'FIRE EXTINGUISHERS', 'HAULING SYSTEM', 'CARABINERS', 'PULLEYS', 'MAIN LINES', 'ANCHOR STRAPS', 'ASCENDERS', 'WRIST / ANKLE HARNESS',
        ]),
      ),
      number('equipment_quantity', 'PLEASE LIST THE QUANTITY OF EQUIPMENT USED FOR RESCUE'),
      text('additional_equipment', 'ADDITIONAL EQUIPMENT NEEDED'),
      must(text('space_description', 'DESCRIPTION OF SPACE'))),
    section('pictures', 'Pictures', photo('image_1', 'IMAGE 1'), photo('image_2', 'IMAGE 2'), photo('image_3', 'IMAGE 3'), photo('image_4', 'IMAGE 4')),
    section('crew', 'Crew sign-off',
      lines('crew', 6, must(text('name_company', 'NAME & COMPANY'), time('time', 'TIME STAMP'), signature('signature', 'SIGNATURE')), LIVE)),
    section('end', 'End of the job',
      must(signature('technician_1_signature', 'TECHNICIAN #1 SIGNATURE')),
      signature('technician_2_signature', 'TECHNICIAN #2 SIGNATURE'),
      signature('technician_3_signature', 'TECHNICIAN #3 SIGNATURE')),
  ],
  leftOut: [
    ['Job details', ['COMPANY NAME', 'WORK ORDER NUMBER'], FILED],
    ['Pictures', ['TECHNICIAN SIGNATURE'], 'Asked until October 2022; TECHNICIAN #1 SIGNATURE took its place'],
  ],
};

const CUSTOMER_OWNED: ReadyForm = {
  code: 'SF-READY-CUSTOMER-OWNED',
  edition: 1,
  title: 'Customer Owned Equipment Inspection',
  about: "The condition of the customer's own equipment, item by item, with pictures.",
  approved: true,
  sections: [
    section('company', 'Company information',
      must(CONTACT),
      text('location', 'LOCATION NAME OR EQUIPMENT INFORMATION', { placeholder: OTHER_PLACE })),
    section('equipment', 'Equipment description',
      lines('item', 12, [
        ...must(
          text('description', 'EQUIPMENT DESCRIPTION'),
          choice('condition', 'OVERALL CONDITION', ['GOOD', 'FAIR', 'REQUIRES REPAIR', 'REPAIRED', 'OUT OF SERVICE']),
        ),
        text('comments', 'ADDITIONAL COMMENTS'),
      ])),
    section('summary', 'Summary',
      must(signature('employee_signature', 'EMPLOYEE SIGNATURE')),
      pictures('pictures', 'PICTURES', 3)),
  ],
  leftOut: [SYSTEM_MADE, ['Company information', ['COMPANY NAME', 'WORK NUMBER'], FILED]],
};

const NOISE: ReadyForm = {
  code: 'SF-READY-NOISE',
  edition: 1,
  title: 'Noise Exposure Monitoring',
  about: 'Noise readings by place or machine, and where hearing protection is needed.',
  approved: true,
  sections: [
    section('company', 'Company information', must(CONTACT), PLACE),
    section('readings', 'Continuous monitoring results',
      lines('reading', 4, must(
        text('place', 'LOCATION / EQUIPMENT TYPE'),
        number('reading', 'READING (DBA)'),
        yesNo('hearing_protection', 'HEARING PROTECTION REQUIRED'),
      ))),
    section('summary', 'Summary', must(signature('technician_signature', 'TECHNICIAN SIGNATURE')), text('comments', 'COMMENTS')),
  ],
  leftOut: [SYSTEM_MADE, ['Company information', ['COMPANY NAME', 'WORK NUMBER'], FILED]],
};

const CALIBRATION: ReadyForm = {
  code: 'SF-READY-CALIBRATION',
  edition: 1,
  title: 'Calibration Report',
  about: 'Gas monitors tested on calibration gas: the bottle, its gas levels, and pass or fail for each monitor.',
  approved: true,
  sections: [
    section('company', 'Company information', CONTACT, text('rig_number', 'RIG NUMBER (IF APPLICABLE)')),
    section('cylinder', 'Gas cylinder information',
      must(text('lot_number', 'LOT NUMBER'), date('expiration_date', 'EXPIRATION DATE')),
      text('temperature', 'TEMPERATURE', { placeholder: 'Degrees F, or NA' })),
    section('levels', 'Gas levels',
      must(number('h2s', 'HYDROGEN SULFIDE'), number('methane', 'METHANE')),
      text('nitrogen', 'NITROGEN', { placeholder: 'For example: Balance' }),
      must(number('carbon_monoxide', 'CARBON MONOXIDE'), number('oxygen', 'OXYGEN'))),
    section('monitors', 'Serial number',
      lines('monitor', 4, [
        ...must(text('serial', 'SERIAL NUMBER'), text('brand', 'BRAND'), choice('result', 'PASS OR FAIL', ['PASS', 'FAIL'])),
        text('replaced', 'REPLACED', { placeholder: 'What was replaced' }),
      ])),
    section('summary', 'Summary',
      must(signature('technician_signature', 'TECHNICIAN SIGNATURE')),
      signature('customer_signature', 'CUSTOMER SIGNATURE'),
      text('comments', 'COMMENTS')),
  ],
  leftOut: [SYSTEM_MADE, ['Company information', ['COMPANY NAME', 'WORK ORDER NUMBER'], FILED]],
};

const RENTAL: ReadyForm = {
  code: 'SF-READY-RENTAL',
  edition: 1,
  title: 'Rental Equipment Report',
  about: 'Our rental equipment going out, coming back or inspected on the job, asset by asset, with pictures.',
  approved: true,
  sections: [
    section('company', 'Company information',
      text('location', 'LOCATION', { placeholder: OTHER_PLACE }),
      must(CONTACT, choice('task', 'TASK', ['INSPECTION', 'CHECK OUT', 'CHECK IN']))),
    section('assets', 'Asset number',
      lines('asset', 16, [
        ...must(text('number', 'ASSET NUMBER')),
        text('description', 'ASSET DESCRIPTION'),
        ...must(choice('condition', 'EQUIPMENT CONDITION', ['GOOD', 'DAMAGED', 'REPLACED'])),
        pictures('pictures', 'PICTURES OF EQUIPMENT', 4),
      ])),
    section('summary', 'Summary', text('notes', 'NOTES'), must(signature('technician_signature', 'TECHNICIAN SIGNATURE'))),
  ],
  leftOut: [SYSTEM_MADE, ['Company information', ['COMPANY NAME', 'WORK ORDER NUMBER'], FILED]],
};

const AIR_QUALITY: ReadyForm = {
  code: 'SF-READY-AIR-QUALITY',
  edition: 1,
  title: 'Gas Sampling & Monitoring Report',
  about: 'Gas readings through the day with a 4 gas meter, time by time.',
  approved: true,
  sections: [
    section('company', 'Company information',
      must(CONTACT),
      PLACE,
      must(
        several('equipment_type', 'DETECTION EQUIPMENT TYPE', ['BW MAX XT II', 'RAE TUBE PULLER', 'BENZENE METER']),
        text('equipment_serial', 'EQUIPMENT SERIAL NUMBER'),
        yesNo('equipment_calibrated', 'HAS YOUR EQUIPMENT BEEN INSPECTED & WITHIN CALIBRATION?'),
      )),
    section('readings', 'Continuous monitoring with BW MAX XT II',
      lines('gas', 12, [
        ...must(
          time('time', 'TESTING TIME'),
          text('o2', 'O2 (19.5% - 23.5%)', { placeholder: GAS }),
          text('lel', 'LEL (10%-20%)', { placeholder: GAS }),
          text('h2s', 'H2S (0PPM - 10PPM)', { placeholder: GAS }),
          text('co', 'CO (35PPM - 200PPM)', { placeholder: GAS }),
        ),
        photo('photo', 'LOCATION PHOTO'),
      ])),
    section('summary', 'Summary', text('comments', 'COMMENTS'), must(signature('technician_signature', 'TECHNICIAN SIGNATURE'))),
  ],
  leftOut: [SYSTEM_MADE, ['Company information', ['WORK NUMBER', 'COMPANY NAME'], FILED]],
};

const safe = (id: string, label: string) => choice(id, label, ['SAFE', 'AT-RISK']);
const BBS: ReadyForm = {
  code: 'SF-READY-BBS',
  edition: 1,
  title: 'BBS Stop Card',
  about: 'What was seen at the work: 21 points, each safe or at risk, and the kind of observation.',
  approved: true,
  sections: [
    section('site', 'Job site information',
      text('location', 'LOCATION', { placeholder: OTHER_PLACE }),
      must(
        text('job_type', 'JOB TYPE', { placeholder: 'For example: maintenance' }),
        choice('observation_type', 'TYPE OF OBSERVATION', ['OBSERVATION', 'COACHING', 'STOP WORK', 'FOLLOW UP']),
      )),
    section('scorecard', 'Scorecard',
      safe('work_permit', 'WORK PERMIT / JSA'),
      safe('trained_on_task', 'TRAINED ON TASK'),
      safe('trained_on_bbs', 'TRAINED ON BBS'),
      safe('eye_head', 'EYE / HEAD'),
      safe('proper_ppe', 'PROPER PPE'),
      safe('proper_position', 'PROPER POSITION'),
      safe('smaller_loads', 'SMALLER LOADS'),
      safe('no_twisting', "DON'T TWIST BODY"),
      safe('close_to_item', 'GET CLOSE TO ITEM'),
      safe('aware_of_hazards', 'AWARE OF HAZARDS'),
      safe('prompt_clean_up', 'PROMPT CLEAN UP'),
      safe('equipment', 'EQUIPMENT'),
      safe('chemicals', 'CHEMICALS'),
      safe('adjacent_work', 'ADJACENT WORK'),
      safe('tools_safe', 'TOOLS ARE SAFE'),
      safe('lock_out', 'LOCK OUT / TAG OUT'),
      safe('fall_hazards', 'FALL HAZARDS'),
      safe('ask_for_help', 'ASK FOR HELP'),
      safe('not_rushing', 'NOT RUSHING'),
      safe('housekeeping', 'HOUSEKEEPING'),
      safe('tripping_hazards', 'TRIPPING HAZARDS')),
    section('acknowledgement', 'Employee acknowledgement',
      must(signature('employee_signature', 'EMPLOYEE SIGNATURE')),
      text('comments', 'COMMENTS'),
      photo('picture', 'PICTURE')),
  ],
  leftOut: [SYSTEM_MADE, ['Job site information', ['COMPANY NAME'], FILED]],
};

const INCIDENT: ReadyForm = {
  code: 'SF-READY-INCIDENT',
  edition: 1,
  title: 'Incident Investigation Report',
  about: 'What happened, who and what was involved, the root cause, and what is done so it does not happen again.',
  approved: true,
  sections: [
    section('incident', 'Incident information',
      must(
        date('report_date', 'REPORT DATE'),
        choice('incident_type', 'INCIDENT TYPE', [
          'PROPERTY DAMAGE / THEFT', 'EMPLOYEE INJURY / ILLNESS', 'THIRD PARTY / SUBCONTRACTOR INJURY', 'MOTOR VEHICLE ACCIDENT', 'ENVIRONMENTAL',
        ]),
      ),
      position('incident_location', 'INCIDENT LOCATION')),
    section('general', 'General information',
      several('weather', 'WEATHER CONDITIONS', ['SUNNY', 'HOT', 'WINDY', 'COLD', 'RAINING', 'SNOWING']),
      must(
        yesNo('supervisor_informed', 'WAS THE SUPERVISOR INFORMED IMMEDIATELY?'),
        yesNo('emergency_services', 'WERE EMERGENCY SERVICES CONTACTED?'),
      ),
      when('emergency_services', 'YES', must(yesNo('ambulance', 'IF YES, WAS AN AMBULANCE DISPATCHED?'))),
      must(yesNo('hospital', 'WAS THE EMPLOYEE TAKEN TO THE HOSPITAL?')),
      text('equipment_involved', 'LIST ANY EQUIPMENT INVOLVED'),
      several('body_parts', 'WHICH BODY PARTS WERE INJURED', ['NOT APPLICABLE', 'HEAD', 'CHEST', 'BACK', 'ARM', 'HAND', 'LEG', 'FOOT']),
      text('root_cause', 'LIST THE ROOT CAUSE OF THE ACCIDENT / INCIDENT'),
      text('witnesses', 'NAMES OF WITNESSES'),
      text('actions', 'ACTIONS RECOMMENDED OR TO BE TAKEN TO PREVENT RECURRENCE')),
    section('pictures', 'Pictures of damage',
      pictures('pictures', 'PICTURES', 6)),
    section('signatures', 'Signatures',
      must(text('investigator_name', 'INVESTIGATOR NAME'), signature('investigator_signature', 'INVESTIGATOR SIGNATURE')),
      text('supervisor_name', 'SUPERVISOR NAME'),
      signature('supervisor_signature', 'SUPERVISOR SIGNATURE')),
  ],
  leftOut: [SYSTEM_MADE, ['Incident information', ['CLIENT NAME (IF APPLICABLE)'], FILED]],
};

const AGENTS = ['ABC', 'BC', 'CO2', 'PK', 'K', 'HALON'];
const SIZES = ['2.5#', '5#', '10#', '20#', '30#', '150#'];
const YEAR = 'Year, or month and year';
const BREATHING_AIR = 'breathing_air';
/** Equipment of a rig: a line for each, with its state and up to two pictures. */
const equipment = (count: number, group: string) =>
  lines(group, count, [
    ...must(text('description', 'EQUIPMENT DESCRIPTION')),
    text('serial', 'SERIAL # (IF APPLICABLE)'),
    text('expiration', 'EXPIRATION DATE (IF APPLICABLE)', { placeholder: 'Month and year, or NA' }),
    ...must(choice('condition', 'OVERALL CONDITION', ['GOOD', 'FAIR', 'REQUIRES REPAIR', 'REPAIRED', 'OUT OF SERVICE'])),
    pictures('pictures', 'PICTURES', 2),
  ]);

const RIG_INSPECTION: ReadyForm = {
  code: 'SF-READY-RIG-INSPECTION',
  edition: 1,
  title: 'Axis Rig Inspection',
  about: 'The fire extinguishers, gas monitors, safety equipment and breathing air of a rig, with pictures.',
  approved: true,
  sections: [
    section('company', 'Company information',
      must(CONTACT),
      photo('location_sign', 'LOCATION SIGN'),
      must(
        text('job_number', 'JOB #:'),
        date('inspection_date', 'INSPECTION DATE'),
        text('rig_number', 'RIG #'),
        text('operator_location', 'OPERATOR & LOCATION NAME'),
      )),
    section('extinguishers', 'Fire extinguisher inspection',
      lines('extinguisher', 6, [
        ...must(
          text('serial', 'SERIAL NUMBER'),
          choice('agent', 'AGENT', AGENTS),
          text('brand', 'BRAND'),
          choice('size', 'SIZE', SIZES),
          text('manufactured', 'MANF DATE', { placeholder: 'Year' }),
          text('annual_due', 'ANNUAL DUE DATE', { placeholder: 'Month and year' }),
          text('six_year', '6 YR DATE', { placeholder: 'Year' }),
          text('hydro', 'HYDRO DATE', { placeholder: 'Year' }),
          choice('condition', 'CONDITION', ['GOOD', 'FAIR', 'REPAIRED', 'REQUIRES SERVICE', 'OUT OF SERVICE']),
        ),
        photo('gauge', 'GAUGE'),
        photo('tag', 'TAG / INSPECTION'),
      ])),
    section('monitors', 'Monitor inspection',
      // Not every rig has monitors.
      lines('monitor', 9, [
        text('serial', 'SERIAL NUMBER'),
        ...must(text('brand', 'BRAND'), choice('result', 'PASS / FAIL / REPAIR', ['PASS', 'FAIL', 'REPAIR'])),
        photo('front', 'FRONT'),
        photo('back', 'BACK'),
      ], { first: false })),
    section('equipment', 'Equipment description', equipment(5, 'item')),
    section('breathing', 'Breathing air equipment inspection',
      must(yesNo(BREATHING_AIR, 'IS THERE BREATHING AIR EQUIPMENT ON THIS RIG')),
      when(BREATHING_AIR, 'YES', equipment(4, 'breathing'))),
    section('summary', 'Summary',
      text('comments', 'ADDITIONAL COMMENTS'),
      must(signature('technician_signature', 'TECHNICIAN SIGNATURE'))),
  ],
  leftOut: [
    SYSTEM_MADE,
    ['Company information', ['WORK NUMBER'], FILED],
    ['Summary', ['APPROVED BY:'], 'The office approves the form after it is filed, and the app keeps who did'],
  ],
};

const EXTINGUISHER: ReadyForm = {
  code: 'SF-READY-EXTINGUISHER',
  edition: 1,
  title: 'Fire Extinguisher Inspection',
  about: 'Every fire extinguisher on a site: its dates, its condition and the service it got.',
  approved: true,
  sections: [
    section('company', 'Company information', must(CONTACT), PLACE),
    section('extinguishers', 'Fire extinguisher inspection',
      lines('extinguisher', 30, [
        ...must(
          text('place', 'LOCATION'),
          text('serial', 'SERIAL NUMBER'),
          choice('agent', 'AGENT', AGENTS),
          text('brand', 'BRAND'),
          choice('size', 'SIZE', SIZES),
          text('six_year', '6 YR DATE', { placeholder: YEAR }),
          text('hydro', 'HYDRO DATE', { placeholder: YEAR }),
          choice('condition', 'CONDITION', ['GOOD', 'FAIR', 'REPAIRED', 'REQUIRES SERVICE', 'OUT OF SERVICE']),
          choice('service', 'SERVICE PERFORMED', ['MONTHLY', 'ANNUAL', '6 YEAR', 'RECHARGE', 'REPAIR', 'NEW', 'OUT OF SERVICE', 'OTHER']),
        ),
        text('comments', 'COMMENTS'),
      ])),
    section('summary', 'Summary', text('comments', 'COMMENTS'), must(signature('employee_signature', 'EMPLOYEE SIGNATURE'))),
  ],
  leftOut: [SYSTEM_MADE, ['Company information', ['COMPANY NAME', 'WORK NUMBER'], FILED]],
};

/** In the order the chooser shows them: what a job needs most often first. */
export const READY_FORMS: ReadyForm[] = [
  JSA, PTW, AIR_QUALITY, NOISE, BBS, INCIDENT, EXTINGUISHER, CUSTOMER_OWNED, RIG_INSPECTION, CALIBRATION, RENTAL,
  HOT_WORK, CONFINED_SPACE, RESCUE_PLAN,
];
