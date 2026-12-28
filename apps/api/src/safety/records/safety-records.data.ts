export type ComplianceDoc = {
  id: string;
  woNumber: string;
  documentType: string;
  customer: string;
  formNumber: string | null;
  gps: string | null;
  /** The form it came from: CLIENT FORM, DEVON SUBMITTAL, PAPER SUBMITTAL (client history, read-only), MOBILE, INTERNAL. */
  source: string | null;
  technician?: string;
  status: string;
  blocksPayroll: boolean;
  missing: boolean;
  expiring: boolean;
  mismatch: boolean;
  submittedAt: string;
  expiresAt: string | null;
  expiresOn: string | null;
  detail: {
    subtitle: string;
    badges: string[];
    payrollBanner: string | null;
    mismatchBanner: string | null;
    fileName: string;
    preview: Array<{ label: string; value: string; highlight?: boolean }>;
    fields: Array<{ label: string; value: string; badge?: string }>;
    versions: Array<{ name: string; meta: string; state: string; url?: string }>;
    audit: Array<{ title: string; meta: string; badge?: string }>;
    photos?: Array<{ url: string; name: string; meta: string }>;
    /** Line-level rows from the form: air readings or inspected items. */
    table?: { title: string; columns: string[]; rows: string[][] } | null;
  };
};

export type IncidentRecord = {
  id: string;
  location: string;
  well: string;
  customer: string;
  type: string;
  date: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  investigator: string;
  rootCause: string;
  action: string;
  status: string;
  open: boolean;
  nearMiss: boolean;
  recordable: boolean;
  overdue: boolean;
  daysOpen: number;
  /** 'handoff': the client's own record (read-only history); absent for incidents logged in the app. */
  source?: 'handoff';
  /** Investigation due day, YYYY-MM-DD; none on the client forms. */
  due?: string;
  detail: {
    headline: string;
    /** Incident date (YYYY-MM-DD) or, for app reports, the ISO timestamp entered. */
    when: string;
    /** Date the form was reported, when the form has one. */
    reported?: string;
    where: string;
    who: string;
    what: string;
    immediateAction: string;
    summary: Array<{ label: string; value: string; tone?: string }>;
    people: Array<{ name: string; role: string; badge?: string }>;
    witnesses: Array<{ quote: string; meta: string }>;
    facility: Array<{ label: string; value: string; badge?: string }>;
    timeline: Array<{ time: string; text: string }>;
    findings: Array<{ text: string; note: string; tone: string }>;
    actions: Array<{ code: string; text: string; meta: string; status: string }>;
    rootCauseNote: string;
    photos: Array<{ name: string; meta: string; url?: string }>;
    /** Signature images from the form (the field names who signed: investigator, supervisor, HSE). */
    signatures?: Array<{ name: string; meta: string; url?: string }>;
    documents: Array<{ name: string; meta: string }>;
    equipment: Array<{ name: string; meta: string; badge: string }>;
    gps: string;
    osha: {
      banner: string;
      recordable: string;
      caseNumber: string;
      outcome: string;
      daysAway: number;
      daysRestricted: number;
      log: string[];
      report: Array<{ label: string; value: string; badge?: string }>;
      amendments: Array<{ text: string; meta: string }>;
    };
    audit: Array<{ text: string; meta: string; badge?: string }>;
  };
};

export type BbsRecord = {
  id: string;
  atRisk: boolean;
  technician: string;
  truck: string;
  observer: string;
  date: string;
  /** YYYY-MM-DD the card was filled in. */
  dateOn?: string;
  well: string;
  behavior: string;
  jobType?: string;
  /** Set on client cards: why they can't be changed. */
  readOnlyReason?: string;
  /** Who changed the card and when. */
  history?: Array<{ text: string; meta: string }>;
  followUp: string;
  followStatus: string;
  status: 'SAFE' | 'AT-RISK';
  closed: boolean;
  retrain: boolean;
  items: number;
  pass: number;
  atRiskCount: number;
  na: number;
  scorecard: Array<{ group: string; rows: Array<{ label: string; result: 'PASS' | 'AT-RISK' | 'N/A' }> }>;
  follow: {
    type: 'COACHING' | 'RETRAIN' | 'WORK ORDER' | 'NONE';
    assignedTo: string;
    dueDate: string;
    note: string;
  };
  linked: Array<{ label: string; meta: string; badge: string }>;
  photos: Array<{ name: string; meta: string; url?: string }>;
  gps: string;
  comment: string;
};

export const COMPLIANCE_SUMMARY = {
  submittedPct: 90,
  required: 142,
  requiredMeta: 'ACROSS 38 WO',
  blocksPayroll: 3,
  blocksMeta: '3 WOS ON HOLD',
  missing: 7,
  missingMeta: '1 BLOCKS PAYROLL',
  expired: 3,
  expiredMeta: '1 CALIBRATION · 2 PERMITS',
  mismatch: 2,
  mismatchMeta: 'PAYROLL ON HOLD',
};

