import type { RecordKind } from '../../forms/form-records';

export type ComplianceDoc = {
  id: string;
  /** The word its form page has in the address (forms/form-records): /forms/air~<number>. */
  kind: Extract<RecordKind, 'air' | 'site' | 'submittal'>;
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
  /** The hour it was sent, as the client's form has it. */
  submittedTime?: string | null;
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
  /** The people whose names are shown short, as the form has them. */
  names?: { investigator?: string; supervisor?: string };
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
  /** A draft as it was typed, so it can be opened again, and the user whose draft it is. Gone once it is reported. */
  draft?: { byId: string; form: object };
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
  /** On client cards: the full name, customer and site as the card has them. */
  observerName?: string;
  customer?: string;
  site?: string;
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
  signatures?: Array<{ name: string; meta: string; url?: string }>;
  gps: string;
  comment: string;
};
