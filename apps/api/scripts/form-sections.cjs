/**
 * What the client's export does not say about their forms, used by build-form-layouts.cjs. The export keeps the questions
 * and their order, but no section titles: these are OUR titles, until the client sends blank copies of the forms.
 *
 * sections  [title, first question, options]: a section runs to the next one, in the form's own order.
 *           safety: a question left blank here is shown as not answered, never folded away.
 *           when: the section is only for forms with this answer, so a blank one matters there and nowhere else. "A|B": either one.
 * groups    the client's name of a repeating group -> [title, options]; first: the columns that say what a row is.
 * labels    the key an older permit stores an answer under -> its question, where the two do not match by themselves.
 * shown     question -> what to call it, where the export only says "STATUS.4".
 * kinds     question -> kind of answer, where the client's own list has it wrong.
 * notLoaded questions the technician answered, left out when the answers were packed (pack-supplement.cjs JSA_DROP_FIELDS).
 * inHeader  answered at the top of the page (the job, the status), so never listed as missing.
 * askedWhen a follow-up question -> the question and the answer that bring it up.
 */
const safety = true;
const JOB = ['Job details', 'COMPANY NAME'];
const NUMBERS = ['Emergency numbers', 'EMERGENCY PHONE NUMBER - FIRE', { safety }];

const HOT = ['PERMIT TYPE', 'HOT WORK PERMIT'];
const CONFINED = ['PERMIT TYPE', 'CONFINED SPACE PERMIT'];
const RESCUE = ['PERMIT TYPE', 'CONFINED SPACE PERMIT|RESCUE PLAN'];

const LANGUAGE = ['IS THERE A LANGUAGE BARRIER BETWEEN ON-SITE SAFETY & CREW?', 'YES'];
const INSPECTED = 'HAVE YOU COMPLETED YOUR EQUIPMENT INSPECTION?';
const JSA = {
  sections: [
    JOB,
    ['Emergency information', 'NON-EMERGENCY PHONE NUMBERS', { safety }],
    ['Life-saving rule steps', 'STATUS.0', { safety }],
    ['Other hazards', 'ARE THERE ANY OTHER ADDITIONAL HAZARD THAT NEED TO BE ADDRESSED?', { safety }],
    ['Checks before work', 'HAVE YOU WALKED YOUR WORK AREA?', { safety }],
    ['Protective equipment', 'SELECT THE REQUIRED PPE', { safety }],
    ['Language', LANGUAGE[0]],
    ['Equipment checks', 'IS YOUR 4 GAS IN CALIBRATION?', { safety }],
    ['Rescue', 'RESCUE PROCEDURES', { safety }],
    ['End of the job', 'TECHNICIAN SIGNATURE'],
  ],
  groups: {
    'JOB STEP': ['Job steps', { safety, first: ['JOB STEP', 'HAZARD', 'MITIGATION'] }],
    'JOB STEP NOT COVERED IN LSR': [
      'Extra job steps',
      { safety, first: ['HIGH POTENTIAL CONSEQUENCES TASK STEP', 'POTENTIAL HAZARDS & CONSEQUENCES', 'MITIGATION / SAFEGUARDS / ACTIONS'] },
    ],
    NAME: ['Crew sign-off', { safety, first: ['NAME', 'COMPANY & POSITION', 'IS TRAINING VALID?', 'TIME STAMP'] }],
  },
  // From 24 January 2026 the form asks the state of 13 life-saving rules (LSR). The export kept no names for them: these
  // are from the client's approved form, in its order.
  // The older form has one STATUS, the JSA's own.
  rename: (q, answers) => (q === 'STATUS' && 'STATUS.1' in answers ? 'STATUS.0' : q),
  shown: Object.fromEntries([
    'CONFINED SPACE ENTRY', 'BYPASSING SAFETY CONTROLS', 'ENERGY ISOLATION', 'ELECTRICAL', 'EXCAVATION', 'SAFE MECHANICAL LIFTING', 'HOT WORK',
    'WORKING AROUND MOBILE EQUIPMENT', 'WORKING AT HEIGHTS', 'BREAKING CONTAINMENT', 'DRIVING', 'WORK AUTHORIZATION', 'LINE OF FIRE', 'STATUS',
  ].map((name, i) => [`STATUS.${i}`, name])),
  notLoaded: ['CONTACT NAME & PHONE NUMBER', 'NAME OF CREW MEMBER TRANSLATING', 'SIGNATURE OF TRANSLATOR',
    'STOP - PLEASE EXPLAIN WHY YOU HAVE NOT COMPLETED AN EQUIPMENT INSPECTION'],
  inHeader: ['WORK NUMBER', 'WORK ORDER NUMBER', 'STATUS'],
  askedWhen: {
    'NAME OF CREW MEMBER TRANSLATING': LANGUAGE,
    'SIGNATURE OF TRANSLATOR': LANGUAGE,
    'STOP - PLEASE EXPLAIN WHY YOU HAVE NOT COMPLETED AN EQUIPMENT INSPECTION': [INSPECTED, 'NO'],
    'WHAT IS THE DOCUMENTATION ID NUMBER OF THE SUBMITTED REPORT?': [INSPECTED, 'YES'],
  },
};