export const INCIDENT_SUMMARY = {
  open: 9,
  openMeta: 'UNDER INVESTIGATION 5',
  nearMiss: 3,
  nearMissMeta: 'LAST 30 DAYS',
  recordable: 4,
  recordableMeta: 'OSHA REPORTABLE · 2 YTD',
  daysSince: 3,
  daysMeta: 'LAST RECORDABLE',
  overdue: 1,
  overdueMeta: 'INVESTIGATION PAST DUE DATE',
};

export const BBS_SUMMARY = {
  thisWeek: 8,
  thisWeekMeta: 'FROM 4 OF 11 TECHNICIANS',
  safe: 5,
  safeMeta: 'OF 8 THIS WEEK',
  atRisk: 3,
  atRiskMeta: '3 FOLLOW-UPS OPEN',
  retrains: 2,
  retrainsMeta: 'BBS-5502 · BBS-5507',
  closed: 5,
  closedMeta: 'NO FOLLOW-UP NEEDED',
};

const lineOfFire = (atRisk: boolean): BbsRecord['scorecard'] => [
  {
    group: 'PPE USE · 4 PASS',
    rows: [
      { label: 'HARD HAT WORN', result: 'PASS' },
      { label: 'SAFETY GLASSES WORN', result: 'PASS' },
      { label: 'GLOVES SUITED TO THE TASK', result: 'PASS' },
      { label: 'FR CLOTHING WORN AND CLOSED', result: 'PASS' },
      { label: 'HEARING PROTECTION IN HIGH-NOISE AREAS', result: 'N/A' },
    ],
  },
  {
    group: 'LINE OF FIRE · 2 AT-RISK',
    rows: [
      { label: 'NEVER WALKS UNDER A SUSPENDED LOAD', result: atRisk ? 'AT-RISK' : 'PASS' },
      { label: 'POSITIONS CLEAR OF DROPPED OBJECTS', result: 'PASS' },
      { label: 'POSITIONS CLEAR OF PRESSURE RELEASES', result: 'PASS' },
      { label: 'POSITIONS CLEAR OF MOVING OBJECTS', result: atRisk ? 'AT-RISK' : 'PASS' },
      { label: 'OBEYS BARRIERS AND EXCLUSION ZONES', result: 'PASS' },
    ],
  },
  {
    group: 'HOUSEKEEPING · 4 PASS',
    rows: [
      { label: 'WALKWAYS CLEAR OF HOSES AND TOOLS', result: 'PASS' },
      { label: 'SPILLS CLEANED UP OR CONTAINED', result: 'PASS' },
      { label: 'TOOLS STORED AFTER USE', result: 'PASS' },
      { label: 'TRASH AND DEBRIS REMOVED', result: 'PASS' },
    ],
  },
  {
    group: 'LIFTING · 3 PASS',
    rows: [
      { label: 'RIGGING INSPECTED BEFORE THE LIFT', result: 'PASS' },
      { label: 'LOAD WITHIN SLING RATING', result: 'PASS' },
      { label: 'PROPER LIFTING POSTURE', result: 'PASS' },
      { label: 'GETS HELP FOR LOADS OVER 50 LB', result: 'N/A' },
    ],
  },
  {
    group: 'BARRICADES · 2 PASS',
    rows: [
      { label: 'BARRICADE SET AROUND THE WORK ZONE', result: 'PASS' },
      { label: 'SIGNAGE POSTED AT ENTRY POINTS', result: 'N/A' },
      { label: 'BARRICADE REMOVED ONLY WHEN CLEAR', result: 'PASS' },
    ],
  },
];

function docDetail(row: Omit<ComplianceDoc, 'detail'> & { detail?: ComplianceDoc['detail'] }): ComplianceDoc['detail'] {
  if (row.detail) return row.detail;
  return {
    subtitle: `${row.documentType} · ${row.woNumber} · ${row.customer}`,
    badges: [row.status],
    payrollBanner: row.blocksPayroll ? `THIS DOCUMENT BLOCKS PAYROLL FOR ${row.woNumber} UNTIL RESOLVED.` : null,
    mismatchBanner: row.mismatch ? `WO MISMATCH — DOCUMENT DOES NOT MATCH ${row.woNumber}.` : null,
    fileName: `${row.formNumber ?? row.id}.PDF`,
    preview: [
      { label: 'Document', value: row.documentType },
      { label: 'Customer', value: row.customer },
      { label: 'Work order', value: row.woNumber, highlight: row.mismatch },
      { label: 'Form', value: row.formNumber ?? '—' },
    ],
    fields: [
      { label: 'DOCUMENT TYPE', value: row.documentType },
      { label: 'WORK ORDER AND CUSTOMER', value: `${row.woNumber} · ${row.customer}` },
      { label: 'SUBMITTED', value: row.submittedAt },
      { label: 'EXPIRY', value: row.expiresAt ?? '—', badge: row.expiring ? 'EXPIRING' : undefined },
      { label: 'BLOCKS PAYROLL', value: row.blocksPayroll ? 'YES' : 'NO', badge: row.blocksPayroll ? 'BLOCKS PAYROLL' : undefined },
    ],
    versions: [{ name: `${row.id}.PDF`, meta: row.submittedAt, state: 'CURRENT' }],
    audit: [{ title: 'DOCUMENT FILED', meta: row.submittedAt }],
  };
}

