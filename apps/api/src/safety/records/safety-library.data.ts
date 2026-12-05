export type SafetyPolicy = {
  id: string;
  code: string;
  name: string;
  version: string;
  effectiveDate: string;
  effectiveOn: string;
  category: string;
  acknowledged: number;
  required: number;
  lastRevised: string;
  revisedOn: string;
  status: "ACTIVE" | "REVISION DRAFT" | "ARCHIVED";
  owner: string;
  pendingAck: boolean;
  updatedThisMonth: boolean;
  draft: boolean;
  note: string;
  content: Array<{ heading: string; body: string }>;
  audience: string;
  reack: boolean;
  deadline: string;
  versions: Array<{ version: string; date: string; state: string; ack: string; owner: string }>;
};

export type OshaCase = {
  id: string;
  year: number;
  employee: string;
  title: string;
  date: string;
  where: string;
  description: string;
  classification: "DAYS AWAY" | "OTHER RECORDABLE" | "RESTRICTED / TRANSFER" | "DEATH";
  daysAway: number;
  daysRestricted: number;
  injuryType: string;
  privacy: boolean;
  incidentId: string;
  location: string;
};

export const POLICY_SUMMARY = {
  active: 12,
  activeMeta: "ACROSS 6 CATEGORIES",
  pending: 3,
  pendingMeta: "10 SIGN-OFFS OUTSTANDING",
  updated: 1,
  updatedMeta: "VEHICLE SAFETY · JUN 10",
};

const h2sContent = [
  { heading: "1. Purpose", body: "Protect every employee from hydrogen sulfide exposure on Permian Basin sites." },
  { heading: "2. Personal monitors", body: "Wear a calibrated personal H2S monitor on every job. Bump-test before each shift; calibrate every 180 days." },
  { heading: "3. Alarm response · changed in v3.2", body: "Low alarm 10 ppm: stop work, move upwind, notify your supervisor. High alarm 15 ppm: evacuate to the muster point and call 911 if anyone is down." },
  { heading: "4. Rescue", body: "Never enter to rescue without SCBA and a standby person." },
  { heading: "5. Drills", body: "One H2S drill per site each quarter, logged as a toolbox talk." },
];

function policy(row: Omit<SafetyPolicy, "content" | "audience" | "reack" | "deadline" | "versions"> & Partial<Pick<SafetyPolicy, "content" | "audience" | "reack" | "deadline" | "versions">>): SafetyPolicy {
  return {
    audience: "ALL EMPLOYEES · 11",
    reack: true,
    deadline: "7 DAYS FROM PUBLISH",
    content: [{ heading: "1. Purpose", body: `${row.name} applies to every Dark Horse crew.` }],
    versions: [{ version: row.version, date: row.effectiveDate, state: "PUBLISHED", ack: `${row.acknowledged}/${row.required} ACKNOWLEDGED`, owner: row.owner }],
    ...row,
  };
}

