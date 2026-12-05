export type CorrectiveAction = {
  id: string;
  source: string;
  sourceRef: string;
  description: string;
  owner: string;
  assigned: string;
  due: string;
  dueOn: string;
  overdueDays: number;
  dueThisWeek: boolean;
  verification: string;
  status: string;
  open: boolean;
  summary: string;
  equipment: string;
  evidence: Array<{ name: string; meta: string }>;
  note: string;
  history: Array<{ text: string; meta: string }>;
};

export type AuditRecord = {
  id: string;
  name: string;
  type: string;
  auditor: string;
  date: string;
  dateOn: string;
  scope: string;
  findings: number;
  open: number;
  status: string;
  overdue: boolean;
  items: Array<{ id: string; text: string; clause: string; severity: string; owner: string; due: string; status: string; action?: string; evidence?: string }>;
  photos?: Array<{ url: string; name: string; columnName?: string }>;
};

export type ToolboxTalk = {
  id: string;
  date: string;
  dateOn: string;
  topic: string;
  location: string;
  facilitator: string;
  signed: number;
  expected: number;
  status: string;
  missing: boolean;
  absences: number;
  requiredByOperator: boolean;
  inPacket: boolean;
  agenda: string[];
  notes: string;
  attendance: Array<{ name: string; signed: boolean; time: string; gps: string; method: string; role: string }>;
};

export type AckRow = {
  name: string;
  sent: string;
  viewed: string;
  acknowledged: string;
  outstandingDays: number;
  status: "OUTSTANDING" | "VIEWED" | "NOT VIEWED" | "ACKNOWLEDGED";
};

export const correctiveSeed = (): CorrectiveAction[] => [
  { id: "CA-2035", source: "INSPECTION", sourceRef: "INS-1176 · CC-1120", description: "REPLACE CALIBRATION CYLINDER CC-1120", owner: "C. HOLLIS", assigned: "JUN 4", due: "JUN 11", dueOn: "2026-06-11", overdueDays: 2, dueThisWeek: false, verification: "—", status: "OVERDUE", open: true, summary: "Replace the expired calibration cylinder before the next bump test.", equipment: "CC-1120 · CALIBRATION CYLINDER", evidence: [], note: "", history: [{ text: "CREATED FROM INSPECTION", meta: "JUN 4" }] },
  { id: "CA-2041", source: "INCIDENT", sourceRef: "INC-4402", description: "REPLACE SENSOR MODULE ON GM-8841", owner: "C. HOLLIS", assigned: "JUN 11", due: "JUN 14", dueOn: "2026-06-14", overdueDays: 0, dueThisWeek: true, verification: "PENDING", status: "PENDING CLOSURE", open: true, summary: "REPLACE THE FAILED SENSOR MODULE ON GAS MONITOR GM-8841 AND BUMP-TEST BEFORE IT GOES BACK INTO SERVICE", equipment: "GM-8841 · 4-GAS MONITOR", evidence: [{ name: "GM-8841-NEW-SENSOR.JPG", meta: "PHOTO · 2.4 MB" }, { name: "GM-8841-SERIAL-TAG.JPG", meta: "PHOTO · 1.1 MB" }, { name: "BUMP-TEST-CERTIFICATE.PDF", meta: "DOCUMENT · 180 KB" }], note: "SENSOR MODULE REPLACED. BUMP TEST PASSED AT 9:40 AM, ALL FOUR CHANNELS WITHIN 5% OF THE TEST GAS.", history: [{ text: "CREATED FROM INC-4402", meta: "D. REED · JUN 11, 10:05 AM" }, { text: "ASSIGNED TO C. HOLLIS · DUE JUN 14", meta: "D. REED · JUN 11, 10:05 AM" }, { text: "MARKED COMPLETE · 3 FILES", meta: "C. HOLLIS · JUN 13, 9:52 AM" }] },
  { id: "CA-2046", source: "BBS", sourceRef: "BBS-5504", description: "LIFTING COACHING · J. MARTINEZ", owner: "D. REED", assigned: "JUN 9", due: "JUN 16", dueOn: "2026-06-16", overdueDays: 0, dueThisWeek: true, verification: "—", status: "OPEN", open: true, summary: "Coach the crew on lifting posture from BBS-5504.", equipment: "—", evidence: [], note: "", history: [{ text: "CREATED FROM BBS-5504", meta: "JUN 9" }] },
  { id: "CA-2044", source: "AUDIT", sourceRef: "Q2 · F-01", description: "UPDATE LOCKOUT / TAGOUT PROCEDURE", owner: "S. NGUYEN", assigned: "JUN 2", due: "JUN 17", dueOn: "2026-06-17", overdueDays: 0, dueThisWeek: true, verification: "—", status: "OPEN", open: true, summary: "Bring the LOTO procedure current for the frac pump skid.", equipment: "—", evidence: [], note: "", history: [{ text: "LINKED FROM Q2 INTERNAL AUDIT", meta: "JUN 2" }] },
  { id: "CA-2038", source: "BBS", sourceRef: "BBS-5507", description: "LINE OF FIRE RETRAIN · T. WHITLOCK", owner: "S. NGUYEN", assigned: "JUN 6", due: "JUN 20", dueOn: "2026-06-20", overdueDays: 0, dueThisWeek: false, verification: "—", status: "OPEN", open: true, summary: "Line of fire refresher for T. Whitlock.", equipment: "—", evidence: [], note: "", history: [{ text: "CREATED FROM BBS-5507", meta: "JUN 6" }] },
  { id: "CA-2045", source: "BBS", sourceRef: "BBS-5502", description: "LINE OF FIRE RETRAIN · K. OSEI", owner: "S. NGUYEN", assigned: "JUN 11", due: "JUN 25", dueOn: "2026-06-25", overdueDays: 0, dueThisWeek: false, verification: "—", status: "OPEN", open: true, summary: "Line of fire refresher for K. Osei.", equipment: "—", evidence: [], note: "", history: [{ text: "CREATED FROM BBS-5502", meta: "JUN 11" }] },
];