const rawDocs: ComplianceDoc[] = [
  {
    id: 'AQR-3391',
    woNumber: '2026 46005950-WO',
    documentType: 'AIR QUALITY TESTING REPORT',
    customer: 'DEVON ENERGY',
    formNumber: 'AQR-3391',
    gps: '31.9021°N · 06-24',
    source: 'INTERNAL',
    status: 'COMPLETE',
    blocksPayroll: false,
    missing: false,
    expiring: false,
    mismatch: false,
    submittedAt: 'JUN 24, 2026',
    expiresAt: 'DEC 24, 2026',
    expiresOn: '2026-12-24',
    detail: undefined as unknown as ComplianceDoc['detail'],
  },
  {
    id: 'BBS-5502',
    woNumber: '2026 46005951-WO',
    documentType: 'BBS STOP CARD',
    customer: 'LONESTAR',
    formNumber: 'BBS-5502',
    gps: '31.9973°N · 06-18',
    source: 'MOBILE',
    status: 'COMPLETE',
    blocksPayroll: false,
    missing: false,
    expiring: false,
    mismatch: false,
    submittedAt: 'JUN 18, 2026',
    expiresAt: null,
    expiresOn: null,
    detail: undefined as unknown as ComplianceDoc['detail'],
  },
  {
    id: 'CAL-1180',
    woNumber: '2026 46005952-WO',
    documentType: 'H2S MONITOR CERT',
    customer: 'PERMIAN BASIN',
    formNumber: 'CAL-1180',
    gps: '31.8412°N · 07-12',
    source: 'MOBILE',
    status: 'WO MISMATCH',
    blocksPayroll: true,
    missing: false,
    expiring: false,
    mismatch: true,
    submittedAt: 'R. SALINAS · JUN 10, 2026 · 07:12',
    expiresAt: 'DEC 10, 2026',
    expiresOn: '2026-12-10',
    detail: {
      subtitle: 'H2S MONITOR CERT · WO 46005952 · PERMIAN BASIN',
      badges: ['CURRENT', 'WO MISMATCH', 'BLOCKS PAYROLL'],
      payrollBanner: 'THIS DOCUMENT BLOCKS PAYROLL FOR WO 46005952 UNTIL RESOLVED.',
      mismatchBanner: 'WO MISMATCH — DOCUMENT REFERENCES WO 46005949. WORK ORDER ON FILE IS WO 46005952. PAYROLL FOR THIS WO IS BLOCKED UNTIL RESOLVED.',
      fileName: 'CAL-1180-H2S-MONITOR.PDF',
      preview: [
        { label: 'Instrument', value: 'Personal H2S monitor · serial PH-0417' },
        { label: 'Calibrated', value: 'Jun 9, 2026 · 25 ppm H2S span gas · pass' },
        { label: 'Next calibration due', value: 'Dec 10, 2026' },
        { label: 'Customer', value: 'Permian Basin Energy' },
        { label: 'Work order', value: '46005949-WO', highlight: true },
        { label: 'Technician', value: 'R. Salinas' },
        { label: 'Certificate no.', value: 'CAL-1180' },
        { label: 'Signed', value: 'J. Ortiz, calibration technician' },
      ],
      fields: [
        { label: 'DOCUMENT TYPE', value: 'H2S MONITOR CERT' },
        { label: 'WORK ORDER AND CUSTOMER', value: 'WO 46005952 · PERMIAN BASIN ENERGY' },
        { label: 'SUBMITTED', value: 'R. SALINAS · JUN 10, 2026 · 07:12 · MOBILE' },
        { label: 'EXPIRY', value: 'DEC 10, 2026 · IN 180 DAYS', badge: 'CURRENT' },
        { label: 'BLOCKS PAYROLL', value: 'YES · PAYROLL HELD FOR WO 46005952', badge: 'BLOCKS PAYROLL' },
        { label: 'WO REFERENCE', value: '46005949-WO ON THE DOCUMENT', badge: 'MISMATCH' },
      ],
      versions: [
        { name: 'V2 · CAL-1180-H2S-MONITOR.PDF', meta: 'R. SALINAS · JUN 10, 2026 · CURRENT', state: 'CURRENT' },
        { name: 'V1 · CAL-0712-H2S-MONITOR.PDF', meta: 'R. SALINAS · DEC 9, 2025 · SUPERSEDED BY V2', state: 'SUPERSEDED' },
      ],
      audit: [
        { title: 'PAYROLL HOLD SET · WO MISMATCH DETECTED', meta: 'SYSTEM · JUN 10, 2026 · 07:12 · REASON: DOCUMENT WO 46005949 ≠ WO ON FILE 46005952', badge: 'HOLD' },
        { title: 'V2 UPLOADED FROM MOBILE', meta: 'R. SALINAS · JUN 10, 2026 · 07:12' },
        { title: 'V1 SUPERSEDED BY V2', meta: 'SYSTEM · JUN 10, 2026 · 07:12' },
      ],
    },
  },
  {
    id: 'PTW-6604',
    woNumber: '2026 46005953-WO',
    documentType: 'PERMIT TO WORK',
    customer: 'RIO GRANDE',
    formNumber: 'PTW-6604',
    gps: '31.9418°N · 05-30',
    source: 'MOBILE',
    status: 'EXPIRING TODAY',
    blocksPayroll: false,
    missing: false,
    expiring: true,
    mismatch: false,
    submittedAt: 'MAY 30, 2026',
    expiresAt: 'DEC 5, 2026',
    expiresOn: '2026-12-05',
    detail: undefined as unknown as ComplianceDoc['detail'],
  },
  {
    id: 'CAL-EXPIRED',
    woNumber: '2026 46005954-WO',
    documentType: 'CALIBRATION REPORT',
    customer: 'DELAWARE',
    formNumber: null,
    gps: null,
    source: null,
    status: 'EXPIRED 6D AGO',
    blocksPayroll: true,
    missing: false,
    expiring: true,
    mismatch: false,
    submittedAt: 'MAY 1, 2026',
    expiresAt: 'NOV 29, 2026',
    expiresOn: '2026-11-29',
    detail: undefined as unknown as ComplianceDoc['detail'],
  },
  {
    id: 'JSA-6597',
    woNumber: '2026 46005955-WO',
    documentType: 'JOB SAFETY ANALYSIS',
    customer: 'CONOCOPHILLIPS',
    formNumber: 'JSA-6597',
    gps: '31.8890°N · 06-40',
    source: 'MOBILE',
    status: 'WO MISMATCH',
    blocksPayroll: true,
    missing: false,
    expiring: false,
    mismatch: true,
    submittedAt: 'JUN 4, 2026',
    expiresAt: null,
    expiresOn: null,
    detail: undefined as unknown as ComplianceDoc['detail'],
  },
  {
    id: 'PTW-MISSING',
    woNumber: '2026 46005956-WO',
    documentType: 'PERMIT TO WORK',
    customer: 'PERMIAN BASIN',
    formNumber: null,
    gps: null,
    source: null,
    status: 'MISSING · PAYROLL',
    blocksPayroll: true,
    missing: true,
    expiring: false,
    mismatch: false,
    submittedAt: '—',
    expiresAt: null,
    expiresOn: null,
    detail: undefined as unknown as ComplianceDoc['detail'],
  },
  {
    id: 'PTW-660B',
    woNumber: '2026 46005957-WO',
    documentType: 'PERMIT TO WORK',
    customer: 'VAQUERO',
    formNumber: 'PTW-660B',
    gps: '31.9130°N · 05-55',
    source: 'MOBILE',
    status: 'EXPIRING TODAY',
    blocksPayroll: false,
    missing: false,
    expiring: true,
    mismatch: false,
    submittedAt: 'MAY 20, 2026',
    expiresAt: 'DEC 5, 2026',
    expiresOn: '2026-12-05',
    detail: undefined as unknown as ComplianceDoc['detail'],
  },
];

