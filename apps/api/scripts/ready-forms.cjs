/**
 * Five safety forms ready to publish, made from the questions of the client's own GoCanvas forms (data/form-layouts.json.gz),
 * in the client's words and order. add-ready-forms.cjs puts them in the database once, as drafts; from then on the
 * database holds the form and this file no longer matters to it.
 *
 * - Choices are the answers the client's forms really have. No name, phone number, customer or place is in this file.
 * - `required`: at least 98 of 100 of the client's forms that asked it have an answer. Never a picture, and never what is
 *   only known after the work (exit times, the end of the job), because a form is filed once, often before the work.
 * - The phone has no repeating lines, so a group has a fixed number of them: field `crew__2__name`, question "2. NAME".
 *   About nine in ten of the client's forms fit; only the first line can be required. The form viewer makes a table of
 *   them again (form-view appFormBody).
 * - Labels stay in capitals: form-checks and safety-questions know the client's questions by them.
 * - `leftOut`: every question of the client's form that is not asked, with the reason (ready-forms.spec.ts checks that
 *   none is missing).
 */

/** Typing mistakes on the client's forms, put right here. */
const SPELLING = [
  ['PER-JOB', 'PRE-JOB'], ['ADQUATE', 'ADEQUATE'], ['ADDITONAL', 'ADDITIONAL'], ['PNUMATIC', 'PNEUMATIC'], ['REFERANCE', 'REFERENCE'],
  ['RETRIVAL', 'RETRIEVAL'], ['RESUSITATOR', 'RESUSCITATOR'], ['TECHNICAN', 'TECHNICIAN'], ['METHODS OR RESCUE', 'METHODS OF RESCUE'],
  ['STATIONSED', 'STATIONED'], ['AVACUATION', 'EVACUATION'], ['PERMITED', 'PERMITTED'], ['ADDITIONAL HAZARD THAT NEED', 'ADDITIONAL HAZARDS THAT NEED'],
];
const spelled = (label) => SPELLING.reduce((text, [wrong, right]) => text.replaceAll(wrong, right), label.trim());

const YES_NO = ['YES', 'NO'];
const DONE = ['COMPLETED', 'NOT REQUIRED'];
const GAS = 'Number, OL or NA';
const PHONE = 'Phone number';
const OTHER_PLACE = "Only when it is not the job's own location";

const field = (type) => (id, label, more = {}) => ({ id, type, label, ...more });
const text = field('TEXT');
const number = field('NUMBER');
const time = field('TIME');
const date = field('DATE');
const gps = field('GPS');
const photo = field('PHOTO');
const signature = field('SIGNATURE');
/** A statement to agree with: yes or no. */
const check = field('CHECKBOX');
const choice = (id, label, options, more) => ({ id, type: 'SINGLE_CHOICE', label, options, ...more });
const several = (id, label, options, more) => ({ id, type: 'MULTIPLE_CHOICES', label, options, ...more });
const yesNo = (id, label, more) => choice(id, label, YES_NO, more);

const must = (...fields) => fields.map((one) => ({ ...one, required: true }));
const when = (id, equals, fields) => fields.map((one) => ({ ...one, visibleWhen: { field: id, equals } }));
/** `count` lines of the same questions. What is required is required on the first line only. */
const lines = (group, count, fields) =>
  Array.from({ length: count }, (_, at) =>
    fields.map(({ required, ...one }) => ({
      ...one,
      id: `${group}__${at + 1}__${one.id}`,
      label: count > 1 ? `${at + 1}. ${one.label}` : one.label,
      ...(required && at === 0 ? { required: true } : {}),
    })),
  ).flat();
const section = (id, title, ...fields) => ({ id, title, fields: fields.flat() });

const FILED = 'The app keeps the customer, the job, the date and the technician with every form';
const PLACE = text('location', 'LOCATION NAME / WELL NUMBER / RIG #', { placeholder: OTHER_PLACE });