module.exports = {
  'JOB SAFETY ANALYSIS': JSA,
  'JOB SAFETY ANALYSIS - NEW': JSA,
  'PERMIT TO WORK': {
    sections: [
      JOB,
      ['Briefing and communication', 'HAS PER-JOB MEETING BEEN CONDUCTED?', { safety }],
      ['Hot work', 'BELTS, CONVEYORS OR FEEDERS', { safety, when: HOT }],
      ['Confined space', 'PROVIDE INFORMATION ON THE SPACE BEING ENTERED. TANK SERIAL #', { safety, when: CONFINED }],
      ['Rescue plan', 'METHODS OR RESCUE', { safety, when: RESCUE }],
      ['Lock-out and tag-out', 'EQUIPMENT LOCATION PHOTO', { safety, when: ['PERMIT TYPE', 'LOTO PERMIT'] }],
      ['End of the job', 'NOTES & COMMENTS'],
    ],
    groups: {
      'CONTINIUOUS MONITORING RESULTS': ['Gas readings', { safety, first: ['SAMPLE LOCATION', 'TESTING TIME'] }],
      'GAS MONITORING EQUIPMENT': ['Gas monitors', { safety, first: ['MAKE & MODEL', 'SERIAL NUMBER.1', 'LAST CALIBRATION DATE'] }],
      'FIRE EXTINGUISHER EQUIPMENT INSPECTION': ['Fire extinguishers', { safety, first: ['SERIAL NUMBER', 'SIZE & AGENT', 'CONDITION'] }],
      'RESPIRATORY PROTECTION EQUIPMENT INSPECTION': ['Breathing equipment', { safety, first: ['ASSET NUMBER', 'CONDITION.1'] }],
      'ENTRY TIME': ['Entry log', { safety, when: CONFINED, first: ['NAME OF ENTRANT', 'ENTRY TIME', 'EXIT TIME'] }],
      'DUTIES, RESPONSIBILITIES & ACKNOWLEDGEMENT': ['Crew sign-off', { safety, first: ['NAME & COMPANY', 'DUTY', 'TIME STAMP', 'SIGNATURE'] }],
    },
    kinds: { 'DARK HORSE SAFETY TECHNICIAN #2': 'signature' },
    inHeader: ['WORK NUMBER'],
  },
  'CONFINED SPACE PERMIT': {
    sections: [
      JOB,
      NUMBERS,
      ['Checks before entry', 'HAS PRE-JOB MEETING BEEN CONDUCTED?', { safety }],
      ['The space', 'PERMIT', { safety }],
      ['Gas monitors', 'MAKE, MODEL & SERIAL NUMBER', { safety }],
      ['Rescue', 'RESCUE PROCEDURES', { safety }],
      ['End of the job', 'TECHNICIAN SIGNATURE'],
    ],
    groups: {
      'CONTINIUOUS MONITORING RESULTS': ['Gas readings', { safety, first: ['TESTING TIME'] }],
      'ENTRY TIME': ['Entry log', { safety, first: ['NAME.1', 'ENTRY TIME', 'EXIT TIME'] }],
      NAME: ['Crew sign-off', { safety, first: ['NAME', 'DUTY', 'IS CONFINED SPACE TRAINING VALID?', 'TIME STAMP'] }],
    },
    labels: { wo_reference_raw: 'WORK NUMBER', 'entry_log.name': 'NAME.1', 'entry_log.time_out': 'EXIT TIME' },
  },
  'HOT WORK PERMIT': {
    sections: [
      JOB,
      NUMBERS,
      ['Hot work on or near', 'BELTS, CONVEYORS & FEEDERS', { safety }],
      ['Checks before work', 'HAVE ALL EQUIPMENT ISOLATIONS REQUIRED BEEN IDENTIFIED AND ISOLATED?', { safety }],
      ['End of the job', 'TECHNICIAN NAME'],
    ],
    groups: {
      LOCATION: ['Fire extinguishers', { safety, first: ['LOCATION', 'SERIAL #'] }],
      'TEST TIME': ['Gas readings', { safety, first: ['TEST TIME'] }],
      NAME: ['Crew sign-off', { safety, first: ['NAME', 'TIME STAMP', 'SIGNATURE'] }],
    },
    labels: { wo_reference_raw: 'WORK NUMBER', 'atmospheric_readings.benzene': 'C6H6 (0PPM - 1PPM)' },
    shown: { 'C6H6 (0PPM - 1PPM)': 'BENZENE / C6H6 (0PPM - 1PPM)' },
  },
  'ON-SITE RESCUE PLAN': {
    sections: [
      JOB,
      ['Before the job', 'WEATHER', { safety }],
      ['Rescue team', 'RESCUE TECH #1 & LOCATION', { safety }],
      ['Rescue plan', 'METHODS OF RESCUE', { safety }],
      ['Pictures', 'IMAGE 1'],
      ['End of the job', 'TECHNICAN #1 SIGNATURE'],
    ],
    groups: { NAME: ['Crew sign-off', { safety, first: ['NAME & COMPANY', 'TIME STAMP', 'SIGNATURE'] }] },
    labels: {
      wo_reference_raw: 'WORK ORDER NUMBER',
      rescue_tech_3_location: 'RESCUE TECH #3 & LOCATION',
      rescue_tech_4_location: 'RESCUE TECH #4 & LOCATION',
      rescue_tech_5_location: 'RESCUE TECH #5 & LOCATION',
      technican_2_signature: 'TECHNICAN #2 SIGNATURE',
      technican_3_signature: 'TECHNICAN #3 SIGNATURE',
    },
  },
  // Two forms, and neither has its questions in the client's files, only these keys (cut at 60 characters).
  'LOTO PERMIT': {
    sections: [
      ['Job details', 'WORK NUMBER'],
      ['Locking out', 'I HAVE COMMUNICATED WITH THE CREW AND THEY UNDERSTAND THE PROCEDURES', { safety }],
      ['Lock-out point', 'ENERGY SOURCE', { safety }],
      ['Putting back into service', '1. INSPECT EQUIPMENT', { safety }],
      ['End of the job', 'TECHNICIAN NAME'],
    ],
    labels: {
      wo_reference_raw: 'WORK NUMBER',
      contact_name_phone_number: 'CONTACT NAME & PHONE NUMBER',
      location_name_well_number_rig: 'LOCATION NAME / WELL NUMBER / RIG #',
      name_of_supervisor_in_charge_of_crew_phone_number: 'NAME OF SUPERVISOR IN CHARGE OF CREW & PHONE NUMBER',
      i_have_communicated_with_the_crew_and_they_understand_the: 'I HAVE COMMUNICATED WITH THE CREW AND THEY UNDERSTAND THE PROCEDURES',
      '1_notify_employees_notify_all_affected_employees_what': '1. NOTIFY EMPLOYEES',
      '2_review_procedures_ensure_each_person_performing_loto': '2. REVIEW PROCEDURES',
      '3_shutdown_equipment_if_the_machine_or_equipment_is': '3. SHUTDOWN EQUIPMENT',
      '4_disconnect_isolate_energy_source_disconnect_de_activate': '4. DISCONNECT / ISOLATE ENERGY SOURCE',
      '5_lockout_controls_lockout_and_tag_out_the_energy_isolating': '5. LOCKOUT CONTROLS',
      '6_release_energy_release_and_or_dissipate_any_stored_or': '6. RELEASE ENERGY',
      '7_try_out_verify_the_energy_source_has_been_isolated': '7. TRY OUT',
      de_energize_device: 'DE-ENERGIZE DEVICE',
      equipment_id_location: 'EQUIPMENT ID & LOCATION',
      '1_inspect_equipment_check_the_equipment_to_ensure_the': '1. INSPECT EQUIPMENT',
      '2_check_area_check_the_immediate_area_to_ensure_all': '2. CHECK AREA',
      '3_check_controls_verify_that_operating_controls_are_off_not': '3. CHECK CONTROLS',
      '4_re_energize_remove_the_lockout_devices_and_activate_the': '4. RE-ENERGIZE',
      '5_notify_employees_notify_affected_employees_the_servicing': '5. NOTIFY EMPLOYEES',
      '6_startup_equipment_startup_equipment_and_monitor_for': '6. STARTUP EQUIPMENT',
      additional_information_2: 'ADDITIONAL INFORMATION.1',
      have_you_removed_your_lock: 'HAVE YOU REMOVED YOUR LOCK?',
    },
  },
};
