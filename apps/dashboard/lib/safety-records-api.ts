import { api } from "@/lib/api";
import type { RecordPages } from "@/lib/record-pages";

type ApiData<T> = { data: T };

export type ComplianceSummary = {
  required: number;
  requiredMeta: string;
  blocksPayroll: number;
  blocksMeta: string;
  missing: number;
  missingMeta: string;
  expired: number;
  expiredMeta: string;
  mismatch: number;
  mismatchMeta: string;
  /** Forms with an item OUT OF SERVICE / REQUIRES REPAIR / REQUIRES SERVICE / FAIL. */
  actionNeeded: number;
};

export type ComplianceDoc = {
  id: string;
  woNumber: string;
  documentType: string;
  customer: string;
  formNumber: string | null;
  gps: string | null;
  /** CLIENT FORM, DEVON SUBMITTAL or PAPER SUBMITTAL for the client's own forms. */
  source: string | null;
  technician?: string;
  status: string;
  blocksPayroll: boolean;
  missing: boolean;
  expiring: boolean;
  mismatch: boolean;
  submittedAt: string;
  /** The earliest readable expiry / due date as written on the form, and that day (YYYY-MM-DD). */
  expiresAt: string | null;
  expiresOn?: string | null;
  /** Detail only. */
  links?: RecordPages;
  /** Detail only: why it can't be changed (the client's own form). */
  readOnlyReason?: string | null;
  detail: {
    subtitle: string;
    badges: string[];
    payrollBanner: string | null;
    mismatchBanner: string | null;
    fileName: string;
    preview: Array<{ label: string; value: string; highlight?: boolean }>;
    fields: Array<{ label: string; value: string; badge?: string }>;
    versions: Array<{ name: string; meta: string; state: string; url?: string }>;
    photos?: Array<{ url: string; name: string; meta: string }>;
    table?: { title: string; columns: string[]; rows: string[][] } | null;
    audit: Array<{ title: string; meta: string; badge?: string }>;
  };
};

export type IncidentSummary = {
  open: number;
  investigating: number;
  openMeta: string;
  nearMiss: number;
  nearMissMeta: string;
  recordable: number;
  recordableMeta: string;
  daysSince: number | null;
  daysMeta: string;
  overdue: number;
  overdueMeta: string;
};

