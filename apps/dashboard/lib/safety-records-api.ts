import { api } from "@/lib/api";

type ApiData<T> = { data: T };

export type ComplianceSummary = {
  submittedPct: number;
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
};

export type ComplianceDoc = {
  id: string;
  woNumber: string;
  documentType: string;
  customer: string;
  formNumber: string | null;
  gps: string | null;
  source: "MOBILE" | "INTERNAL" | null;
  status: string;
  blocksPayroll: boolean;
  missing: boolean;
  expiring: boolean;
  mismatch: boolean;
  submittedAt: string;
  expiresAt: string | null;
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
  rootCause: string;
  action: string;
  status: string;
  open: boolean;
  nearMiss: boolean;
  recordable: boolean;
  overdue: boolean;
  daysOpen: number;
  position?: number;
  total?: number;
  previousId?: string | null;
  nextId?: string | null;
  detail: {
    headline: string;
    when: string;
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
  date: string;
  well: string;
  behavior: string;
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
  gps: string;
  comment: string;
};

function q(params?: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  Object.entries(params ?? {}).forEach(([key, value]) => {
    if (value) search.set(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : "";
}

export type CompliancePacket = {
  id: string;
  customerId: string;
  customerName: string;
  packetType: string;
  periodLabel: string;
  itemCount: number;
  format: string;
  status: "PENDING" | "READY" | "SENT" | "OVERDUE";
  recipientEmail: string | null;
  generatedAt: string | null;
  sentAt: string | null;
};

export type CompliancePacketsResponse = {
  items: CompliancePacket[];
  kpi: { packets: number; customers: number; ready: number; pending: number; sent: number; overdue: number };
  syncedAt: string;
};

export const safetyRecordsApi = {
  compliancePackets: (params?: { q?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.status) qs.set("status", params.status);
    const suffix = qs.toString() ? `?${qs}` : "";
    return api.get<{ data: CompliancePacketsResponse }>(`/safety/compliance-packets${suffix}`);
  },
  generateCompliancePacket: (id: string) =>
    api.post<{ data: CompliancePacket }>(`/safety/compliance-packets/${id}/generate`, {}),
  markCompliancePacketSent: (id: string) =>
    api.post<{ data: CompliancePacket }>(`/safety/compliance-packets/${id}/mark-sent`, {}),
  documents(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: ComplianceSummary; items: ComplianceDoc[]; total: number; filters: { types: string[]; statuses: string[]; customers: string[]; workOrders: string[] } }>>(
      `/safety/compliance-documents${q(params)}`,
    );
  },
  document(id: string) {
    return api.get<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${id}`);
  },
  resolveDocument(id: string) {
    return api.post<ApiData<ComplianceDoc>>(`/safety/compliance-documents/${id}/resolve`, {});
  },
  incidents(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: IncidentSummary; items: IncidentRecord[]; total: number; drafts: number; employees: string[]; types?: string[]; locations?: string[] }>>(
      `/safety/incidents${q(params)}`,
    );
  },
  saveIncidentDraft(body: IncidentReport) {
    return api.post<ApiData<IncidentRecord>>("/safety/incidents/drafts", body);
  },
  reportIncident(body: IncidentReport) {
    return api.post<ApiData<{ incident: IncidentRecord; actions: CorrectiveAction[] }>>("/safety/incidents", body);
  },
  incident(id: string) {
    return api.get<ApiData<IncidentRecord>>(`/safety/incidents/${id}`);
  },
  addWitness(id: string, body: { name: string; statement: string }) {
    return api.post<ApiData<IncidentRecord>>(`/safety/incidents/${id}/witnesses`, body);
  },
  addCorrective(id: string, body: { text: string; owner: string }) {
    return api.post<ApiData<IncidentRecord>>(`/safety/incidents/${id}/corrective-actions`, body);
  },
  closeIncident(id: string) {
    return api.post<ApiData<IncidentRecord>>(`/safety/incidents/${id}/close`, {});
  },
  bbs(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: BbsSummary; items: BbsRecord[]; total: number }>>(
      `/safety/bbs${q(params)}`,
    );
  },
  observation(id: string) {
    return api.get<ApiData<BbsRecord>>(`/safety/bbs/${id}`);
  },
  followUp(id: string, body: { type: BbsRecord["follow"]["type"]; assignedTo?: string; dueDate?: string }) {
    return api.post<ApiData<BbsRecord>>(`/safety/bbs/${id}/follow-up`, body);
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
  markPrivacy(id: string) {
    return api.post<ApiData<OshaCase>>(`/safety/osha/${id}/privacy`, {});
  },
  addOshaCase(body: { incidentId: string; classification: string; daysAway?: number; daysRestricted?: number }) {
    return api.post<ApiData<OshaCase>>("/safety/osha/cases", body);
  },
  certify300A(year: number, body: { name: string; title: string }) {
    return api.post<ApiData<{ name: string; title: string; date: string }>>(`/safety/osha/${year}/certify`, body);
  },
  createAudit(body: { name: string; type?: string; auditor?: string; date?: string; scope?: string }) {
    return api.post<ApiData<AuditRecord>>("/safety/audits", body);
  },
  createTalk(body: { topic: string; date?: string; location?: string; facilitator?: string; expected?: number }) {
    return api.post<ApiData<ToolboxTalk>>("/safety/toolbox-talks", body);
  },
  createObservation(body: { technician: string; behavior: string; observer?: string; truck?: string; well?: string; atRisk?: boolean; comment?: string; date?: string }) {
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
  action(id: string) {
    return api.get<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${id}`);
  },
  verifyAction(id: string, body: { verifier: string; note?: string }) {
    return api.post<ApiData<CorrectiveAction & { blocked?: boolean; message?: string | null }>>(`/safety/corrective-actions/${id}/verify`, body);
  },
  extendAction(id: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${id}/extend`, {});
  },
  rejectAction(id: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${id}/reject`, {});
  },
  completeAction(id: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${id}/complete`, {});
  },
  reassignAction(id: string, owner: string) {
    return api.post<ApiData<CorrectiveAction>>(`/safety/corrective-actions/${id}/reassign`, { owner });
  },
  createAction(body: { description: string; owner?: string; source?: string; sourceRef?: string; due?: string }) {
    return api.post<ApiData<CorrectiveAction>>("/safety/corrective-actions", body);
  },
  audits(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: AuditSummary; items: AuditRecord[]; total: number; auditors?: string[] }>>(`/safety/audits${q(params)}`);
  },
  audit(id: string) {
    return api.get<ApiData<AuditRecord>>(`/safety/audits/${id}`);
  },
  addFinding(id: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${id}/findings`, {});
  },
  closeFinding(id: string, findingId: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${id}/findings/${findingId}/close`, {});
  },
  addFindingEvidence(id: string, findingId: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${id}/findings/${findingId}/evidence`, {});
  },
  closeAudit(id: string) {
    return api.post<ApiData<AuditRecord>>(`/safety/audits/${id}/close`, {});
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
    return api.get<ApiData<{ summary: TalkSummary; items: ToolboxTalk[]; topics?: string[]; facilitators?: string[]; locations?: string[] }>>(`/safety/toolbox-talks${q(params)}`);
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
    return api.get<ApiData<RootCause>>(`/safety/incidents/${id}/root-cause`);
  },
  saveRoot(id: string, body: { statement?: string; whys?: Array<{ q: string; a: string }>; complete?: boolean }) {
    return api.post<ApiData<RootCause>>(`/safety/incidents/${id}/root-cause`, body);
  },
  addIncidentNote(id: string, note: string) {
    return api.post<ApiData<{ incidentId: string; notes: string[] }>>(`/safety/incidents/${id}/notes`, { note });
  },
  permits(params?: Record<string, string | undefined>) {
    return api.get<ApiData<{ summary: PermitSummary; items: PermitRecord[]; total: number; customers: string[]; reviewers: string[] }>>(`/safety/permits${q(params)}`);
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
  pendingBlocking: number;
  approved: number;
  rejected: number;
  expiring: number;
  hardGate: number;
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
  technician: string;
  truck: string;
  photos?: Array<{ url: string; kind: string; columnName: string; name?: string }>;
};

