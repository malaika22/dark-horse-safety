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
  /** Policy code the row belongs to. */
  policy?: string;
};

export type RootCause = {
  incidentId: string;
  investigator: string;
  method: string;
  whys: Array<{ q: string; a: string }>;
  statement: string;
  factors: Array<{ group: string; text: string }>;
  complete: boolean;
};

export type SafetyDashboard = {
  blocked: Array<{ name: string; truck: string; reason: string }>;
  record: { daysSince: number | null; since: string; trir: number; recordables: number; hours: string; dart: number; dartCases: number };
  incidents: { logged: number; investigating: number; recordable: number; closed: number };
  leading: { bbs: string; inspections: string; training: string; jsaRejected: number; cycle?: string };
  behaviours: Array<{ name: string; open: number; state: string }>;
  documents: { submitted: string; missing: number; expiring: number; mismatch: number };
  reports: Array<{ name: string; to: string; due: string; status: string }>;
};

/** Until the database sync has run: zeros, never sample figures. */
export const emptySafetyDashboard = (): SafetyDashboard => ({
  blocked: [],
  record: { daysSince: null, since: '—', trir: 0, recordables: 0, hours: '—', dart: 0, dartCases: 0 },
  incidents: { logged: 0, investigating: 0, recordable: 0, closed: 0 },
  leading: { bbs: '—', inspections: '—', training: '—', jsaRejected: 0 },
  behaviours: [],
  documents: { submitted: '—', missing: 0, expiring: 0, mismatch: 0 },
  reports: [],
});