const JSA = {
  code: 'SF-READY-JSA',
  title: 'Job Safety Analysis',
  layout: 'JOB SAFETY ANALYSIS',
  sections: [
    section('job', 'Job details',
      text('contact', 'CONTACT NAME & PHONE NUMBER'),
      PLACE,
      must(
        text('job_description', 'JOB DESCRIPTION'),
        time('job_start_time', 'JOB START TIME'),
        text('supervisor', 'NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER'),
        text('company_hse_rep', 'COMPANY HSE REP'),
      )),
    section('emergency', 'Emergency information',
      must(
        text('phone_non_emergency', 'NON-EMERGENCY PHONE NUMBERS', { placeholder: PHONE }),
        text('phone_police', 'POLICE', { placeholder: PHONE }),
        text('phone_fire', 'FIRE', { placeholder: PHONE }),
        text('phone_ems', 'EMS', { placeholder: PHONE }),
        text('nearest_hospital', 'NEAREST HOSPITAL & PHONE NUMBER'),
      ),
      photo('muster_point', 'MUSTER POINT (TAKE SCREENSHOT OF LOCATION FROM MAPS & MARK)'),
      must(text('emergency_procedures', 'EMERGENCY RESPONSE PROCEDURES'))),
    section('other_hazards', 'Other hazards',
      must(
        yesNo('other_hazards', 'ARE THERE ANY OTHER ADDITIONAL HAZARDS THAT NEED TO BE ADDRESSED?'),
        several('hazards', 'CHECK ALL THAT APPLY:', [
          'NONE', 'MOVING OBJECTS', 'HAZARDOUS SUBSTANCES', 'NOISE & VIBRATION', 'STORED ENERGY', 'LIGHTING & VISIBILITY', 'SIMOPS', 'THERMAL ENERGY', 'RADIATION',
        ]),
      )),
    section('checks', 'Checks before work',
      must(
        yesNo('work_area_walked', 'HAVE YOU WALKED YOUR WORK AREA?'),
        yesNo('live_systems', 'ARE YOU WORKING AROUND LIVE SYSTEMS?'),
        yesNo('crew_trained', 'ARE ALL EMPLOYEES/CREW MEMBERS TRAINED ON THE TASK TO BE COMPLETED?'),
        yesNo('sds_review', 'IS AN SDS REVIEW NECESSARY FOR THIS TASK?'),
        yesNo('air_monitoring', 'IS AIR MONITORING REQUIRED?'),
        yesNo('more_permits', 'ARE ANY ADDITIONAL WORK PERMITS REQUIRED FOR THIS TASK?'),
        yesNo('evacuation_routes', 'ARE ALL PERSONNEL ON LOCATION AWARE OF THE EVACUATION ROUTES?'),
        yesNo('ppe_worn', 'ARE ALL PERSONNEL WEARING THE PPE REQUIRED FOR THIS TASK?'),
        yesNo('tools_available', 'ARE THE REQUIRED TOOLS AND MATERIALS AVAILABLE?'),
        yesNo('tools_inspected', 'HAVE ALL TOOLS / EQUIPMENT BEEN INSPECTED BEFORE USED?'),
        yesNo('confined_space', 'DOES THE TASK INVOLVE A CONFINED SPACE?'),
        yesNo('emergency_equipment', 'HAS EMERGENCY EQUIPMENT SUCH AS FIRE EXTINGUISHERS, EYE WASH STATIONS, SAFETY SHOWERS, AND PHONES BEEN LOCATED?'),
        yesNo('congested_area', 'IF THE WORK AREA IS CONGESTED, HAS THE WORK PLAN BEEN COORDINATED WITH OTHER CRAFTS?'),
        yesNo('training_cards', 'DOES THE CREW HAVE ALL REQUIRED TRAINING CARDS? (H2S, FIT TEST, CONFINED SPACE ENTRY, ETC)?'),
      )),
    section('ppe', 'Protective equipment',
      must(several('required_ppe', 'SELECT THE REQUIRED PPE', [
        'HEAD PROTECTION', 'STEEL TOED BOOTS', 'H2S MONITOR', 'FR CLOTHING', 'EYE PROTECTION', 'GLOVES', 'RESPIRATORY PROTECTION', 'HEARING PROTECTION', 'CHEMICAL PROTECTION',
      ]))),
    section('language', 'Language',
      must(yesNo('language_barrier', 'IS THERE A LANGUAGE BARRIER BETWEEN ON-SITE SAFETY & CREW?')),
      when('language_barrier', 'YES', [text('translator_name', 'NAME OF CREW MEMBER TRANSLATING'), signature('translator_signature', 'SIGNATURE OF TRANSLATOR')])),
    section('crew', 'Crew sign-off',
      lines('crew', 10, [
        ...must(text('name', 'NAME'), text('company_position', 'COMPANY & POSITION'), yesNo('training_valid', 'IS TRAINING VALID?'), time('time', 'TIME STAMP'), signature('signature', 'SIGNATURE')),
        photo('training_photo', 'TRAINING VERIFICATION'),
      ])),
    section('steps', 'Job steps',
      lines('step', 5, must(text('job_step', 'JOB STEP'), text('hazard', 'HAZARD'), text('mitigation', 'MITIGATION')))),
    section('equipment', 'Equipment checks',
      must(
        yesNo('gas_monitor_calibrated', 'IS YOUR 4 GAS IN CALIBRATION?'),
        text('calibration_due', 'CALIBRATION DUE DATE', { placeholder: 'Date, or NA' }),
        yesNo('equipment_inspected', 'HAVE YOU COMPLETED YOUR EQUIPMENT INSPECTION?'),
      ),
      when('equipment_inspected', 'NO', [text('not_inspected_reason', 'STOP - PLEASE EXPLAIN WHY YOU HAVE NOT COMPLETED AN EQUIPMENT INSPECTION')]),
      when('equipment_inspected', 'YES', must(text('inspection_report', 'WHAT IS THE DOCUMENTATION ID NUMBER OF THE SUBMITTED REPORT?')))),
    section('end', 'End of the job',
      must(signature('technician_signature', 'TECHNICIAN SIGNATURE')),
      time('job_end_time', 'JOB END TIME'),
      text('comments', 'COMMENTS'),
      photo('pictures', 'PICTURES FOR REFERENCE')),
  ],
  leftOut: [
    ['Job details', ['COMPANY NAME', 'WORK NUMBER', 'WORK ORDER NUMBER'], FILED],
    ['Job details', ['COORDINATES'], 'The app sends where the phone was with the form'],
    ['Job details', ['JOB STOP TIME'], 'Asked until 2022; JOB END TIME took its place'],
    ['Job details', ['DOC #S FOR ADDITIONAL DOCUMENTATION (ASSET INSPECTION, MONITOR REPORT, CONFINED SPACE PERMIT, HOT WORK PERMIT, ETC) ... IF REPORTS ARE NOT REQUIRED, PUT "N/A"'], 'Asked from February to August 2023 only'],
    ['Life-saving rule steps', Array.from({ length: 13 }, (_, at) => `LSR STEP ${at + 1}`), "The client's files do not say what the 13 steps are"],
    ['Extra job steps', ['HIGH POTENTIAL CONSEQUENCES TASK STEP', 'POTENTIAL HAZARDS & CONSEQUENCES', 'MITIGATION / SAFEGUARDS / ACTIONS', 'STATUS'], 'The same three questions as Job steps, for a step the 13 LSR steps do not cover'],
    ['Job steps', ['STATUS'], "The client's files do not hold its answers or choices"],
    ['Rescue', ['RESCUE PROCEDURES'], 'Asked until May 2022; it is on the permits and the rescue plan'],
    ['End of the job', ['COMPANY REP SIGNATURE'], 'Asked until May 2022'],
  ],
};