export const auditSeed = (): AuditRecord[] => [
  { id: "OSHA-SITE", name: "OSHA SITE VISIT", type: "REGULATORY", auditor: "OSHA", date: "APR 3", dateOn: "2026-04-03", scope: "MIDLAND", findings: 1, open: 1, status: "OVERDUE", overdue: true, items: [{ id: "F-01", text: "FINDING WITH NO CORRECTIVE ACTION", clause: "", severity: "MAJOR", owner: "C. RUIZ", due: "JUN 3", status: "OVERDUE" }] },
  { id: "Q2-INTERNAL", name: "Q2 INTERNAL AUDIT", type: "INTERNAL", auditor: "C. RUIZ", date: "JUN 1", dateOn: "2026-06-01", scope: "ALL OPS", findings: 4, open: 2, status: "OPEN", overdue: false, items: [
    { id: "F-01", text: "LOTO PROCEDURE OUT OF DATE FOR FRAC PUMP SKID", clause: "29 CFR 1910.147(C)(4) · ENERGY CONTROL PROCEDURES", severity: "MAJOR", owner: "S. NGUYEN", due: "JUN 17", status: "OPEN", action: "CA-2044" },
    { id: "F-02", text: "EYEWASH INSPECTION TAGS NOT INITIALLED AT MIDLAND YARD", clause: "ANSI Z358.1", severity: "OBSERVATION", owner: "C. HOLLIS", due: "JUN 30", status: "OPEN" },
    { id: "F-03", text: "MONTHLY EXTINGUISHER CHECK MISSED ON TRUCK 05", clause: "29 CFR 1910.157(E)(3)", severity: "MINOR", owner: "C. HOLLIS", due: "JUN 6", status: "CLOSED" },
    { id: "F-04", text: "H2S MONITOR BUMP-TEST LOG INCOMPLETE", clause: "COMPANY SOP SF-12", severity: "MINOR", owner: "S. NGUYEN", due: "JUN 10", status: "CLOSED" },
  ] },
  { id: "PERMIAN", name: "PERMIAN BASIN AUDIT", type: "CUSTOMER", auditor: "J. ALVAREZ", date: "MAY 15", dateOn: "2026-05-15", scope: "PERMIAN", findings: 2, open: 0, status: "CLOSED", overdue: false, items: [] },
  { id: "FLEET-DOT", name: "FLEET DOT RECORDS REVIEW", type: "INTERNAL", auditor: "C. RUIZ", date: "APR 22", dateOn: "2026-04-22", scope: "FLEET", findings: 3, open: 0, status: "CLOSED", overdue: false, items: [] },
];