export function complianceSeed(): ComplianceDoc[] {
  return rawDocs.map((row) => ({ ...row, detail: docDetail(row) }));
}

const incidentDetail = (partial: Partial<IncidentRecord['detail']> & Pick<IncidentRecord, 'location' | 'customer' | 'type' | 'date' | 'severity' | 'investigator'>): IncidentRecord['detail'] => ({
  headline: `${partial.location} · ${partial.date}`,
  when: partial.date,
  where: partial.location,
  who: partial.investigator,
  what: `${partial.type} at ${partial.location}.`,
  immediateAction: 'Work stopped and the area made safe.',
  summary: [
    { label: 'TYPE', value: partial.type, tone: 'warning' },
    { label: 'SEVERITY', value: partial.severity, tone: partial.severity === 'HIGH' ? 'error' : 'warning' },
    { label: 'INVESTIGATOR', value: partial.investigator },
  ],
  people: [{ name: partial.investigator, role: 'INVESTIGATOR' }],
  witnesses: [],
  facility: [],
  timeline: [{ time: partial.date, text: 'INCIDENT LOGGED' }],
  findings: [],
  actions: [],
  rootCauseNote: 'ROOT CAUSE REVIEW IN PROGRESS',
  photos: [],
  documents: [],
  equipment: [],
  gps: '—',
  osha: {
    banner: '',
    recordable: 'NO',
    caseNumber: '—',
    outcome: '—',
    daysAway: 0,
    daysRestricted: 0,
    log: [],
    report: [],
    amendments: [],
  },
  audit: [{ text: 'INCIDENT LOGGED', meta: partial.date }],
});