export type IncidentRecord = {
  id: string;
  location: string;
  well: string;
  customer: string;
  type: string;
  date: string;
  severity: string;
  investigator: string;
  /** The people whose names are shown short, as the form has them. */
  names?: { investigator?: string; supervisor?: string };
  links?: RecordPages;
  rootCause: string;
  action: string;
  status: string;
  open: boolean;
  nearMiss: boolean;
  recordable: boolean;
  overdue: boolean;
  daysOpen: number;
  /** "handoff": the client's own record. */
  source?: string;
  /** Investigation due day (YYYY-MM-DD), when one was set. */
  due?: string;
  /** Why changes are refused (client history), else null. */
  readOnly?: string | null;
  notes?: Array<{ text: string; meta: string }>;
  position?: number;
  total?: number;
  previousId?: string | null;
  nextId?: string | null;
  detail: {
    headline: string;
    /** Incident date (YYYY-MM-DD) or the ISO timestamp entered. */
    when: string;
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

/** An incidents list row: the list fields only (the detail comes from the incident itself). */
export type IncidentListRow = Omit<IncidentRecord, "detail">;

export type BbsSummary = {
  thisWeek: number;
  followUp: number;
  thisWeekMeta: string;
  safe: number;
  safeMeta: string;
  atRisk: number;
  atRiskMeta: string;
  retrains: number;
  retrainsMeta: string;
  closed: number;
  closedMeta: string;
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
  dateOn?: string;
  well: string;
  behavior: string;
  jobType?: string;
  readOnlyReason?: string;
  history?: Array<{ text: string; meta: string }>;
  followUp: string;
  followStatus: string;
  status: "SAFE" | "AT-RISK";
  closed: boolean;
  retrain: boolean;
  items: number;
  pass: number;
  atRiskCount: number;
  na: number;
  scorecard: Array<{ group: string; rows: Array<{ label: string; result: "PASS" | "AT-RISK" | "N/A" }> }>;
  follow: {
    type: "COACHING" | "RETRAIN" | "WORK ORDER" | "NONE";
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

export type BbsCardLine = { id: string; dateOn: string; atRisk: boolean; observer: string; customer: string; site: string };

type Named = { id: string; name: string };
export type BbsJob = { id: string; code: string; jobType: string | null; customer: Named; location: Named | null };

/** What one card is matched to, by exact name and day: a card names no job and carries no ids. */
export type BbsLinks = {
  observerId: string | null;
  customer: Named | null;
  customersWithName: number;
  /** `own`: the site belongs to the card's customer; otherwise it only has the same name. */
  site: (Named & { customer: Named; own: boolean }) | null;
  /** `exact`: same customer, site and day. `near`: the same day and one of the two, only when nothing is exact. */
  job: { exact: BbsJob[]; near: Array<BbsJob & { same: "customer" | "site" }> };
  sameObserver: BbsCardLine[];
  samePlace: BbsCardLine[];
};

function q(params?: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  Object.entries(params ?? {}).forEach(([key, value]) => {
    if (value) search.set(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : "";
}

/** One customer with work orders in the month (or a packet generated for it); id is null until generated. */
export type CompliancePacket = {
  id: string | null;
  customerId: string;
  customerName: string;
  packetType: string;
  period: string;
  periodLabel: string;
  workOrders: number;
  status: "NOT_GENERATED" | "READY" | "SENT";
  itemCount: number | null;
  contents: {
    workOrders: number;
    jsas: number;
    permits: number;
    otherForms: number;
    airQualityReports: number;
    siteEquipmentInspections: number;
  } | null;
  format: string | null;
  contactEmail: string | null;
  generatedAt: string | null;
  generatedBy: string | null;
  sentAt: string | null;
  sentBy: string | null;
};

export type CompliancePacketsResponse = {
  period: string;
  periodLabel: string;
  /** The yard month of the newest work order on file. */
  latestPeriod: string | null;
  items: CompliancePacket[];
  kpi: { customers: number; notGenerated: number; ready: number; sent: number };
  total: number;
  page: number;
  pageSize: number;
  syncedAt: string;
};

export const safetyRecordsApi = {
  compliancePackets: (params?: Record<string, string | undefined>) =>
    api.get<{ data: CompliancePacketsResponse }>(`/safety/compliance-packets${q(params)}`),
  generateCompliancePacket: (body: { customerId: string; period: string }) =>
    api.post<{ data: CompliancePacket }>(`/safety/compliance-packets/generate`, body),
  exportCompliancePacket: (id: string) =>
    api.get<{ data: { csv: string; filename: string } }>(`/safety/compliance-packets/${id}/export`),
  markCompliancePacketSent: (id: string) =>
    api.post<{ data: CompliancePacket }>(`/safety/compliance-packets/${id}/mark-sent`, {}),
  documents(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: ComplianceSummary; items: ComplianceDoc[]; total: number; page: number; pageSize: number; filters: { types: string[]; statuses: string[]; customers: string[]; workOrders: string[] } }>>(
      `/safety/compliance-documents${q(params)}`,
    );
  },
  document(id: string) {
    return api.get<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${encodeURIComponent(id)}`);
  },
  /** Every document in the list's current view (filters, search, sort) as CSV. */
  exportDocuments(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ csv: string; filename: string }>>(`/safety/compliance-documents/export${q(params)}`);
  },
  resolveDocument(id: string) {
    return api.post<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${id}/resolve`, {});
  },
  incidents(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: IncidentSummary; items: IncidentListRow[]; total: number; drafts: number; employees: string[]; types?: string[]; locations?: string[] }>>(
      `/safety/incidents${q(params)}`,
    );
  },
  saveIncidentDraft(body: IncidentReport) {
    return api.post<ApiData<IncidentRecord>>("/safety/incidents/drafts", body);
  },
  reportIncident(body: IncidentReport) {
    return api.post<ApiData<{ incident: IncidentRecord; actions: CorrectiveAction[] }>>("/safety/incidents", body);
  },
  /** Injury details are for admins; others get "Only admins can see this" there. */
  incident(id: string) {
    return api.get<ApiData<IncidentRecord>>(`/safety/incidents/${encodeURIComponent(id)}`);
  },
  addWitness(id: string, body: { name: string; statement: string }) {
    return api.post<ApiData<IncidentRecord>>(`/safety/incidents/${encodeURIComponent(id)}/witnesses`, body);
  },
  addCorrective(id: string, body: { text: string; owner: string }) {
    return api.post<ApiData<IncidentRecord>>(`/safety/incidents/${encodeURIComponent(id)}/corrective-actions`, body);
  },
  closeIncident(id: string) {
    return api.post<ApiData<IncidentRecord>>(`/safety/incidents/${encodeURIComponent(id)}/close`, {});
  },
  bbs(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: BbsSummary; items: BbsRecord[]; total: number; page: number; pageSize: number }>>(
      `/safety/bbs${q(params)}`,
    );
  },
  exportBbs(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ csv: string; filename: string }>>(`/safety/bbs/export${q(params)}`);
  },
  observation(id: string) {
    return api.get<ApiData<BbsRecord & { links: BbsLinks }>>(`/safety/bbs/${encodeURIComponent(id)}`);
  },
  followUp(id: string, body: { type: BbsRecord["follow"]["type"]; assignedTo?: string; dueDate?: string }) {
    return api.post<ApiData<BbsRecord>>(`/safety/bbs/${encodeURIComponent(id)}/follow-up`, body);
  },
  resolveDocumentWith(id: string, body: { resolution: string; reason: string }) {
    return api.post<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${id}/resolve`, body);
  },
  requestDocument(id: string) {
    return api.post<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${id}/request`, {});
  },
  waiveDocument(id: string, reason: string) {
    return api.post<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${id}/waive`, { reason });
  },
  policies(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: PolicySummary; items: SafetyPolicy[]; total: number; filters: { categories: string[]; statuses: string[]; owners: string[] } }>>(`/safety/policies${q(params)}`);
  },
  policy(id: string) {
    return api.get<ApiData<SafetyPolicy>>(`/safety/policies/${id}`);
  },
  archivePolicy(id: string) {
    return api.post<ApiData<SafetyPolicy>>(`/safety/policies/${id}/archive`, {});
  },
  publishPolicy(id: string) {
    return api.post<ApiData<SafetyPolicy>>(`/safety/policies/${id}/publish`, {});
  },
  updatePolicy(id: string, body: { audience?: string; reack?: boolean; deadline?: string }) {
    return api.post<ApiData<SafetyPolicy>>(`/safety/policies/${id}/settings`, body);
  },
  osha(params?: Record<string, string | undefined>) {
    return api.get<ApiData<OshaLog>>(`/safety/osha${q(params)}`);
  },
  /** Sets or clears a privacy case (the API refuses the state it already has). */
  markPrivacy(id: string, privacy: boolean) {
    return api.post<ApiData<Pick<OshaCase, "id" | "privacy" | "history">>>(`/safety/osha/${id}/privacy`, { privacy });
  },
  addOshaCase(body: { incidentId: string; classification: string; daysAway?: number; daysRestricted?: number; injuryType?: string }) {
    return api.post<ApiData<OshaCase>>("/safety/osha/cases", body);
  },
  /** Admins only, once the year has ended; the certifier is the signed-in admin. */
  certify300A(year: number, body: { title: string }) {
    return api.post<ApiData<{ name: string; title: string; date: string }>>(`/safety/osha/${year}/certify`, body);
  },
  /** The signed-in user is the auditor; the audit is dated today. */
  createAudit(body: { name: string; type?: string; scope?: string }) {
    return api.post<ApiData<AuditRecord>>("/safety/audits", body);
  },
  createTalk(body: { topic: string; date?: string; location?: string; facilitator?: string; expected?: number }) {
    return api.post<ApiData<ToolboxTalk>>("/safety/toolbox-talks", body);
  },
  createObservation(body: { technician: string; behavior: string; truck?: string; well?: string; atRisk?: boolean; comment?: string }) {
    return api.post<ApiData<BbsRecord>>("/safety/bbs", body);
  },
  closeObservation(id: string) {
    return api.post<ApiData<BbsRecord>>(`/safety/bbs/${encodeURIComponent(id)}/close`, {});
  },
  createPolicy(body: { name: string; category?: string; owner?: string }) {
    return api.post<ApiData<SafetyPolicy>>("/safety/policies", body);
  },
  setRecordable(id: string, recordable: boolean) {
    return api.post<ApiData<IncidentRecord>>(`/safety/incidents/${encodeURIComponent(id)}/recordable`, { recordable });
  },
  replaceDocument(id: string, body: { fileName: string; url: string }) {
    return api.post<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${encodeURIComponent(id)}/replace`, body);
  },
  dashboard() {
    return api.get<ApiData<SafetyDashboard>>("/safety/dashboard");
  },
  actions(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: ActionSummary; items: CorrectiveAction[]; total: number; owners?: string[] }>>(`/safety/corrective-actions${q(params)}`);
  },
  /** Injury and medical text is for admins; others get "Only admins can see this" there. */
  action(id: string) {
    return api.get<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${encodeURIComponent(id)}`);
  },
  /** The signed-in user verifies; the API refuses the person who completed or owns it. */
  verifyAction(id: string, body: { note?: string }) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${encodeURIComponent(id)}/verify`, body);
  },
  extendAction(id: string, reason: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${encodeURIComponent(id)}/extend`, { reason });
  },
  rejectAction(id: string, reason: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${encodeURIComponent(id)}/reject`, { reason });
  },
  /** `note` is the completion evidence. */
  completeAction(id: string, note: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${encodeURIComponent(id)}/complete`, { note });
  },
  reassignAction(id: string, ownerId: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${encodeURIComponent(id)}/reassign`, { ownerId });
  },
  createAction(body: { description: string; owner?: string; ownerId?: string; source?: string; sourceRef?: string; due?: string }) {
    return api.post<ApiData<CorrectiveAction>>("/safety/corrective-actions", body);
  },
  audits(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: AuditSummary; items: AuditRecord[]; total: number; auditors?: string[] }>>(`/safety/audits${q(params)}`);
  },
  audit(id: string) {
    return api.get<ApiData<AuditRecord>>(`/safety/audits/${encodeURIComponent(id)}`);
  },
  /** Photos and signatures of a client audit, through the media controller. */
  auditPhotos(id: string) {
    return api.get<ApiData<Array<{ url: string; kind: string | null; formName: string | null; columnName: string | null }>>>(`/media/record?table=dhs_safety_seed&id=${encodeURIComponent(id)}`);
  },
  addFinding(id: string, text: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${encodeURIComponent(id)}/findings`, { text });
  },
  closeFinding(id: string, findingId: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${encodeURIComponent(id)}/findings/${findingId}/close`, {});
  },
  addFindingEvidence(id: string, findingId: string, note: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${encodeURIComponent(id)}/findings/${findingId}/evidence`, { note });
  },
  closeAudit(id: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${encodeURIComponent(id)}/close`, {});
  },
  reportCatalogue() {
    return api.get<ApiData<ReportCatalogue>>("/safety/report-catalogue");
  },
  runReport(id: string) {
    return api.post<ApiData<ReportCatalogue>>(`/safety/report-catalogue/${id}/run`, {});
  },
  reportsHub(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: HubSummary; items: HubReport[]; total: number }>>(`/safety/reports-hub${q(params)}`);
  },
  hubReport(id: string, scope?: string) {
    return api.get<ApiData<ReportDocument>>(`/safety/reports-hub/${id}${scope ? `?scope=${encodeURIComponent(scope)}` : ""}`);
  },
  reportRuns(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: { total: number; delivered: number; failed: number; generating: number }; items: HubRun[]; total: number }>>(`/safety/reports-hub/runs${q(params)}`);
  },
  reportRun(id: string) {
    return api.get<ApiData<ReportFailure>>(`/safety/reports-hub/runs/${id}`);
  },
  generateHubReport(id: string) {
    return api.post<ApiData<{ run: HubRun }>>(`/safety/reports-hub/${id}/run`, {});
  },
  scheduleHubReport(id: string, body: { recipients?: string[]; cadence?: string; format?: string; paused?: boolean }) {
    return api.post<ApiData<HubReport>>(`/safety/reports-hub/${id}/schedule`, body);
  },
  saveCustomReport(body: { name?: string; category?: string; base?: string; columns?: string[]; filters?: string[]; access?: string }) {
    return api.post<ApiData<HubReport>>("/safety/reports-hub/custom", body);
  },
  talks(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: TalkSummary; items: ToolboxTalk[]; years?: string[]; topics?: string[]; facilitators?: string[]; locations?: string[] }>>(`/safety/toolbox-talks${q(params)}`);
  },
  talk(id: string) {
    return api.get<ApiData<ToolboxTalk>>(`/safety/toolbox-talks/${id}`);
  },
  addAttendee(id: string, name: string) {
    return api.post<ApiData<ToolboxTalk>>(`/safety/toolbox-talks/${id}/attendees`, { name });
  },
  completeTalk(id: string) {
    return api.post<ApiData<ToolboxTalk>>(`/safety/toolbox-talks/${id}/complete`, {});
  },
  acknowledgements(id: string, params?: Record<string, string | undefined>) {
    return api.get<ApiData<AckLog>>(`/safety/policies/${id}/acknowledgements${q(params)}`);
  },
  remind(id: string) {
    return api.post<ApiData<{ sent: string[] }>>(`/safety/policies/${id}/reminders`, {});
  },
  rootCause(id: string) {
    return api.get<ApiData<RootCause>>(`/safety/incidents/${encodeURIComponent(id)}/root-cause`);
  },
  saveRoot(id: string, body: { statement?: string; whys?: Array<{ q: string; a: string }>; complete?: boolean }) {
    return api.post<ApiData<RootCause>>(`/safety/incidents/${encodeURIComponent(id)}/root-cause`, body);
  },
  addIncidentNote(id: string, note: string) {
    return api.post<ApiData<{ incidentId: string; notes: Array<{ text: string; meta: string }> }>>(`/safety/incidents/${encodeURIComponent(id)}/notes`, { note });
  },
  permits(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: PermitSummary; items: PermitRecord[]; total: number; page: number; pageSize: number; customers: string[]; reviewers: string[]; statuses: string[] }>>(`/safety/permits${q(params)}`);
  },
  permit(id: string) {
    return api.get<ApiData<PermitDetail>>(`/safety/permits/${id}`);
  },
  createPermit(type: "JSA" | "PTW") {
    return api.post<ApiData<PermitDetail>>("/safety/permits", { type });
  },
  approvePermit(id: string) {
    return api.post<ApiData<PermitDetail>>(`/safety/permits/${id}/approve`, {});
  },
  rejectPermit(id: string, reason: string) {
    return api.post<ApiData<PermitDetail>>(`/safety/permits/${id}/reject`, { reason });
  },
  returnPermit(id: string, reason: string) {
    return api.post<ApiData<PermitDetail>>(`/safety/permits/${id}/return`, { reason });
  },
  extendPermit(id: string, expiry: string, reason: string) {
    return api.post<ApiData<PermitDetail>>(`/safety/permits/${id}/extend`, { expiry, reason });
  },
  overridePermit(id: string, reason: string) {
    return api.post<ApiData<PermitDetail & { denied?: boolean }>>(`/safety/permits/${id}/override`, { reason });
  },
};