const CONFINED = 'type_confined_space';
const HOT = 'type_hot_work';
const LOTO = 'type_loto';
const PTW = {
  code: 'SF-READY-PTW',
  title: 'General Permit to Work',
  layout: 'PERMIT TO WORK',
  sections: [
    section('job', 'Job details',
      must(text('contact', 'CONTACT NAME & PHONE NUMBER')),
      PLACE,
      must(
        // One permit can be of several types, and the phone shows a part of the form by one answer.
        yesNo(CONFINED, 'PERMIT TYPE: CONFINED SPACE PERMIT'),
        yesNo(HOT, 'PERMIT TYPE: HOT WORK PERMIT'),
        yesNo(LOTO, 'PERMIT TYPE: LOTO PERMIT (ENERGY CONTROL)'),
        text('supervisor', 'NAME OF SUPERVISOR ON SITE IN CHARGE OF CREW'),
        text('job_description', 'PURPOSE OF PERMIT (JOB DESCRIPTION)'),
        time('start_time', 'START TIME'),
        time('expiration_time', 'EXPIRATION TIME'),
      )),
    section('briefing', 'Briefing and communication',
      must(
        yesNo('pre_job_meeting', 'HAS PRE-JOB MEETING BEEN CONDUCTED?'),
        text('jsa_number', 'JSA DOCUMENT #'),
        check('procedures_understood', 'I HAVE COMMUNICATED WITH THE CREW AND THEY UNDERSTAND ALL PROCEDURES ARE TO BE FOLLOWED AND COMPLETED PRIOR TO ANY SERVICE OR MAINTENANCE WORK AND / OR BEFORE ANY AREA WHERE PERMITTED WORK POSES A HAZARD TO THE EMPLOYEE. FAILURE TO FOLLOW PROCEDURE MAY RESULT IN DISCIPLINARY ACTION UP TO AND INCLUDING BEING REMOVED FROM THE JOB SITE.'),
        yesNo('communication_method', 'HAVE YOU ESTABLISHED A COMMUNICATION METHOD ON LOCATION WHILE WORK IS BEING PERFORMED?'),
        text('how_communicate', 'HOW WILL YOU AND THE CREW COMMUNICATE?', { placeholder: 'For example: audible signal' }),
        several('weather', 'WHAT IS THE WEATHER CONDITION?', ['SUNNY', 'HOT', 'WINDY', 'COLD', 'RAINING', 'SNOWING']),
      )),
    section('gas', 'Gas readings',
      lines('gas', 8, must(
        text('place', 'SAMPLE LOCATION'),
        time('time', 'TESTING TIME'),
        text('o2', 'O2 (19.5% - 23.5%)', { placeholder: GAS }),
        text('lel', 'LEL (10%-20%)', { placeholder: GAS }),
        text('h2s', 'H2S (0PPM - 10PPM)', { placeholder: GAS }),
        text('co', 'CO (35PPM - 200PPM)', { placeholder: GAS }),
        text('norm', 'NORM (<50 uR/Hr)', { placeholder: GAS }),
        text('benzene', 'BENZENE (0PPM - 1PPM / 1PPM TWA)', { placeholder: GAS }),
      ))),
    section('monitors', 'Gas monitors',
      lines('monitor', 2, [
        ...must(text('make_model', 'MAKE & MODEL'), text('serial', 'SERIAL NUMBER'), text('calibrated', 'LAST CALIBRATION DATE')),
        photo('photo', 'EQUIPMENT PHOTO'),
      ])),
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
        text('space_information', 'PROVIDE INFORMATION ON THE SPACE BEING ENTERED. TANK SERIAL #'),
        choice('space_permit', 'PERMIT TYPE', ['PERMIT REQUIRED', 'NON-PERMIT REQUIRED']),
        choice('space_configuration', 'INTERNAL CONFIGURATION', ['OPEN', 'OBSTRUCTED']),
        choice('space_elevation', 'ELEVATION', ['NON-ELEVATED', 'ELEVATED']),
        choice('space_portal', 'PORTAL SIZE', ['NON-RESTRICTED', 'RESTRICTED']),
        choice('space_access', 'SPACE ACCESS', ['HORIZONTAL', 'VERTICAL']),
        choice('space_lines', 'LINE(S) BROKEN - CAPPED - BLANKED', DONE),
        choice('space_purge', 'PURGE - FLUSH & VENT', DONE),
        choice('space_ventilation', 'VENTILATION', DONE),
        choice('space_secured', 'SECURED AREA', DONE),
      ))),
    section('rescue', 'Rescue plan',
      when(CONFINED, 'YES', [
        ...must(choice('rescue_method', 'METHODS OF RESCUE', ['EXTERNAL', 'INTERNAL', 'ANCHOR OVERHEAD', 'HAULING SYSTEM REQUIRED', 'NONE OF THESE'])),
        choice('rescue_anchorage', 'ANCHORAGE INFORMATION', ['BEAM', 'STAIRWELL', 'SUPPORT COLUMN', 'SUPPORT STRUT', 'OTHER']),
        ...must(
          yesNo('rescue_pre_rigging', 'IS PRE-RIGGING REQUIRED?'),
          text('rescue_summary', 'SUMMARIZATION OF ON-SITE RESCUE PLAN'),
          several('rescue_equipment', 'RESCUE EQUIPMENT REQUIRED', [
            'BODY HARNESS', 'SAFETY LINES', 'HAULING SYSTEM', 'SHOCK ABSORBERS', 'ANCHOR STRAPS', 'PULLEYS', 'CARABINERS', 'ASCENDERS', 'WEBBING',
          ]),
        ),
      ])),
    section('entry_log', 'Entry log',
      when(CONFINED, 'YES', lines('entry', 6, [text('name', 'NAME OF ENTRANT'), time('in', 'ENTRY TIME'), time('out', 'EXIT TIME')]))),
    section('crew', 'Crew sign-off',
      lines('crew', 5, [
        ...must(
          text('name_company', 'NAME & COMPANY'),
          choice('duty', 'DUTY', ['RESCUE', 'ENTRANT', 'ATTENDANT', 'FIRE WATCH', 'CREW MEMBER', 'SUPERVISOR', 'HSE', 'COMPANY REP']),
          time('time', 'TIME STAMP'),
          signature('signature', 'SIGNATURE'),
        ),
        photo('training_photo', 'TRAINING VERIFICATION'),
      ])),
    section('breathing', 'Breathing equipment',
      lines('breathing', 3, [text('asset', 'ASSET NUMBER'), choice('condition', 'CONDITION', ['EXCELLENT', 'GOOD', 'FAIR', 'REQUIRES SERVICE']), photo('photo', 'EQUIPMENT PHOTO')])),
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
      photo('photo_1', 'PHOTO #1'),
      photo('photo_2', 'PHOTO #2'),
      photo('photo_3', 'PHOTO #3'),
      photo('photo_4', 'PHOTO #4')),
  ],
  leftOut: [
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

const HOT_WORK = {
  code: 'SF-READY-PTW-HOT-WORK',
  title: 'Hot Work Permit',
  layout: 'HOT WORK PERMIT',
  sections: [
    section('job', 'Job details',
      must(text('contact', 'CONTACT NAME & PHONE NUMBER')),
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
      ])),
    section('crew', 'Crew sign-off',
      lines('crew', 4, must(text('name', 'NAME'), time('time', 'TIME STAMP'), signature('signature', 'SIGNATURE')))),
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

const CONFINED_SPACE = {
  code: 'SF-READY-PTW-CONFINED-SPACE',
  title: 'Confined Space Permit',
  layout: 'CONFINED SPACE PERMIT',
  sections: [
    section('job', 'Job details',
      must(text('contact', 'CONTACT NAME & PHONE NUMBER')),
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
      ])),
    section('entry_log', 'Entry log',
      lines('entry', 5, [text('name', 'NAME'), time('in', 'ENTRY TIME'), time('out', 'EXIT TIME')])),
    section('crew', 'Crew sign-off',
      lines('crew', 5, must(
        text('name', 'NAME'),
        choice('duty', 'DUTY', ['ENTRANT', 'RESCUE', 'ATTENDANT', 'SUPERVISOR']),
        yesNo('training_valid', 'IS CONFINED SPACE TRAINING VALID?'),
        time('time', 'TIME STAMP'),
        signature('signature', 'SIGNATURE'),
      ))),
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

const RESCUE_PLAN = {
  code: 'SF-READY-PTW-RESCUE-PLAN',
  title: 'On-Site Rescue Plan',
  layout: 'ON-SITE RESCUE PLAN',
  sections: [
    section('job', 'Job details',
      must(text('contact', 'CONTACT NAME & PHONE NUMBER')),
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
      lines('crew', 6, must(text('name_company', 'NAME & COMPANY'), time('time', 'TIME STAMP'), signature('signature', 'SIGNATURE')))),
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

const READY_FORMS = [JSA, PTW, HOT_WORK, CONFINED_SPACE, RESCUE_PLAN];

module.exports = { READY_FORMS, spelled, fields: { text, number, time, date, gps, photo, signature, choice, several, yesNo, must, when, section } };