export function incidentSeed(): IncidentRecord[] {
  const rows: Array<Omit<IncidentRecord, 'detail'> & { detail?: IncidentRecord['detail'] }> = [
    { id: 'INC-4401', location: 'SPRABERRY 31-4H', well: 'SPRABERRY', customer: 'PERMIAN BASIN', type: 'NEAR MISS', date: 'JUN 12', severity: 'LOW', investigator: 'D. REED', rootCause: 'PROCEDURE', action: 'RETRAIN', status: 'CLOSED', open: false, nearMiss: true, recordable: false, overdue: false, daysOpen: 2 },
    { id: 'INC-4402', location: 'WOLFCAMP 12-4H', well: 'WOLFCAMP', customer: 'LONESTAR', type: 'FIRST AID', date: 'JUN 11', severity: 'MEDIUM', investigator: 'D. REED', rootCause: 'EQUIPMENT', action: 'REPLACE', status: 'OPEN', open: true, nearMiss: false, recordable: false, overdue: false, daysOpen: 6 },
    { id: 'INC-4403', location: 'BONE SPRING 8-2H', well: 'CACTUS WELL', customer: 'CACTUS WELL', type: 'RECORDABLE', date: 'JUN 10', severity: 'HIGH', investigator: 'J. MARTINEZ', rootCause: 'HUMAN', action: 'REVIEW', status: 'INVESTIGATING', open: true, nearMiss: false, recordable: true, overdue: false, daysOpen: 8 },
    { id: 'INC-4404', location: 'AVALON 3-5H', well: 'AVALON', customer: 'RIO GRANDE', type: 'NEAR MISS', date: 'JUN 09', severity: 'LOW', investigator: 'D. REED', rootCause: 'PROCEDURE', action: 'UPDATE SOP', status: 'CLOSED', open: false, nearMiss: true, recordable: false, overdue: false, daysOpen: 1 },
    { id: 'INC-4405', location: 'WOLFCAMP 9-7H', well: 'WOLFCAMP', customer: 'DELAWARE', type: 'PROPERTY', date: 'JUN 08', severity: 'MEDIUM', investigator: 'S. NGUYEN', rootCause: 'EQUIPMENT', action: 'REPAIR', status: 'OPEN', open: true, nearMiss: false, recordable: false, overdue: true, daysOpen: 6 },
    { id: 'INC-4406', location: 'DELAWARE 6-5H', well: 'DELAWARE', customer: 'FRONTIER', type: 'FIRST AID', date: 'JUN 07', severity: 'LOW', investigator: 'D. REED', rootCause: 'HUMAN', action: 'COACH', status: 'CLOSED', open: false, nearMiss: false, recordable: false, overdue: false, daysOpen: 2 },
    { id: 'INC-4407', location: 'LEONARD 2-8H', well: 'LEONARD', customer: 'SUMMIT', type: 'RECORDABLE', date: 'JUN 06', severity: 'HIGH', investigator: 'S. NGUYEN', rootCause: 'ENVIRONMENT', action: 'BARRICADE', status: 'INVESTIGATING', open: true, nearMiss: false, recordable: true, overdue: false, daysOpen: 6 },
    { id: 'INC-4408', location: 'CLINE 4-6H', well: 'CLINE', customer: 'VAQUERO', type: 'NEAR MISS', date: 'JUN 05', severity: 'LOW', investigator: 'D. REED', rootCause: 'PROCEDURE', action: 'RETRAIN', status: 'CLOSED', open: false, nearMiss: true, recordable: false, overdue: false, daysOpen: 1 },
  ];
  return rows.map((row) => ({
    ...row,
    detail: row.id === 'INC-4403' ? incident4403() : incidentDetail(row),
  }));
}