export type PermitSummary = {
  pending: number;
  notCompleted: number;
  completed: number;
  notApplicable: number;
  submitted: number;
  approved: number;
  rejected: number;
  active: number;
  expiring: number;
  jsa: number;
  ptw: number;
};

export type PermitRecord = {
  id: string;
  type: "JSA" | "PTW";
  wo: string;
  customer: string;
  location: string;
  job: string;
  submittedBy: string;
  submittedMeta: string;
  reviewer: string;
  reviewerMeta: string;
  date: string;
  hazards: number;
  version: string;
  status: string;
  hardGate: boolean;
  expiring: boolean;
  expiry: string;
  /** Worked out by the API from the permit's own expiry, at request time. */
  active: boolean;
  expiresIn: string;
  technician: string;
  truck: string;
  photos?: Array<{ url: string; kind: string; columnName: string; name?: string }>;
  /** A form filed in the app: approved and returned with formsApi. */
  submissionId?: string;
};

export type PermitDetail = PermitRecord & {
  links?: RecordPages;
  submittedWhen: string;
  overridden: boolean;
  nonCompliant: boolean;
  overrideReason: string;
  fields: Array<{ label: string; value: string }>;
  sections: Array<{ title: string; items: Array<{ title: string; note: string; status: string }> }>;
  signoffs: Array<{ name: string; role: string; meta: string; status: string }>;
  history: Array<{ title: string; meta: string; badge: string }>;
  priorOverrides: Array<{ title: string; meta: string }>;
  queueIndex: number;
  queueTotal: number;
  nextId: string | null;
  nextTechnician: string | null;
  /** Set when the next one is a form filed in the app: it opens in the form viewer. */
  nextFormId: string | null;
  /** Why the record can't be changed here (client records), else "". */
  readOnly: string;
  canReview: boolean;
  canExtend: boolean;
  canOverride: boolean;
  denied?: boolean;
};

