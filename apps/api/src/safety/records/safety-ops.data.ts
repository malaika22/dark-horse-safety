export type CorrectiveAction = {
  id: string;
  source: string;
  sourceRef: string;
  description: string;
  owner: string;
  /** User id of the owner when one was picked from the app's users; client rows have none. */
  ownerId?: string;
  /** The owner as the client's incident form has the name (`owner` is short). */
  ownerName?: string;
  /** YYYY-MM-DD: the source form's date (client rows) or the day the action was created. */
  assignedOn: string;
  due: string;
  dueOn: string;
  overdueDays: number;
  dueThisWeek: boolean;
  verification: string;
  /** OPEN · PENDING CLOSURE · CLOSED (verified) · RECORDED (written on the incident form, never verified). */
  status: string;
  open: boolean;
  /** From the client's records: read-only. */
  client?: boolean;
  /** Text may hold injury/medical detail: only admins get it. */
  restricted?: boolean;
  summary: string;
  equipment: string;
  evidence: Array<{ name: string; meta: string; by?: string; at?: string }>;
  note: string;
  history: Array<{ text: string; meta: string; by?: string; at?: string }>;
  completedById?: string;
  completedBy?: string;
  completedAt?: string;
  verifiedBy?: string;
  verifiedAt?: string;
};

export type AuditItem = {
  id: string;
  text: string;
  /** The client's answer (YES · NO · NOT APPLICABLE); blank on a finding added in the app. */
  answer: string;
  /** OPEN (failed, not closed) · CLOSED · PASS · N/A. */
  status: string;
  action?: string;
  evidence?: Array<{ note: string; by: string; at: string }>;
  addedBy?: string;
  addedAt?: string;
  closedBy?: string;
  closedAt?: string;
};

export type AuditDetail = {
  /** The people whose names are shown short, as the form has them. */
  names?: { auditor?: string; employeeAudited?: string };
  wo: string;
  employeeAudited: string;
  asset: string;
  company: string;
  comments: string;
  issues: string[];
  fields: Array<{ label: string; value: string }>;
  signers: Array<{ role: string; name: string }>;
  checks: Array<{ check: string; serial: string; condition: string; answers: Array<{ label: string; value: string }> }>;
};

export type AuditRecord = {
  id: string;
  /** The form the audit was written on. */
  name: string;
  type: string;
  auditor: string;
  /** YYYY-MM-DD. */
  dateOn: string;
  scope: string;
  /** Failed answers (plus findings added in the app). */
  findings: number;
  /** Checklist questions answered. */
  questions: number;
  open: number;
  status: string;
  /** The status written on the client's form (ISSUES FOUND · NO ISSUES), '' when none. */
  formStatus: string;
  client?: boolean;
  items: AuditItem[];
  /** Packed while listed; unpacked when one audit is opened. */
  detail?: AuditDetail;
  history?: Array<{ text: string; by: string; at: string }>;
};

export type ToolboxTalk = {
  id: string;
  date: string;
  dateOn: string;
  /** The client's roster number, e.g. "2021 26000068-TR". */
  rosterNumber?: string;
  /** The client's form: TRAINING ROSTER / VIRTUAL TRAINING ROSTER. */
  source?: string;
  /** Set on client rosters: why they can't be changed. */
  readOnlyReason?: string;
  /** Who changed the meeting and when. */
  history?: Array<{ text: string; meta: string }>;
  topic: string;
  location: string;
  facilitator: string;
  /** The facilitator as the client's roster has the name (`facilitator` is short). */
  instructor?: string;
  signed: number;
  /** 0 when no expected count was recorded. */
  expected: number;
  status: string;
  missing: boolean;
  absences: number;
  requiredByOperator: boolean;
  inPacket: boolean;
  agenda: string[];
  notes: string;
  attendance: Array<{ id?: string; /** On the client's rosters; an attendee added here is a typed name. */ employeeId?: string; name: string; company?: string; signed: boolean; time: string; gps: string; method: string; role: string }>;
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
  /** Who saved or completed it, and when. */
  meta?: string;
  /** "FROM THE CLIENT FORM" when the statement is the form's own root cause. */
  source?: string;
  /** Why it can't be edited (client history), else null. */
  readOnly?: string | null;
};

export type SafetyDashboard = {
  /** Rolling 12 months: recordables in the window ÷ hours worked in it. Rates are null with no hours, or while incidents are unclassified. */
  record: {
    daysSince: number | null;
    since: string;
    trir: number | null;
    dart: number | null;
    recordables: number;
    ytd: number;
    unclassified: number;
    hours: string | null;
    dartCases: number;
  };
  incidents: { logged: number; open: number; recordable: number; closed: number; noStatus: number };
  leading: { bbs: string; inspections: string; training: string; jsaRejected: number; cycle?: string };
  /** At-risk BBS cards in the last 30 yard days, by at-risk item. */
  behaviours: { from: string; to: string; cards: number; items: Array<{ name: string; count: number }> };
  documents: { submitted: string; missing: number; expiring: number; mismatch: number };
};