function incident4403(): IncidentRecord['detail'] {
  return {
    headline: 'BONE SPRING 8-2H · JUN 10, 2026',
    when: 'JUN 10, 2026 · 2:40 PM',
    where: 'BONE SPRING 8-2H · CACTUS WELL',
    who: 'R. SALINAS · FIELD TECHNICIAN',
    what: 'HAND CAUGHT BETWEEN THE WELLHEAD FLANGE AND A CHAIN SLING THAT SWUNG FREE WHILE RIGGING UP THE FRAC PUMP SKID. CRUSH INJURY TO THE LEFT HAND, TWO FRACTURED FINGERS.',
    immediateAction: 'WORK STOPPED AND FIRST AID GIVEN ON SITE. R. SALINAS TAKEN TO MIDLAND MEMORIAL BY EMS. AREA BARRICADED AND SLING CS-214 TAGGED OUT. LOGGED BY A. COOK · JUN 10, 2:51 PM',
    summary: [
      { label: 'TYPE', value: 'INJURY', tone: 'warning' },
      { label: 'SEVERITY', value: 'HIGH', tone: 'error' },
      { label: 'OSHA RECORDABLE', value: 'CASE 2026-004', tone: 'error' },
      { label: 'INVESTIGATOR', value: 'J. MARTINEZ · ASSIGNED JUN 10 · DUE JUN 17' },
      { label: 'CORRECTIVE ACTIONS', value: '3 CLOSED · MORE MAY COME FROM THE ROOT CAUSE ANALYSIS' },
    ],
    people: [{ name: 'R. SALINAS', role: 'FIELD TECHNICIAN · INJURED · TRUCK 03', badge: 'INJURED' }],
    witnesses: [
      { quote: 'THE SLING CAME OFF THE HOOK POINT AS THE SKID SHIFTED. RAY’S HAND WAS ON THE FLANGE GUIDING IT IN.', meta: 'A. COOK · STATEMENT TAKEN JUN 10, 3:30 PM' },
      { quote: 'WE’D RIGGED IT WITHOUT A TAG LINE. NOBODY CALLED STOP BEFORE THE LIFT.', meta: 'K. OSEI · STATEMENT TAKEN JUN 11, 8:15 AM' },
    ],
    facility: [
      { label: 'TREATING FACILITY', value: 'MIDLAND MEMORIAL HOSPITAL · ADMITTED JUN 10 · DISCHARGED JUN 11', badge: 'IN-PATIENT' },
      { label: 'RETURN TO WORK', value: 'RESTRICTED DUTY JUN 13 – JUN 15 · NO GRIPPING WITH LEFT HAND' },
    ],
    timeline: [
      { time: '2:15 PM', text: 'RIG-UP STARTS. JSA-7712 SIGNED BY THE CREW OF 3' },
      { time: '2:38 PM', text: 'SLING RIGGED TO THE SKID FLANGE. NO TAG LINE ATTACHED' },
      { time: '2:40 PM', text: 'SKID SHIFTS, SLING SWINGS FREE. R. SALINAS’ HAND CAUGHT AT THE FLANGE' },
      { time: '2:42 PM', text: 'STOP WORK · FIRST AID. A. COOK' },
      { time: '3:20 PM', text: 'EMS TRANSPORT TO MIDLAND MEMORIAL' },
      { time: 'JUN 11, 9:05 AM', text: 'REPORTED TO OSHA. IN-PATIENT HOSPITALIZATION · WITHIN 24 HOURS' },
    ],
    findings: [
      { text: 'NO TAG LINE USED TO CONTROL THE LOAD', note: 'RIG-UP KIT DIDN’T CONTAIN ONE', tone: 'EQUIPMENT' },
      { text: 'HAND ON THE LOAD WITHOUT AUTHORIZATION', note: 'BREAKS THE LIFE SAVING RULE ON LIFTING', tone: 'PEOPLE' },
      { text: 'RIG-UP JSA DIDN’T LIST PINCH POINTS', note: 'JSA-7712 HAZARDS SECTION', tone: 'PROCESS' },
    ],
    actions: [
      { code: 'CA-2033', text: 'BARRICADE THE SKID AND TAG OUT SLING CS-214', meta: 'C. HOLLIS · DUE JUN 10 · CLOSED JUN 10', status: 'CLOSED' },
      { code: 'CA-2034', text: 'TOOLBOX TALK · HANDS OFF THE LOAD', meta: 'S. NGUYEN · DUE JUN 12 · CLOSED JUN 12', status: 'CLOSED' },
      { code: 'CA-2036', text: 'RE-INSPECT SKID RIGGING POINTS', meta: 'D. REED · DUE JUN 12 · CLOSED JUN 12', status: 'CLOSED' },
    ],
    rootCauseNote: '5 CONTRIBUTING FACTORS · NO CORRECTIVE ACTION YET. CREATE THEM FROM THE ROOT CAUSE ANALYSIS SO EACH ONE IS LINKED TO A FACTOR.',
    photos: [
      { name: 'BONE-SPRING-8-2H-SKID-01.JPG', meta: 'PHOTO · 2.6 MB · JUN 10, 2:46 PM · A. COOK' },
      { name: 'BONE-SPRING-8-2H-SKID-02.JPG', meta: 'PHOTO · 2.2 MB · JUN 10, 2:47 PM · A. COOK' },
      { name: 'CS-214-HOOK-POINT.JPG', meta: 'PHOTO · 1.8 MB · JUN 10, 3:02 PM · J. MARTINEZ' },
    ],
    documents: [
      { name: 'JSA-7712.PDF', meta: 'JOB SAFETY ANALYSIS SIGNED JUN 10, 2:15 PM' },
      { name: 'EMS RUN REPORT.PDF', meta: 'MIDLAND EMS · JUN 10' },
      { name: 'RETURN-TO-WORK NOTE.PDF', meta: 'RESTRICTED DUTY JUN 13 – JUN 15' },
    ],
    equipment: [
      { name: 'CS-214 · CHAIN SLING', meta: 'FLEET ASSET · TAGGED OUT JUN 10', badge: 'TAGGED OUT' },
      { name: 'FP-03 · FRAC PUMP SKID', meta: 'FLEET ASSET · RE-INSPECTED JUN 12', badge: 'IN SERVICE' },
    ],
    gps: '31.8412° N, 102.3016° W · CAPTURED ON MOBILE SUBMIT · 15 M FROM THE BONE SPRING 8-2H PAD',
    osha: {
      banner: 'REPORTED TO OSHA JUN 11. CHANGES REQUIRE AN ADMIN AMENDMENT. SEVERE INJURY REPORT · IN-PATIENT HOSPITALIZATION · REPORTED WITHIN 24 HOURS BY R. CROWFORD.',
      recordable: 'YES · MEDICAL TREATMENT BEYOND FIRST AID, DAYS AWAY AND RESTRICTED WORK',
      caseNumber: '2026-004 · 4TH RECORDABLE CASE THIS YEAR',
      outcome: 'DAYS AWAY FROM WORK',
      daysAway: 2,
      daysRestricted: 3,
      log: [
        '(A) CASE NO. 2026-004 · (B) R. SALINAS · (C) FIELD TECHNICIAN',
        '(D) 06/10/2026 · (E) BONE SPRING 8-2H, CACTUS WELL',
        '(F) LEFT HAND CRUSHED BETWEEN WELLHEAD FLANGE AND CHAIN SLING; TWO FRACTURED FINGERS',
        '(H) DAYS AWAY FROM WORK · (K) 2 DAYS AWAY · (L) 3 DAYS RESTRICTED',
        '(M) INJURY',
      ],
      report: [
        { label: 'SEVERE INJURY REPORT', value: 'REPORTABLE · IN-PATIENT HOSPITALIZATION · DUE WITHIN 24 HOURS OF JUN 10, 2:40 PM', badge: 'REPORTABLE' },
        { label: 'REPORTED', value: 'JUN 11, 9:05 AM · BY R. CROWFORD · OSHA REF 2026-0611-0417', badge: 'ON TIME' },
      ],
      amendments: [{ text: 'DAYS AWAY 1 → 2', meta: 'R. CROWFORD (ADMIN) · JUN 12, 4:10 PM' }],
    },
    audit: [
      { text: 'DAYS AWAY CHANGED 1 → 2 · ADMIN AMENDMENT', meta: 'R. CROWFORD · JUN 12, 4:10 PM', badge: 'OSHA' },
      { text: 'CA-2034 AND CA-2036 CLOSED', meta: 'S. NGUYEN, D. REED · JUN 12, 3:50 PM' },
      { text: 'WITNESS STATEMENT ADDED · K. OSEI', meta: 'J. MARTINEZ · JUN 11, 8:15 AM' },
      { text: 'REPORTED TO OSHA · RECORD LOCKED', meta: 'R. CROWFORD · JUN 11, 9:05 AM', badge: 'LOCKED' },
      { text: 'CA-2033 CLOSED', meta: 'C. HOLLIS · JUN 10, 5:10 PM' },
      { text: 'MARKED OSHA RECORDABLE · CASE 2026-004', meta: 'R. CROWFORD (ADMIN) · JUN 10, 4:30 PM', badge: 'OSHA' },
      { text: 'WITNESS STATEMENT ADDED · A. COOK', meta: 'J. MARTINEZ · JUN 10, 3:30 PM' },
      { text: 'INVESTIGATOR ASSIGNED · J. MARTINEZ', meta: 'S. NGUYEN · JUN 10, 3:06 PM' },
      { text: 'SEVERITY SET TO HIGH', meta: 'S. NGUYEN · JUN 10, 3:05 PM' },
      { text: 'INCIDENT LOGGED FROM MOBILE', meta: 'A. COOK · JUN 10, 2:51 PM' },
    ],
  };
}