export type PolicySummary = {
  active: number;
  activeMeta: string;
  pending: number;
  pendingMeta: string;
  updated: number;
  updatedMeta: string;
  draft?: number;
};

export type SafetyPolicy = {
  id: string;
  code: string;
  name: string;
  version: string;
  effectiveDate: string;
  category: string;
  acknowledged: number;
  required: number;
  lastRevised: string;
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
  /** Settings changes, with who and when. */
  history?: Array<{ text: string; meta: string }>;
};

export type OshaCase = {
  id: string;
  year: number;
  employee: string;
  title: string;
  date: string;
  where: string;
  description: string;
  classification: string;
  daysAway: number;
  daysRestricted: number;
  injuryType: string;
  privacy: boolean;
  incidentId: string;
  location: string;
  /** Who changed the case and when, newest first. */
  history?: Array<{ text: string; meta: string }>;
};

/** Injury descriptions are for admins; others get "Only admins can see this". Privacy cases show "PRIVACY CASE". */
export type OshaLog = {
  year: number;
  years: number[];
  items: OshaCase[];
  locations?: string[];
  summary: {
    /** Null when the year has no hours on file. */
    trir: number | null;
    dart: number | null;
    recordables: number;
    dartCases: number;
    /** The year's incidents not yet classified; with no cases on the log, no rate is shown. */
    unclassified: number;
    daysSince: number | null;
    lastCase: string | null;
    hours: number | null;
    /** "2025" or "2026 YEAR TO DATE". */
    period: string;
    formula: string;
    chips: { daysAway: number; other: number; restricted: number; privacy: number };
  };
  /** Null where Settings or the time entries have nothing. */
  company: {
    name: string | null;
    address: string | null;
    naics: string | null;
    executive: string | null;
    employees: string | null;
    employeesSource: string;
    hours: number | null;
    period: string;
    complete: boolean;
    certifyBy: string;
    postWindow: string;
  };
  certification: { name: string; title: string; date: string } | null;
  eligibleIncidents: Array<{ id: string; label: string }>;
  form300a: {
    deaths: number;
    daysAwayCases: string[];
    transferCases: string[];
    otherCases: string[];
    total: number;
    daysAway: number;
    daysRestricted: number;
    injuries: number;
    otherIllness: number;
  };
};

