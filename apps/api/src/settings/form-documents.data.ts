export type FormField = { label: string; value: string };
export type FormSection =
  | { kind: 'fields'; title?: string; columns?: 2 | 3; fields: FormField[] }
  | { kind: 'table'; title?: string; columns: string[]; rows: string[][] }
  | { kind: 'pictures'; title?: string; count: number }
  | { kind: 'signature'; name: string; role: string; extra?: FormField[] }
  | { kind: 'checks'; title: string; columns: Array<{ title: string; status?: string; items: string[] }> }
  | { kind: 'note'; label: string; value: string };

export type FormDocument = {
  id: string;
  title: string;
  kicker: string;
  sections: FormSection[];
};

const PRINT_IDS: Record<string, string> = {
  'JOB SAFETY ANALYSIS': 'job-safety-analysis',
  'PERMIT TO WORK': 'permit-to-work',
  'AIR QUALITY TESTING': 'gas-sampling',
  'AIR QUALITY TESTING REPORT': 'gas-sampling',
  'GAS SAMPLING & MONITORING REPORT': 'gas-sampling',
  'BBS STOP CARD': 'bbs-stop-card',
  'INCIDENT INVESTIGATION': 'incident-investigation',
  'INCIDENT INVESTIGATION REPORT': 'incident-investigation',
  'NOISE EXPOSURE MONITORING': 'noise-exposure',
  'RENTAL EQUIPMENT REPORT': 'rental-equipment',
  'RIG INSPECTION': 'rig-inspection',
  'AXIS ENERGY - RIG INSPECTION': 'rig-inspection',
  'FIRE EXTINGUISHER INSPECTION': 'fire-extinguisher',
  'CUSTOMER OWNED EQUIPMENT INSPECTION': 'customer-equipment',
  'SALES TICKET': 'sales-ticket',
  'VENDOR PURCHASE ORDER': 'vendor-po',
  'MONITOR INSPECTION': 'monitor-inspection',
};

export function documentIdForName(name: string) {
  return PRINT_IDS[name.trim().toUpperCase()] ?? null;
}

function fields(title: string | undefined, items: FormField[], columns: 2 | 3 = 3): FormSection {
  return { kind: 'fields', title, columns, fields: items };
}