export const talkSeed = (): ToolboxTalk[] => [
  { id: "TT-2026-0041", date: "JUN 13", dateOn: "2026-06-13", topic: "H2S EMERGENCY PROCEDURES", location: "WOLFCAMP 12-4H", facilitator: "J. MARTINEZ", signed: 5, expected: 6, status: "MISSING 1", missing: true, absences: 1, requiredByOperator: true, inPacket: true, agenda: ["ALARM SET POINTS · LOW 10 PPM, HIGH 15 PPM (H2S EMERGENCY RESPONSE PLAN V3.2)", "MUSTER POINT · UPWIND AT THE WOLFCAMP 12-4H LEASE GATE", "NEVER ENTER TO RESCUE WITHOUT SCBA AND A STANDBY PERSON"], notes: "T. WHITLOCK NOT ON SITE · BLOCKED AT THE GATE UNTIL JSA-6611 IS APPROVED. MAKE-UP TALK NEEDED BEFORE HE STARTS WORK.", attendance: [
    { name: "J. MARTINEZ", signed: true, time: "07:28", gps: "WOLFCAMP 12-4H", method: "OWN DEVICE · PUSH", role: "FACILITATOR" },
    { name: "L. ORTEGA", signed: true, time: "07:30", gps: "WOLFCAMP 12-4H", method: "QR CODE · OWN DEVICE", role: "ATTENDEE" },
    { name: "R. SALINAS", signed: true, time: "07:31", gps: "WOLFCAMP 12-4H", method: "FINGER · FACILITATOR DEVICE", role: "RESTRICTED DUTY" },
    { name: "A. COOK", signed: true, time: "07:32", gps: "WOLFCAMP 12-4H", method: "QR CODE · OWN DEVICE", role: "ATTENDEE" },
    { name: "S. NGUYEN", signed: true, time: "07:33", gps: "WOLFCAMP 12-4H", method: "QR CODE · OWN DEVICE", role: "ATTENDEE" },
    { name: "T. WHITLOCK", signed: false, time: "—", gps: "—", method: "PUSH SENT 07:30 · NOT SIGNED", role: "MISSING" },
  ] },
  { id: "TT-2026-0040", date: "JUN 12", dateOn: "2026-06-12", topic: "CONFINED SPACE ENTRY", location: "BONE SPRING 8-2H", facilitator: "S. NGUYEN", signed: 5, expected: 6, status: "COMPLETE · 1 ABSENT", missing: false, absences: 1, requiredByOperator: true, inPacket: true, agenda: ["PERMIT AND ATTENDANT"], notes: "", attendance: [] },
  { id: "TT-2026-0039", date: "JUN 11", dateOn: "2026-06-11", topic: "PPE INSPECTION REQUIREMENTS", location: "MAIN YARD", facilitator: "A. COOK", signed: 6, expected: 6, status: "COMPLETE", missing: false, absences: 0, requiredByOperator: true, inPacket: true, agenda: ["INSPECT PPE BEFORE ISSUE"], notes: "", attendance: [] },
  { id: "TT-2026-0038", date: "JUN 9", dateOn: "2026-06-09", topic: "HOT WORK PERMIT PROCEDURES", location: "AVALON 3-5H", facilitator: "T. WHITLOCK", signed: 4, expected: 6, status: "COMPLETE · 2 ABSENT", missing: false, absences: 2, requiredByOperator: true, inPacket: true, agenda: ["HOT WORK PERMIT"], notes: "", attendance: [] },
  { id: "TT-2026-0037", date: "JUN 8", dateOn: "2026-06-08", topic: "H2S EMERGENCY PROCEDURES", location: "LEONARD 2-8H", facilitator: "D. REED", signed: 8, expected: 8, status: "COMPLETE", missing: false, absences: 0, requiredByOperator: true, inPacket: true, agenda: ["ALARM SET POINTS"], notes: "", attendance: [] },
  { id: "TT-2026-0036", date: "JUN 5", dateOn: "2026-06-05", topic: "CONFINED SPACE ENTRY", location: "DELAWARE 6-5H", facilitator: "C. HOLLIS", signed: 9, expected: 9, status: "COMPLETE", missing: false, absences: 0, requiredByOperator: true, inPacket: true, agenda: ["ATTENDANT"], notes: "", attendance: [] },
  { id: "TT-2026-0035", date: "JUN 3", dateOn: "2026-06-03", topic: "PPE INSPECTION REQUIREMENTS", location: "CLINE 4-6H", facilitator: "L. ORTEGA", signed: 11, expected: 11, status: "COMPLETE", missing: false, absences: 0, requiredByOperator: false, inPacket: true, agenda: ["PPE"], notes: "", attendance: [] },
  { id: "TT-2026-0034", date: "JUN 1", dateOn: "2026-06-01", topic: "MONTHLY SAFETY MEETING · JUNE", location: "MAIN YARD", facilitator: "S. NGUYEN", signed: 11, expected: 11, status: "COMPLETE", missing: false, absences: 0, requiredByOperator: false, inPacket: true, agenda: ["MONTHLY REVIEW"], notes: "", attendance: [] },
];