export type CorrectiveAction = {
  id: string;
  source: string;
  sourceRef: string;
  description: string;
  owner: string;
  ownerId?: string;
  /** The owner's employee page, when there is one. */
  ownerHref?: string | null;
  /** YYYY-MM-DD: the source form's date, or the day the action was created. */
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
  restricted?: boolean;
  summary: string;
  equipment: string;
  evidence: Array<{ name: string; meta: string; by?: string; at?: string }>;
  note: string;
  history: Array<{ text: string; meta: string; by?: string; at?: string }>;
  completedBy?: string;
  completedAt?: string;
  verifiedBy?: string;
  verifiedAt?: string;
};

export type ActionSummary = {
  open: number;
  pending: number;
  week: number;
  weekMeta: string;
  overdue: number;
  overdueMeta: string;
  recorded: number;
  closed: number;
  all: number;
  bbs: number;
};

export type AuditItem = {
  id: string;
  text: string;
  /** The client's answer (YES · NO · NOT APPLICABLE); blank on a finding added in the app. */
  answer: string;
  /** OPEN (failed) · CLOSED · PASS · N/A. */
  status: string;
  action?: string;
  evidence?: Array<{ note: string; by: string; at: string }>;
  addedBy?: string;
  addedAt?: string;
  closedBy?: string;
  closedAt?: string;
};