export type PermitDetail = PermitRecord & {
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
  canExtend: boolean;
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
};

export type OshaLog = {
  year: number;
  years: number[];
  items: OshaCase[];
  locations?: string[];
  summary: {
    trir: number;
    dart: number;
    recordables: number;
    daysAwayCases: number;
    daysSince: number | null;
    lastCase: string | null;
    hours: number;
    formula: string;
    chips: { daysAway: number; other: number; restricted: number; privacy: number };
  };
  company: {
    name: string;
    address: string;
    naics: string;
    employees: number;
    hoursYtd: number;
    hoursRolling: number;
    certifyBy: string;
    certifier: string;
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
  blocked?: boolean;
  message?: string | null;
};

export type ActionSummary = {
  open: number;
  pending: number;
  week: number;
  weekMeta: string;
  overdue: number;
  overdueMeta: string;
  closed: number;
  closedMeta: string;
  bbs: number;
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

export type AuditSummary = { openFindings: number; overdue: number; closed: number; audits: number; linked: number; openAudits: number; internal: number; customer: number; regulatory: number };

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

export type TalkSummary = {
  meetings: number;
  missingMeta: string;
  month: number;
  rate: number;
  signed: number;
  expected: number;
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

export type SafetyDashboard = {
  blocked: Array<{ name: string; truck: string; reason: string }>;
  record: { daysSince: number | null; since: string; trir: number; recordables: number; hours: string; dart: number; dartCases: number };
  incidents: { logged: number; investigating: number; recordable: number; closed: number };
  leading: { bbs: string; inspections: string; training: string; jsaRejected: number; cycle?: string };
  behaviours: Array<{ name: string; open: number; state: string }>;
  documents: { submitted: string; missing: number; expiring: number; mismatch: number };
  reports: Array<{ name: string; to: string; due: string; status: string }>;
  actions: Array<{ id: string; description: string; source: string; owner: string; due: string; overdue: string; status: string }>;
};