export const acknowledgementSeed = (): AckRow[] => [
  { name: "T. WHITLOCK", sent: "JUN 1", viewed: "JUN 2", acknowledged: "—", outstandingDays: 5, status: "OUTSTANDING" },
  { name: "K. OSEI", sent: "JUN 1", viewed: "—", acknowledged: "—", outstandingDays: 5, status: "NOT VIEWED" },
  { name: "A. COOK", sent: "JUN 1", viewed: "JUN 1", acknowledged: "JUN 2", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "R. SALINAS", sent: "JUN 1", viewed: "JUN 1", acknowledged: "JUN 1", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "S. NGUYEN", sent: "JUN 1", viewed: "JUN 1", acknowledged: "JUN 1", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "C. HOLLIS", sent: "JUN 1", viewed: "JUN 1", acknowledged: "JUN 1", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "D. REED", sent: "JUN 1", viewed: "JUN 1", acknowledged: "JUN 2", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "L. ORTEGA", sent: "JUN 1", viewed: "JUN 2", acknowledged: "JUN 2", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "P. GRANT", sent: "JUN 1", viewed: "JUN 2", acknowledged: "JUN 3", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "J. MARTINEZ", sent: "JUN 1", viewed: "JUN 3", acknowledged: "JUN 3", outstandingDays: 0, status: "ACKNOWLEDGED" },
  { name: "E. WATSON", sent: "JUN 1", viewed: "JUN 4", acknowledged: "JUN 5", outstandingDays: 0, status: "VIEWED" },
];

export const rootCauseSeed = () => ({
  incidentId: "INC-4403",
  investigator: "J. MARTINEZ",
  method: "5 WHYS",
  whys: [
    { q: "WHY 1 · WHY WAS THE HAND CAUGHT?", a: "THE SLING SWUNG FREE WHILE HIS HAND WAS ON THE FLANGE" },
    { q: "WHY 2 · WHY WAS HIS HAND ON THE LOAD?", a: "THERE WAS NO TAG LINE TO GUIDE THE SKID" },
    { q: "WHY 3 · WHY WAS THERE NO TAG LINE?", a: "THE RIG-UP KIT WAS RESTOCKED WITHOUT ONE" },
    { q: "WHY 4 · WHY WASN'T THAT CAUGHT?", a: "THE RIG-UP CHECKLIST DOESN'T LIST TAG LINES" },
    { q: "WHY 5 · WHY DOESN'T THE CHECKLIST LIST IT?", a: "THE CHECKLIST HASN'T BEEN REVIEWED SINCE 2024" },
  ],
  statement: "RIG-UP KITS AREN'T CHECKED FOR TAG LINES, SO CREWS GUIDE LOADS BY HAND",
  factors: [
    { group: "PEOPLE", text: "HAND ON THE LOAD WITHOUT AUTHORIZATION" },
    { group: "EQUIPMENT", text: "NO TAG LINE IN THE RIG-UP KIT" },
    { group: "PROCESS", text: "RIG-UP JSA TEMPLATE DOESN'T LIST PINCH POINTS" },
    { group: "ENVIRONMENT", text: "GUSTS TO 25 MPH DURING THE LIFT" },
    { group: "MANAGEMENT", text: "RIG-UP CHECKLIST NOT REVIEWED SINCE 2024" },
  ],
  complete: false,
});

export const safetyDashboardSeed = () => ({
  blocked: [
    { name: "T. WHITLOCK", truck: "TRUCK 11", reason: "JSA INCOMPLETE" },
    { name: "P. GRANT", truck: "TRUCK 09", reason: "HOT WORK PERMIT PENDING" },
    { name: "K. OSEI", truck: "TRUCK 05", reason: "JSA INCOMPLETE" },
    { name: "A. COOK", truck: "TRUCK 10", reason: "JSA INCOMPLETE" },
  ],
  record: { daysSince: 3, since: "SINCE JUN 10 · INC-4403", trir: 83.3, recordables: 4, hours: "9,600 H · 12 MO", dart: 41.7, dartCases: 2 },
  incidents: { logged: 38, investigating: 5, recordable: 4, closed: 29 },
  leading: { bbs: "4/11", inspections: "85%", training: "11/11", jsaRejected: 5 },
  behaviours: [
    { name: "LINE OF FIRE", open: 2, state: "OPEN" },
    { name: "PPE USE", open: 0, state: "CLOSED" },
    { name: "HOUSEKEEPING", open: 0, state: "CLOSED" },
    { name: "LIFTING", open: 1, state: "OPEN" },
    { name: "BARRICADES", open: 0, state: "CLOSED" },
  ],
  documents: { submitted: "90%", missing: 7, expiring: 3, mismatch: 2 },
  reports: [
    { name: "SAFETY OBSERVATION · JUN", to: "ISN & VERIFORCE", due: "JUL 5", status: "NOT GENERATED" },
    { name: "SAFETY STATISTICS · Q2", to: "REPORT TYPE NOT BUILT", due: "JUL 10", status: "NOT BUILT" },
  ],
});