export type AuditRecord = {
  id: string;
  name: string;
  type: string;
  auditor: string;
  /** YYYY-MM-DD. */
  dateOn: string;
  scope: string;
  /** Failed answers (plus findings added in the app). */
  findings: number;
  questions: number;
  open: number;
  status: string;
  /** Status written on the client's form, '' when none. */
  formStatus: string;
  client?: boolean;
  items: AuditItem[];
  links?: RecordPages;
  detail?: {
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
  history?: Array<{ text: string; by: string; at: string }>;
};

export type AuditSummary = { openFindings: number; closed: number; audits: number; linked: number; openAudits: number; internal: number; customer: number; regulatory: number };

export type ToolboxTalk = {
  id: string;
  date: string;
  dateOn: string;
  topic: string;
  location: string;
  facilitator: string;
  /** The facilitator as the client's roster has the name (`facilitator` is short). */
  instructor?: string;
  links?: RecordPages;
  signed: number;
  expected: number;
  status: string;
  missing: boolean;
  absences: number;
  requiredByOperator: boolean;
  inPacket: boolean;
  agenda: string[];
  notes: string;
  rosterNumber?: string;
  source?: string;
  readOnlyReason?: string;
  history?: Array<{ text: string; meta: string }>;
  attendance: Array<{ id?: string; employeeId?: string; name: string; company?: string; signed: boolean; time: string; gps: string; method: string; role: string }>;
};

export type TalkSummary = {
  meetings: number;
  missingMeta: string;
  month: number;
  /** null when no meeting has an expected count. */
  rate: number | null;
  signed: number;
  expected: number;
  attendees: number;
  topics: number;
  missing: number;
  absences: number;
  operator: number;
  packet: number;
};

export type AckLog = {
  policy: string;
  published: string;
  deadline: string;
  summary: { sent: number; viewed: number; acknowledged: number; outstanding: number; unsigned: number; viewedOnly: number; notViewed: number };
  items: Array<{ name: string; sent: string; viewed: string; acknowledged: string; outstandingDays: number; status: string }>;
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

export type IncidentReport = {
  id?: string;
  type?: string;
  when?: string;
  discoveredBy?: string;
  description?: string;
  immediate?: string;
  employees?: string[];
  witnesses?: string[];
  customer?: string;
  location?: string;
  workOrder?: string;
  coordinates?: string;
  bodyPart?: string;
  nature?: string;
  treatment?: string;
  fatality?: boolean;
  daysAway?: number;
  daysRestricted?: number;
  facility?: string;
  photos?: Array<{ name: string; size?: string }>;
  documents?: Array<{ name: string; size?: string }>;
  statement?: string;
  equipment?: string;
  recordable?: boolean;
  reportable?: string;
  investigator?: string;
  due?: string;
  actions?: Array<{ text: string; owner: string; due: string }>;
};

export type HubReport = {
  id: string;
  name: string;
  category: string;
  cadence: string;
  lastRun: string;
  nextRun: string;
  goesTo: string;
  format: string;
  status: string;
  recipients: string[];
  paused?: boolean;
};

export type HubSummary = {
  catalogue: number;
  operational: number;
  compliance: number;
  due: number;
  dueMeta: string;
  failed: number;
  failedMeta: string;
  lastRun: string;
  lastRunMeta: string;
};

export type HubRun = {
  id: string;
  date: string;
  time: string;
  report: string;
  reportId: string;
  period: string;
  triggeredBy: string;
  format: string;
  rows: string;
  status: string;
  delivery: string;
};

export type ReportDocument = {
  id: string;
  title: string;
  kicker: string;
  period: string;
  generated: string;
  code: string;
  scopes: string[];
  kpis: Array<{ label: string; value: string; tone?: "bad" | "good" | "warn" }>;
  aside?: string;
  notice?: string;
  columns: string[];
  rows: Array<{ cells: Array<{ text: string; tone?: string }>; tone?: string }>;
  footnote?: string;
  source: string;
};

export type ReportFailure = {
  id: string;
  reportId: string;
  title: string;
  meta: string;
  code: string;
  message: string;
  report: string;
  period: string;
  triggeredBy: string;
  affected: string[];
  attempts: string[];
  steps: string[];
  cases: Array<{ code: string; title: string; note: string }>;
};

export type ReportCatalogue = {
  summary: { catalogue: number; groups: number; delivered: number; due: number; failed: number };
  groups: Array<{ name: string; rows: Array<{ id: string; name: string; cadence: string; lastRun: string; to: string; status: string }> }>;
  attention: Array<{ name: string; meta: string; status: string }>;
  scheduled: Array<{ name: string; meta: string }>;
};

/** Worked out per request. Rates are rolling 12 months; null with no hours, or while incidents are unclassified. */
export type SafetyDashboard = {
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
  actions: Array<{ id: string; description: string; source: string; owner: string; due: string; overdue: string; status: string }>;
};