export function policySeed(): SafetyPolicy[] {
  return [
    policy({ id: "POL-011", code: "POL-011", name: "VEHICLE SAFETY POLICY", version: "V2.1", effectiveDate: "JUN 10, 2026", effectiveOn: "2026-06-10", category: "VEHICLE SAFETY", acknowledged: 6, required: 11, lastRevised: "JUN 10", revisedOn: "2026-06-10", status: "ACTIVE", owner: "C. RUIZ", pendingAck: true, updatedThisMonth: true, draft: false, note: "UPDATED · LOW ACKNOWLEDGEMENT" }),
    policy({ id: "POL-004", code: "POL-004", name: "CONFINED SPACE ENTRY PROCEDURE", version: "V1.4", effectiveDate: "MAR 1, 2026", effectiveOn: "2026-03-01", category: "CONFINED SPACE", acknowledged: 8, required: 11, lastRevised: "MAR 1", revisedOn: "2026-03-01", status: "ACTIVE", owner: "C. RUIZ", pendingAck: true, updatedThisMonth: false, draft: false, note: "" }),
    policy({ id: "POL-006", code: "POL-006", name: "H2S EMERGENCY RESPONSE PLAN", version: "V3.2", effectiveDate: "JUN 1, 2026", effectiveOn: "2026-06-01", category: "H2S SAFETY", acknowledged: 9, required: 11, lastRevised: "MAY 28", revisedOn: "2026-05-28", status: "ACTIVE", owner: "C. RUIZ", pendingAck: true, updatedThisMonth: false, draft: false, note: "ALARM SET POINTS 10 / 15 PPM", content: h2sContent, versions: [
      { version: "V3.2", date: "JUN 1, 2026", state: "PUBLISHED", ack: "9 / 11 ACKNOWLEDGED", owner: "C. RUIZ" },
      { version: "V3.1", date: "JAN 14, 2026", state: "ARCHIVED", ack: "11 / 11 ACKNOWLEDGED", owner: "C. RUIZ" },
      { version: "V3.0", date: "AUG 3, 2025", state: "ARCHIVED", ack: "10 / 11 ACKNOWLEDGED", owner: "C. RUIZ" },
    ] }),
    policy({ id: "POL-002", code: "POL-002", name: "PPE REQUIREMENTS", version: "V2.0", effectiveDate: "APR 15, 2026", effectiveOn: "2026-04-15", category: "PPE", acknowledged: 11, required: 11, lastRevised: "APR 15", revisedOn: "2026-04-15", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "" }),
    policy({ id: "POL-009", code: "POL-009", name: "FALL PROTECTION", version: "V2.0", effectiveDate: "APR 6, 2026", effectiveOn: "2026-04-06", category: "PPE", acknowledged: 11, required: 11, lastRevised: "APR 6", revisedOn: "2026-04-06", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "" }),
    policy({ id: "POL-007", code: "POL-007", name: "LIFTING AND RIGGING", version: "V2.0", effectiveDate: "MAR 2, 2026", effectiveOn: "2026-03-02", category: "GENERAL", acknowledged: 11, required: 11, lastRevised: "MAR 2", revisedOn: "2026-03-02", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "" }),
    policy({ id: "POL-008", code: "POL-008", name: "HOT WORK PERMIT PROCEDURE", version: "V3.0", effectiveDate: "FEB 9, 2026", effectiveOn: "2026-02-09", category: "GENERAL", acknowledged: 11, required: 11, lastRevised: "FEB 9", revisedOn: "2026-02-09", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "" }),
    policy({ id: "POL-001", code: "POL-001", name: "EMERGENCY ACTION PLAN", version: "V4.1", effectiveDate: "JAN 20, 2026", effectiveOn: "2026-01-20", category: "EMERGENCY RESPONSE", acknowledged: 11, required: 11, lastRevised: "JAN 20", revisedOn: "2026-01-20", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "MUSTER POINTS BY SITE" }),
    policy({ id: "POL-003", code: "POL-003", name: "HAZARD COMMUNICATION", version: "V3.0", effectiveDate: "JAN 5, 2026", effectiveOn: "2026-01-05", category: "GENERAL", acknowledged: 11, required: 11, lastRevised: "JAN 5", revisedOn: "2026-01-05", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "" }),
    policy({ id: "POL-005", code: "POL-005", name: "STOP WORK AUTHORITY", version: "V2.0", effectiveDate: "JAN 5, 2026", effectiveOn: "2026-01-05", category: "GENERAL", acknowledged: 11, required: 11, lastRevised: "JAN 5", revisedOn: "2026-01-05", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "" }),
    policy({ id: "POL-010", code: "POL-010", name: "LOCKOUT / TAGOUT", version: "V3.0", effectiveDate: "SEP 15, 2025", effectiveOn: "2025-09-15", category: "GENERAL", acknowledged: 11, required: 11, lastRevised: "SEP 15, 2025", revisedOn: "2025-09-15", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: true, note: "V4 IN DRAFT · CA-2044" }),
    policy({ id: "POL-012", code: "POL-012", name: "DRUG AND ALCOHOL POLICY", version: "V3.0", effectiveDate: "JUL 1, 2025", effectiveOn: "2025-07-01", category: "GENERAL", acknowledged: 11, required: 11, lastRevised: "JUL 1, 2025", revisedOn: "2025-07-01", status: "ACTIVE", owner: "C. RUIZ", pendingAck: false, updatedThisMonth: false, draft: false, note: "REVIEW DUE JUL 1" }),
  ];
}

export function oshaSeed(): OshaCase[] {
  return [
    { id: "2026-004", year: 2026, employee: "R. SALINAS", title: "FIELD TECH", date: "JUN 10", where: "BONE SPRING 8-2H", description: "LEFT HAND CRUSHED BETWEEN FLANGE AND CHAIN SLING; TWO FRACTURED FINGERS", classification: "DAYS AWAY", daysAway: 2, daysRestricted: 3, injuryType: "INJURY", privacy: false, incidentId: "INC-4403", location: "BONE SPRING" },
    { id: "2026-003", year: 2026, employee: "E. WATSON", title: "FIELD TECH", date: "JUN 6", where: "LEONARD 2-8H", description: "FINGERTIP AMPUTATION, RIGHT INDEX FINGER, CAUGHT IN BARRICADE GATE HINGE", classification: "DAYS AWAY", daysAway: 5, daysRestricted: 0, injuryType: "INJURY", privacy: false, incidentId: "INC-4407", location: "LEONARD" },
    { id: "2026-002", year: 2026, employee: "A. COOK", title: "FIELD TECH", date: "MAR 18", where: "AVALON 3-3H", description: "BACK STRAIN LIFTING A 90 LB VALVE; PRESCRIPTION MUSCLE RELAXANT", classification: "OTHER RECORDABLE", daysAway: 0, daysRestricted: 0, injuryType: "INJURY", privacy: false, incidentId: "INC-4215", location: "AVALON" },
    { id: "2026-001", year: 2026, employee: "K. OSEI", title: "FIELD TECH", date: "JAN 22", where: "WOLFCAMP 9-7H", description: "FOREARM LACERATION FROM A STRAPPING BAND; 4 STITCHES", classification: "OTHER RECORDABLE", daysAway: 0, daysRestricted: 0, injuryType: "INJURY", privacy: false, incidentId: "INC-4102", location: "WOLFCAMP" },
  ];
}

export const OSHA_COMPANY = {
  name: "DARK HORSE DISPLAY · MIDLAND YARD",
  address: "2901 W INDUSTRIAL AVE · MIDLAND · TX 79701",
  naics: "213112 · SIC 1389",
  employees: 15,
  hoursYtd: 4430,
  hoursRolling: 9600,
  certifyBy: "FEB 1, 2027",
  certifier: "COMPANY EXECUTIVE",
  postWindow: "FEB 1 – APR 30, 2027",
};