export const FORM_DOCUMENTS: FormDocument[] = [
  {
    id: 'fire-extinguisher',
    title: 'FIRE EXTINGUISHER INSPECTION',
    kicker: '2026 53000025-IR · 03/27/2026',
    sections: [
      fields('COMPANY INFORMATION', [
        { label: 'EMPLOYEE NAME', value: 'BLAZE HUNTING' },
        { label: 'SUBMISSION DATE', value: '07/04/2026' },
        { label: 'SUBMISSION TIME', value: '09:51 PM' },
        { label: 'SUBMISSION LOCATION', value: 'LATITUDE: 32.3267 LONGITUDE: -102.077' },
        { label: 'COMPANY NAME', value: 'DARK HORSE SAFETY' },
        { label: 'CONTACT NAME & PHONE NUMBER', value: 'TRUCK FIRE EXTINGUISHER' },
        { label: 'WORK NUMBER', value: 'N/A' },
        { label: 'LOCATION NAME / WELL NUMBER / RIG #', value: 'TRUCK 1020-DHS' },
      ]),
      fields('FIRE EXTINGUISHER INSPECTION', [
        { label: 'LOCATION', value: 'TRUCK 1020-DHS' },
        { label: 'SERIAL NUMBER', value: 'DHS-6060' },
        { label: 'AGENT', value: 'ABC' },
        { label: 'BRAND', value: 'AMEREX' },
        { label: 'SIZE', value: '20#' },
        { label: '6 YR DATE', value: '3/26' },
        { label: 'HYDRO DATE', value: '3/24' },
        { label: 'CONDITION', value: 'GOOD' },
        { label: 'SERVICE PERFORMED', value: 'MONTHLY' },
      ]),
      { kind: 'note', label: 'COMMENTS', value: '.' },
      { kind: 'signature', name: 'ER', role: 'EMPLOYEE SIGNATURE' },
    ],
  },
  {
    id: 'customer-equipment',
    title: 'CUSTOMER OWNED EQUIPMENT INSPECTION',
    kicker: 'NO.: 2025 18000122-CEI · 03/28/2025',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'KARINA BUENO' },
        { label: 'SUBMISSION DATE', value: '03/28/2025' },
        { label: 'SUBMISSION TIME', value: '09:51 AM' },
        { label: 'SUBMISSION LOCATION', value: 'LATITUDE: 32.3266 LONGITUDE: -102.549' },
        { label: 'LOCATION NAME OR EQUIPMENT INFORMATION', value: 'CRANE' },
      ]),
      fields('COMPANY INFORMATION', [
        { label: 'COMPANY NAME', value: 'QUAIL ENERGY SERVICE' },
        { label: 'WORK NUMBER', value: 'NA' },
        { label: 'NAME & PHONE NUMBER', value: 'JAUN' },
      ]),
      fields('EQUIPMENT DESCRIPTION', [
        { label: 'EQUIPMENT DESCRIPTION', value: 'CRANE' },
        { label: 'OVERALL CONDITION', value: 'GOOD' },
        { label: 'ADDITIONAL COMMENTS', value: 'EVERYTHING WORKING CORRECTLY' },
      ]),
      { kind: 'pictures', title: '', count: 3 },
      { kind: 'signature', name: 'JUAN', role: 'EMPLOYEE SIGNATURE' },
    ],
  },
  {
    id: 'sales-ticket',
    title: 'SALES TICKET',
    kicker: '2026 22007232-ST · 05/29/2026',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'ISAAC CASTILLO' },
        { label: 'WORK NUMBER', value: '2026 46005950-WO' },
        { label: 'SUBMISSION TIME', value: '12:01 AM' },
        { label: 'EMPLOY TYPE', value: 'SALES PERSON' },
        { label: 'PURCHASE TYPE', value: 'CR' },
        { label: 'SHIPPING METHOD', value: 'IN-PERSON PICK UP' },
      ]),
      fields('CUSTOMER INFORMATION', [
        { label: 'CUSTOMER NAME', value: 'ANDY GYGER' },
        { label: 'LOCATION NAME / WELL NUMBER', value: 'DFK 319 F08J' },
        { label: 'PURCHASE ORDER', value: 'LOE 84844' },
        { label: 'LOCATION SIGN', value: 'PICTURE #1' },
        { label: 'COMMENTS', value: 'DARK HORSE SAFETY' },
      ]),
      fields(undefined, [
        { label: 'SERVICE TYPE', value: 'BEI OILFIELD SERVICES' },
        { label: 'SERVICE START', value: '05/30/2026' },
        { label: 'SERVICE END', value: '05/30/2026' },
      ]),
      {
        kind: 'table',
        title: '',
        columns: ['PART NUMBER OR SERVICE DESCRIPTION', 'QUANTITY', 'PRICE', 'TOTAL'],
        rows: [
          ['DHS-1026 AIR TRUCK (RENTAL PER DAY)\nISAACS TRUCK', '1.00', '$150.00', '150.00'],
          ['200-0054 MILEAGE (ROUND TRIP)\nISAACS MILEAGE', '50.00', '$1.50', '150.00'],
          ['300-0001 SITE SAFETY & TECHNICIAN (PER HOUR)\nISAACS HOURS', '13.00', '$75.00', '150.00'],
        ],
      },
      { kind: 'note', label: '', value: '$1,200.00' },
    ],
  },
  {
    id: 'bbs-stop-card',
    title: 'BBS STOP CARD',
    kicker: '2026 51000257-BBS · 06/14/2026',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'ISAAC CASTILLO' },
        { label: 'SUBMISSION DATE', value: '06/14/2026' },
        { label: 'SUBMISSION TIME', value: '10:49 PM' },
        { label: 'SUBMISSION LOCATION', value: 'HTTP://MAPS.GOOGLE.COM/?Q=31.99,-102.07' },
      ]),
      fields('JOB SITE INFORMATION', [
        { label: 'COMPANY NAME', value: 'EXXON MOBIL' },
        { label: 'LOCATION', value: 'WAYMORE 3-6H BATTERY' },
        { label: 'JOB TYPE', value: 'MAINTENANCE' },
        { label: 'TYPE OF OBSERVATION', value: 'OBSERVATION' },
      ]),
      {
        kind: 'table',
        title: 'SCORECARD',
        columns: ['SCORECARD', 'SMALLER LOADS', 'SMALLER LOADS'],
        rows: [
          ['SAFE', 'SAFE', 'SAFE'],
          ['FALL HAZARDS', 'TRAINED ON TASK', "DON'T TWIST BODY"],
          ['SAFE', 'SAFE', 'SAFE'],
          ['CHEMICALS', 'ASK FOR HELP', 'TRAINED ON BBS'],
          ['SAFE', 'SAFE', 'SAFE'],
          ['GET CLOSE TO ITEM', 'ADVACENT WORK', 'NOT RUSHING'],
          ['SAFE', 'SAFE', 'SAFE'],
          ['EYE / HEAD', 'AWARE OF HAZARDS', 'TOOLS ARE SAFE'],
          ['SAFE', 'SAFE', 'SAFE'],
          ['HOUSEKEEPING', 'PROPER PPE', 'PROMPT CLEAN UP'],
          ['SAFE', 'SAFE', 'SAFE'],
          ['LOCK OUT / TAG OUT', 'TRIPPING HAZARDS', 'PROPER POSITION'],
          ['SAFE', 'SAFE', 'SAFE'],
        ],
      },
      { kind: 'note', label: 'COMMENTS', value: '' },
      { kind: 'pictures', title: 'PICTURE', count: 1 },
      { kind: 'signature', name: 'ER', role: 'EMPLOYEE SIGNATURE' },
    ],
  },
  {
    id: 'incident-investigation',
    title: 'INCIDENT INVESTIGATION REPORT',
    kicker: '2026 55000025-IIR · 03/27/2026',
    sections: [
      fields('INCIDENT INFORMATION', [
        { label: 'EMPLOYEE NAME', value: 'JOCAB DRAKE' },
        { label: 'SUBMISSION DATE', value: '03/27/2026' },
        { label: 'SUBMISSION TIME', value: '06:32 PM' },
        { label: 'SUBMISSION LOCATION', value: 'LATITUDE: 32.3267 LONGITUDE: -102.077' },
        { label: 'CLIENT NAME (IF APPLICABLE)', value: 'AEP' },
        { label: 'REPORT DATE', value: '03/27/2026' },
        { label: 'INCIDENT TYPE', value: 'MOTOR VEHICLE ACCIDENT' },
        { label: 'INCIDENT LOCATION', value: 'LATITUDE: 31.8403 LONGITUDE: -101.694' },
      ]),
      fields('GENERAL INFORMATION', [
        { label: 'WEATHER CONDITIONS', value: 'WIND' },
        { label: 'WAS THE SUPERVISOR INFORMED IMMEDIATELY?', value: 'YES' },
        { label: 'WERE EMERGENCY SERVICES CONTACTED?', value: 'YES' },
        { label: 'IF YES, WAS AN AMBULANCE DISPATCHED?', value: 'YES' },
        { label: 'WAS THE EMPLOYEE TAKEN TO THE HOSPITAL?', value: 'YES' },
        { label: 'LIST ANY EQUIPMENT INVOLVED', value: 'APACHE WORK TRUCK / BOX TRUCK' },
        { label: 'WHICH BODY PARTS WERE INJURED', value: 'CHEST' },
        { label: 'LIST THE ROOT CAUSE OF THE ACCIDENT / INCIDENT', value: 'N/A' },
        { label: 'NAMES OF WITNESSES', value: 'N/A' },
        { label: 'ACTIONS RECOMMENDED OR TO BE TAKEN TO PREVENT RECURRENCE', value: 'N/A' },
      ], 2),
      { kind: 'pictures', title: 'PICTURES OF DAMAGE', count: 6 },
      fields('SUMMARY', [
        { label: 'INVESTIGATOR NAME', value: 'JACOB DRAKE' },
        { label: 'SUPERVISOR NAME', value: 'JAMES THOMAS' },
      ], 2),
      { kind: 'signature', name: 'JOCAB', role: 'INVESTIGATOR SIGNATURE' },
      { kind: 'signature', name: 'ER', role: 'SUPERVISOR SIGNATURE' },
    ],
  },
  {
    id: 'vendor-po',
    title: 'VENDOR PURCHASE ORDER',
    kicker: '2026 36000772-PO · 06/15/2026',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'JACOB DRAKE' },
        { label: 'VENDOR NAME', value: 'LEEK' },
        { label: 'PURCHASE TYPE', value: 'INTERNAL CONSUMABLE RESTOCK' },
        { label: 'SHIPPING METHOD', value: 'IN-PERSON PICK UP' },
        { label: 'INVOICE / SALES ORDER / QUOTE', value: '65523' },
      ]),
      {
        kind: 'table',
        title: 'SERIAL NUMBER',
        columns: ['ITEM NUMBER OR DESCRIPTION', 'UNIT PRICE', 'PASS OR FAIL', 'TOTAL'],
        rows: [['4', '$1,077.96', '1.00', '1077.96']],
      },
      { kind: 'note', label: 'COMMENTS', value: '' },
      { kind: 'signature', name: 'JACOB DRAKE', role: 'APPROVED BY:' },
    ],
  },
  {
    id: 'gas-sampling',
    title: 'GAS SAMPLING & MONITORING REPORT',
    kicker: '2026 50000547-AQR · 06/13/2026',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'AARON AGUILAR' },
        { label: 'SUBMISSION DATE', value: '06/15/2026' },
        { label: 'SUBMISSION TIME', value: '07:10 AM' },
        { label: 'SUBMISSION LOCATION', value: 'HTTP://MAPS.GOOGLE.COM/?Q=31.84,-101.69' },
        { label: 'LOCATION NAME / WELL NUMBER / RIG #', value: 'WEATHERBY SWD' },
      ]),
      fields('COMPANY INFORMATION', [
        { label: 'COMPANY NAME', value: 'DEF OPERATING LLC' },
        { label: 'WORK NUMBER', value: '46006007-WO' },
        { label: 'NAME & PHONE NUMBER', value: 'ANTHONY CERA (432) 900-3984' },
        { label: 'DETECTION EQUIPMENT TYPE', value: 'BW MAX XT II' },
        { label: 'EQUIPMENT SERIAL NUMBER', value: 'DHS-4026' },
        { label: 'HAS YOUR EQUIPMENT BEEN INSPECTED & WITHIN CALIBRATION?', value: 'YES' },
      ]),
      {
        kind: 'table',
        title: 'CONTINUOUS MONITORING WITH BW MAX XT II',
        columns: ['TESTING TIME', 'O2 (19.5% - 23.5%)', 'LEL (10%-20%)', 'H2S (0PPM - 10PPM)', 'CO (35PPM - 200PPM)', 'LOCATION PHOTO'],
        rows: [
          ['08:13 AM', '19.8', '50', '0', '12', 'IMAGE.PNG'],
          ['08:35 AM', '20.1', '40', '0', '9', 'IMAGE.PNG'],
          ['09:00 AM', '20.9', '10', '9', '9', 'IMAGE.PNG'],
          ['09:40 AM', '20.9', '9', '5', '0', 'IMAGE.PNG'],
          ['10:24 AM', '20.9', '22', '0', '6', 'IMAGE.PNG'],
          ['11:16 AM', '20.9', '12', '0', '0', 'IMAGE.PNG'],
          ['11:39 AM', '20.9', '5', '0', '0', 'IMAGE.PNG'],
        ],
      },
      { kind: 'note', label: 'NOTES', value: '' },
      { kind: 'signature', name: 'AARON', role: 'TECHNICIAN SIGNATURE' },
    ],
  },
  {
    id: 'rental-equipment',
    title: 'RENTAL EQUIPMENT REPORT',
    kicker: '2026 31000306-RE · 06/18/2026',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'ISAAC CASTILLO' },
        { label: 'SUBMISSION DATE', value: '06/15/2026' },
        { label: 'SUBMISSION TIME', value: '09:36 AM' },
        { label: 'SUBMISSION LOCATION', value: 'LATITUDE: 32.3267 LONGITUDE: -102.077' },
        { label: 'LOCATION', value: 'KARINO 302H' },
        { label: 'TASK', value: 'INSPECTION' },
      ]),
      fields('COMPANY INFORMATION', [
        { label: 'COMPANY NAME', value: 'EXXON MOBIL' },
        { label: 'WORK NUMBER', value: '46006099' },
        { label: 'NAME & PHONE NUMBER', value: 'AARON CARLOS' },
      ]),
      fields('ASSET NUMBER', [
        { label: 'ASSET NUMBER', value: 'DHS-1008' },
        { label: 'EQUIPMENT CONDITION', value: 'GOOD' },
        { label: 'ASSET DESCRIPTION', value: 'DHS-1008 SHOWER TRAILER RENTAL (PER DAY)' },
      ]),
      { kind: 'pictures', title: 'PICTURE OF EQUIPMENT', count: 4 },
      { kind: 'note', label: 'NOTES', value: '' },
      { kind: 'signature', name: 'ER', role: 'TECHNICIAN SIGNATURE' },
    ],
  },
  {
    id: 'rig-inspection',
    title: 'AXIS ENERGY - RIG INSPECTION',
    kicker: '2026 60000288-RI · 06/12/2026',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'ISAAC CASTILLO' },
        { label: 'WORK NUMBER', value: '46005959' },
        { label: 'SUBMISSION TIME', value: '11:51 AM' },
        { label: 'CONTACT NAME & PHONE NUMBER', value: 'ERNESTO MARTINEZ' },
        { label: 'RIG #', value: '3065' },
        { label: 'JOB #', value: '159263' },
        { label: 'JOB #', value: '159263' },
        { label: 'LOCATION SIGN', value: 'PICTURE #1' },
      ]),
      {
        kind: 'table',
        title: 'FIRE EXTINGUISHER INSPECTION',
        columns: ['SERIAL NUMBER', 'AGENT', 'BRAND', 'SIZE', 'MAINT DATE', 'ANNUAL DUE DATE', '6 YR DATE', 'HYDRO DATE', 'CONDITION', 'GUAGE', 'TAG / INSPECTION'],
        rows: [
          ['I-84600488', 'ABC', 'SENTRY', '20#', '2025', '04/2027', '2019', '2037', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['I-51003989', 'ABC', 'SENTRY', '20#', '2025', '04/2027', '2019', '2037', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['56671899', 'ABC', 'SENTRY', '20#', '2025', '06/2027', '2019', '2037', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
        ],
      },
      {
        kind: 'table',
        title: 'MONITOR INSPECTION',
        columns: ['SERIAL NUMBER', 'BRAND', 'PASS / FAIL / REPAIR', 'FRONT', 'BACK'],
        rows: [
          ['1548', 'BW', 'PASS', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['8725', 'BW', 'PASS', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['5406', 'BW', 'PASS', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['5694', 'BW', 'PASS', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['6271', 'HONEYWELL', 'PASS', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['BA-3063', 'REDLINE WIRELESS', 'PASS', 'IMAGE.PNG', 'IMAGE.PNG'],
        ],
      },
      {
        kind: 'table',
        title: 'EQUIPMENT DESCRIPTION',
        columns: ['EQUIPMENT DESCRIPTION', 'SERIAL # (IF APPLICABLE)', 'EXPIRATION DATE (IF APPLICABLE)', 'OVERALL CONDITION', 'PICTURE #1', 'PICTURE #2'],
        rows: [
          ['CO2 MONITOR', '', 'N/A', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['BBP KIT', '', '03/2029', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['FIRST AID KIT', '', 'N/A', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['EYE WASH', '', '06/2026', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
        ],
      },
      {
        kind: 'table',
        title: 'BREATHING AIR EQUIPMENT INSPECTION',
        columns: ['EQUIPMENT DESCRIPTION', 'SERIAL # (IF APPLICABLE)', 'EXPIRATION DATE (IF APPLICABLE)', 'OVERALL CONDITION', 'PICTURE #1', 'PICTURE #2'],
        rows: [
          ['SCBA', 'DG-481299', '07/2037', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['SCBA', 'DG-525707', '04/2031', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['SCBA', 'DG-525699', '04/2031', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
          ['SCBA', 'DG-51873', '08-2037', 'GOOD', 'IMAGE.PNG', 'IMAGE.PNG'],
        ],
      },
      { kind: 'note', label: 'ADDITIONAL COMMENTS', value: 'N/A' },
      { kind: 'signature', name: 'ER', role: 'TECHNICIAN SIGNATURE' },
    ],
  },
  {
    id: 'permit-to-work',
    title: 'PERMIT TO WORK',
    kicker: '2026 56000381-PTW · 06/15/2026',
    sections: [
      fields('JOB & COMPANY INFORMATION', [
        { label: 'EMPLOYEE NAME', value: 'EDGAR CARRASCO' },
        { label: 'WORK NUMBER', value: '46006002-WO' },
        { label: 'SUBMISSION TIME', value: '07:02 AM' },
        { label: 'DATE OF SUBMISSION ON SITE', value: '02:00 PM' },
        { label: 'PERMIT TYPE', value: 'CONFINED SPACE PERMIT' },
        { label: 'WORK ORDER #', value: '54006786-JSA' },
        { label: 'NAME OF SUPERVISOR ON SITE', value: 'HOURS IN LOCATION' },
        { label: 'CONTACT NAME & PHONE NUMBER', value: 'HOLLO @ BLACKLEDGE / +1 (405) 692-6730' },
        { label: 'COMPANY NAME', value: 'PERMIAN RESOURCES' },
        { label: 'LOCATION NAME / WELL NUMBER / RIG #', value: 'GUN BARREL CLEAN OUT' },
        { label: 'PRE JOB MEETING BEEN CONDUCTED?', value: 'YES' },
        { label: 'AUDIBLE SIGNAL', value: 'HOT SUNNY' },
      ]),
      {
        kind: 'checks',
        title: 'CONTINUOUS MONITORING RESULTS',
        columns: [
          { title: 'TIME', items: ['07:02 AM', '08:30 AM', '09:00 AM', '10:11 AM'] },
          { title: 'O2', items: ['20.9', '20.8', '20.8', '20.8'] },
          { title: 'LEL', items: ['0', '0', '0', '0'] },
          { title: 'H2S', items: ['0', '0', '0', '0'] },
          { title: 'CO', items: ['0', '0', '0', '0'] },
        ],
      },
      {
        kind: 'checks',
        title: 'CONFINED SPACE (GENERAL INFORMATION)',
        columns: [
          { title: 'FORMAT TYPE', status: 'PERMIT REQUIRED', items: ['LINED / UNLINED', 'SIGHT ACCESS', 'PLUG / FLUSH / VENT'] },
          { title: 'CONDITION', status: 'ELEVATED', items: ['NON-RESTRICTED', 'VENTILATION', 'INTERNAL CONFIGURATION', 'OPEN'] },
          { title: 'RESCUE', status: 'COMPLETED', items: ['ON SITE RESCUE PLAN', 'METHODS OF RESCUE', 'NONE OF THESE', 'COMPLETED'] },
        ],
      },
      {
        kind: 'table',
        title: 'RESPIRATORY PROTECTION EQUIPMENT INSPECTION',
        columns: ['SERIAL NUMBER', 'CONDITION', 'EQUIPMENT PHOTO'],
        rows: [
          ['DHS-4703', 'GOOD', 'IMAGE.PNG'],
          ['DHS-2093', 'GOOD', 'IMAGE.PNG'],
          ['DHS-265', 'GOOD', 'IMAGE.PNG'],
          ['DHS-3018', 'GOOD', 'IMAGE.PNG'],
        ],
      },
      {
        kind: 'table',
        title: 'DUTIES, RESPONSIBILITIES & ACKNOWLEDGEMENT',
        columns: ['NAME', 'TIME', 'DUTY', 'SIGNATURE'],
        rows: [
          ['EDGAR CARRASCO', '07:02 AM', 'RESCUE', 'SIGNED'],
          ['ZEKE MORALES', '07:04 AM', 'RESCUE', 'SIGNED'],
          ['JOSE CASTRO', '07:08 AM', 'ATTENDANT', 'SIGNED'],
          ['IVAN OZUNA', '07:10 AM', 'ATTENDANT', 'SIGNED'],
          ['JHON GUERRA', '07:12 AM', 'ENTRANT', 'SIGNED'],
        ],
      },
      { kind: 'signature', name: 'ER', role: 'TECHNICIAN SIGNATURE' },
    ],
  },
  {
    id: 'noise-exposure',
    title: 'NOISE EXPOSURE MONITORING',
    kicker: '2025 27000004-NE · 04/15/2025',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'CANDIS RUIZ' },
        { label: 'SUBMISSION DATE', value: '04/15/2025' },
        { label: 'SUBMISSION TIME', value: '10:23 AM' },
        { label: 'SUBMISSION LOCATION', value: 'LATITUDE: 32.3267 LONGITUDE: -102.5' },
        { label: 'LOCATION NAME / WELL NUMBER / RIG #', value: 'MIDLAND YARD' },
      ]),
      fields('COMPANY INFORMATION', [
        { label: 'COMPANY NAME', value: 'PAYZONE ENERGY SERVICES' },
        { label: 'WORK NUMBER', value: 'NA' },
        { label: 'NAME & PHONE NUMBER', value: 'APRYL AUCOIN' },
      ]),
      fields('CONTINUOUS MONITORING RESULTS', [
        { label: 'LOCATION / EQUIPMENT TYPE', value: 'FORKLIFT' },
        { label: 'READING (DBA)', value: '89' },
        { label: 'HEARING PROTECTION REQUIRED', value: 'NO' },
        { label: 'LOCATION / EQUIPMENT TYPE', value: 'MANLIFT' },
        { label: 'READING (DBA)', value: '87' },
        { label: 'HEARING PROTECTION REQUIRED', value: 'NO' },
        { label: 'LOCATION / EQUIPMENT TYPE', value: 'COMPRESSOR' },
        { label: 'READING (DBA)', value: '123' },
        { label: 'HEARING PROTECTION REQUIRED', value: 'NO' },
      ]),
      { kind: 'note', label: 'COMMENTS', value: 'WHILE ALL EQUIPMENT EXCEEDS 85 DBA, EXPOSURE IS ONLY A FEW MINUTES AT A TIME. TWA DOES NOT EXCEED 8 HOURS. NO HEARING PROTECTION IS REQUIRED.' },
      { kind: 'signature', name: 'ER', role: 'TECHNICIAN SIGNATURE' },
    ],
  },
  {
    id: 'monitor-inspection',
    title: 'MONITOR INSPECTION',
    kicker: '2026 30000750-CR · 06/15/2026',
    sections: [
      fields(undefined, [
        { label: 'EMPLOYEE NAME', value: 'DRAKE PURIFOY' },
        { label: 'SUBMISSION DATE', value: '06/15/2026' },
        { label: 'SUBMISSION TIME', value: '11:31 AM' },
        { label: 'SUBMISSION LOCATION', value: 'HTTP://MAPS.GOOGLE.COM/?Q=32.32,-102.07' },
        { label: 'LOCATION NAME / WELL NUMBER / RIG #', value: 'N/A' },
      ]),
      fields('COMPANY INFORMATION', [
        { label: 'COMPANY NAME', value: 'DARK HORSE' },
        { label: 'WORK NUMBER', value: 'DHS-1029' },
        { label: 'NAME & PHONE NUMBER', value: 'DRAKE PURIFOY' },
      ]),
      fields('GAS CYLINDER INFORMATION', [
        { label: 'LOT NUMBER', value: '26-4716' },
        { label: 'EXPIRATION DATE', value: '06/15/2026' },
        { label: 'TEMPERATURE', value: 'NA' },
      ]),
      {
        kind: 'table',
        title: 'SERIAL NUMBER',
        columns: ['SERIAL NUMBER', 'BRAND', 'PASS OR FAIL', 'REPLACED'],
        rows: [['KA426-0033088', 'BW MICROCLIP', 'PASS', '']],
      },
      { kind: 'note', label: 'COMMENTS', value: '' },
      { kind: 'signature', name: 'DRON', role: 'CUSTOMER SIGNATURE' },
      { kind: 'signature', name: 'ER', role: 'TECHNICIAN SIGNATURE' },
    ],
  },
  {
    id: 'job-safety-analysis',
    title: 'JOB SAFETY ANALYSIS',
    kicker: '2026 54006786-JSA · 06/15/2026',
    sections: [
      fields('COMPANY & JOB SITE INFORMATION', [
        { label: 'EMPLOYEE NAME', value: 'AARON AGUILAR' },
        { label: 'DATE WORK STARTED', value: '01/08/26 · 08:00' },
        { label: 'LOCATION / WELL NUMBER / RIG', value: 'WEATHERBY SWD' },
        { label: 'TASK BEING PERFORMED', value: 'MAINTENANCE / TANK WASH OUT' },
        { label: 'COMPANY NAME', value: 'DEF OPERATING LLC' },
        { label: 'CONTACT NAME & PHONE NUMBER', value: 'ANTHONY CERA (432) 900-3984' },
        { label: 'EMERGENCY ACTION PLAN', value: '432-554-2301' },
        { label: 'EMS', value: '432-561-2910' },
        { label: 'FIRE', value: '432-561-2910' },
      ]),
      {
        kind: 'checks',
        title: 'LIFE SAVING RULES',
        columns: [
          { title: 'CONFINED SPACE', status: 'COMPLETE', items: ['OBTAIN AUTHORIZATION BEFORE ENTERING A CONFINED SPACE', 'GAS TEST THE ATMOSPHERE', 'AN ATTENDANT IS IN PLACE'] },
          { title: 'ENERGY ISOLATION', status: 'COMPLETE', items: ['VERIFY ISOLATION AND ZERO ENERGY BEFORE WORK BEGINS', 'LOCKS AND TAGS ARE APPLIED', 'ENERGY IS TESTED FOR DEAD'] },
          { title: 'LINE OF FIRE', status: 'COMPLETE', items: ['KEEP YOURSELF AND OTHERS OUT OF THE LINE OF FIRE', 'BARRICADES ARE IN PLACE'] },
          { title: 'DRIVING', status: 'COMPLETE', items: ['I ALWAYS WEAR A SEATBELT', 'I DO NOT USE A PHONE OR CREATE DISTRACTIONS WHILE DRIVING'] },
        ],
      },
      {
        kind: 'table',
        title: 'SIGN OFF',
        columns: ['NAME', 'COMPANY', 'TIME STAMP', 'SIGNATURE'],
        rows: [
          ['JUAN CARLOS', 'DARK HORSE', '08:02 AM', 'SIGNED'],
          ['AARON AGUILAR', 'DARK HORSE', '08:04 AM', 'SIGNED'],
          ['IVAN', 'DARK HORSE', '08:06 AM', 'SIGNED'],
          ['RONALDO', 'DARK HORSE', '08:08 AM', 'SIGNED'],
          ['JOSE', 'DARK HORSE', '08:10 AM', 'SIGNED'],
        ],
      },
      { kind: 'signature', name: 'AARON', role: 'TECHNICIAN SIGNATURE' },
    ],
  },
];

export function formDocumentById(id: string) {
  const key = id.trim().toLowerCase();
  return FORM_DOCUMENTS.find((row) => row.id === key || documentIdForName(id) === row.id) ?? null;
}

export function documentFromSubmission(
  row: { formType: string; formNumber: string; customer: string; submittedBy: string; submittedLabel: string; review: string },
  extra: FormField[] = [],
) {
  return {
    id: row.formNumber.toLowerCase(),
    title: row.formType,
    kicker: `${row.formNumber} · ${row.submittedLabel}`,
    sections: [
      fields(undefined, [
        { label: 'FORM #', value: row.formNumber },
        { label: 'SUBMITTED', value: row.submittedLabel },
        { label: 'REVIEW', value: row.review },
        { label: 'CUSTOMER', value: row.customer },
        { label: 'SUBMITTED BY', value: row.submittedBy },
        ...extra,
      ]),
      { kind: 'signature' as const, name: row.submittedBy, role: 'EMPLOYEE SIGNATURE' },
    ],
  };
}

export function scalarFields(source: unknown): FormField[] {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return [];
  return Object.entries(source as Record<string, unknown>)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .slice(0, 18)
    .map(([label, value]) => ({
      label: label.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim().toUpperCase(),
      value: String(value),
    }));
}

export function emptyFormDocument(id: string): FormDocument {
  const title = decodeURIComponent(id).replace(/-/g, ' ').toUpperCase();
  return {
    id,
    title,
    kicker: 'NO FILED COPY',
    sections: [{ kind: 'note', label: 'STATUS', value: 'THIS TEMPLATE HAS NO FILED SUBMISSION YET.' }],
  };
}