export function bbsSeed(): BbsRecord[] {
  const cards: Array<Omit<BbsRecord, 'scorecard' | 'items' | 'pass' | 'atRiskCount' | 'na' | 'follow' | 'linked' | 'photos' | 'gps' | 'comment'> & Partial<Pick<BbsRecord, 'scorecard' | 'items' | 'pass' | 'atRiskCount' | 'na' | 'follow' | 'linked' | 'photos' | 'gps' | 'comment'>>> = [
    { id: 'BBS-5501', atRisk: false, technician: 'C. HOLLIS', truck: 'TRUCK 12', observer: 'C. HOLLIS', date: 'JUN 12', well: 'SPRABERRY 31-4H', behavior: 'PPE USE', followUp: 'NONE', followStatus: 'CLOSED', status: 'SAFE', closed: true, retrain: false },
    { id: 'BBS-5502', atRisk: true, technician: 'D. REED', truck: 'TRUCK 10', observer: 'D. REED', date: 'JUN 11', well: 'WOLFCAMP 12-4H', behavior: 'LINE OF FIRE', followUp: 'RETRAIN', followStatus: 'OPEN', status: 'AT-RISK', closed: false, retrain: true },
    { id: 'BBS-5503', atRisk: false, technician: 'L. ORTEGA', truck: 'TRUCK 08', observer: 'L. ORTEGA', date: 'JUN 10', well: 'BONE SPRING 8-2H', behavior: 'HOUSEKEEPING', followUp: 'NONE', followStatus: 'CLOSED', status: 'SAFE', closed: true, retrain: false },
    { id: 'BBS-5504', atRisk: true, technician: 'P. GRANT', truck: 'TRUCK 04', observer: 'P. GRANT', date: 'JUN 09', well: 'AVALON 3-5H', behavior: 'LIFTING', followUp: 'COACHING', followStatus: 'OPEN', status: 'AT-RISK', closed: false, retrain: false },
    { id: 'BBS-5505', atRisk: false, technician: 'C. HOLLIS', truck: 'TRUCK 12', observer: 'C. HOLLIS', date: 'JUN 08', well: 'WOLFCAMP 9-7H', behavior: 'PPE USE', followUp: 'NONE', followStatus: 'CLOSED', status: 'SAFE', closed: true, retrain: false },
    { id: 'BBS-5506', atRisk: false, technician: 'D. REED', truck: 'TRUCK 10', observer: 'D. REED', date: 'JUN 07', well: 'DELAWARE 6-5H', behavior: 'BARRICADES', followUp: 'NONE', followStatus: 'CLOSED', status: 'SAFE', closed: true, retrain: false },
    { id: 'BBS-5507', atRisk: true, technician: 'T. WHITLOCK', truck: 'TRUCK 11', observer: 'L. ORTEGA', date: 'JUN 6, 2026', well: 'LEONARD 2-8H', behavior: 'LINE OF FIRE', followUp: 'RETRAIN', followStatus: 'OPEN', status: 'AT-RISK', closed: false, retrain: true },
    { id: 'BBS-5508', atRisk: false, technician: 'P. GRANT', truck: 'TRUCK 04', observer: 'P. GRANT', date: 'JUN 05', well: 'CLINE 4-6H', behavior: 'HOUSEKEEPING', followUp: 'NONE', followStatus: 'CLOSED', status: 'SAFE', closed: true, retrain: false },
  ];
  return cards.map((card) => ({
    items: 21,
    pass: card.atRisk ? 16 : 18,
    atRiskCount: card.atRisk ? 2 : 0,
    na: 3,
    scorecard: lineOfFire(card.atRisk),
    follow: {
      type: card.followUp === 'RETRAIN' ? 'RETRAIN' : card.followUp === 'COACHING' ? 'COACHING' : 'NONE',
      assignedTo: card.followUp === 'RETRAIN' ? 'S. NGUYEN' : '',
      dueDate: 'JUN 20, 2026',
      note: card.id === 'BBS-5507'
        ? 'RETRAIN SELECTED · NO TRAINING ASSIGNMENT YET. CREATE THE TRAINING ASSIGNMENT SO T. WHITLOCK’S RETRAIN IS TRACKED IN TRAINING AND LINKS BACK HERE.'
        : 'EMPTY UNTIL RESOLVED',
    },
    linked: card.id === 'BBS-5507'
      ? [{ label: 'CA-2038 · LINE OF FIRE RETRAIN', meta: 'CORRECTIVE ACTION · S. NGUYEN · DUE JUN 20', badge: 'OPEN' }]
      : [],
    photos: card.id === 'BBS-5507'
      ? [
          { name: 'LEONARD-2-8H-LIFT-01.JPG', meta: 'PHOTO · 2.3 MB · JUN 6, 10:14 AM' },
          { name: 'LEONARD-2-8H-LIFT-02.JPG', meta: 'PHOTO · 1.9 MB · JUN 6, 10:15 AM' },
        ]
      : [],
    gps: card.id === 'BBS-5507' ? '31.9142° N, 102.2591° W · CAPTURED ON SUBMIT · 30 M FROM THE LEONARD 2-8H PAD' : '—',
    comment: card.id === 'BBS-5507' ? 'T. WHITLOCK STOOD UNDER THE LOAD WHILE THE CRANE SWUNG THE BOP STACK. JOB STOPPED AND TALKED THROUGH ON SITE. OBSERVER COMMENT · L. ORTEGA' : '',
    ...card,
  }));
}
