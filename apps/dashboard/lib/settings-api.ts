import { api } from "@/lib/api";
import type { ApiList, CrmChoice, CrmRecordEvent } from "@/lib/crm-api";
import type { HrLoginRole, HrTemporaryPassword } from "@/lib/hr-api";

export type DispatchCheckLevel = "OFF" | "WARNING" | "BLOCK";

/** One check made before somebody is put on a job, and what it does when something is wrong. */
export type DispatchCheckSetting = {
  id: string;
  label: string;
  note: string | null;
  level: DispatchCheckLevel;
  standard: DispatchCheckLevel;
  levels: DispatchCheckLevel[];
};

export type CompanyProfile = {
  id: string;
  companyName: string;
  establishmentName: string;
  streetAddress: string;
  cityStateZip: string;
  phone: string;
  ein: string;
  naicsCode: string;
  sicCode: string;
  annualAverageEmployees: string;
  totalHoursWorked: string;
  companyExecutive: string;
  recordkeepingContact: string;
};

export type BusinessRule = {
  id: string;
  code: string;
  area: string;
  source: string;
  appliesTo: string;
  enforcement: string;
  owner: string;
  status: string;
  statusLabel: string;
  domain: string;
  hardGate: boolean;
  customerOverride: boolean;
  pendingReview: boolean;
};

export type RuleSummary = {
  activeRules: number;
  hardGates: number;
  customerOverrides: number;
  pendingReview: number;
};

type RecordRef = { label: string; href: string | null };
/** One time a manager let something past a check, with why. */
export type OverrideRow = {
  id: string;
  at: string;
  /** What was in the way, in sentences. */
  passed: string;
  kinds: Array<{ value: string; label: string }>;
  record: RecordRef;
  /** The job a quote became. */
  alsoOn: RecordRef | null;
  /** The person, customer or asset. */
  about: RecordRef | null;
  /** The day the person was put on the job for. */
  day: string | null;
  reason: string;
  by: string;
};
/** `any`: false when there is no override at all, whatever is searched. */
export type OverrideLog = { items: OverrideRow[]; total: number; page: number; pageSize: number; kinds: CrmChoice[]; any: boolean };

export type RetentionClass = {
  id: string;
  code: string;
  recordClass: string;
  proposedPeriod: string;
  afterExpiry: string;
  legalHold: string;
  owner: string;
  locked: boolean;
  periodTone: string;
};

export type RetentionPolicy = {
  id: string;
  status: string;
  note: string;
};

export type GlobalDefaults = {
  id: string;
  closeoutEscalation: string;
  closeoutOwner: string;
  workStoppedEscalation: string;
  workStoppedOwner: string;
  recurringGeneration: string;
  recurringOwner: string;
  payCycle: string;
  payCycleOwner: string;
  poApproval: string;
  poOwner: string;
  missingPoBlock: string;
  missingPoOwner: string;
  requiredForms: string;
  requiredFormsOwner: string;
  geofenceFallback: string;
  geofenceOwner: string;
  msaEnforcement: string;
  msaOwner: string;
};

export type NotificationRecipient = {
  id: string;
  code: string;
  event: string;
  primary: string;
  ccEscalate: string;
  channel: string;
  trigger: string;
};

function query(params: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const settingsApi = {
  companyProfile: () => api.get<{ data: CompanyProfile }>("/settings/company-profile"),
  saveCompanyProfile: (body: Omit<CompanyProfile, "id">) =>
    api.put<{ data: CompanyProfile }>("/settings/company-profile", body),
  businessRules: (params: { q?: string; domain?: string; status?: string }) =>
    api.get<{ data: { items: BusinessRule[]; summary: RuleSummary; domains: string[] } }>(
      `/settings/business-rules${query(params)}`,
    ),
  updateBusinessRule: (id: string, body: Partial<Pick<BusinessRule, "status" | "statusLabel" | "owner" | "enforcement">>) =>
    api.patch<{ data: BusinessRule }>(`/settings/business-rules/${id}`, body),
  dispatchCheckSettings: () => api.get<{ data: { items: DispatchCheckSetting[]; responseMinutes?: number } }>("/settings/dispatch-checks"),
  setDispatchCheck: (body: { id: string; level: DispatchCheckLevel }) =>
    api.patch<{ data: { items: DispatchCheckSetting[] } }>("/settings/dispatch-checks", body),
  /** Minutes a technician has to answer a posted job; 0 for no limit. */
  setResponseTime: (minutes: number) =>
    api.patch<{ data: { items: DispatchCheckSetting[]; responseMinutes?: number } }>("/settings/dispatch-checks/response-time", { minutes }),
  dispatchCheckHistory: () => api.get<ApiList<CrmRecordEvent>>("/history/SETTING/dispatch-checks?pageSize=20"),
  overrides: (params: { q?: string; kind?: string; days?: string; page?: string; pageSize?: string }) =>
    api.get<{ data: OverrideLog }>(`/settings/overrides${query(params)}`),
  retention: () =>
    api.get<{ data: { policy: RetentionPolicy; items: RetentionClass[] } }>("/settings/retention"),
  updateRetention: (id: string, body: Partial<Pick<RetentionClass, "proposedPeriod" | "afterExpiry" | "legalHold" | "owner">>) =>
    api.patch<{ data: RetentionClass }>(`/settings/retention/${id}`, body),
  previewRetention: () =>
    api.post<{ data: { affectedClasses: number; lockedClasses: number; message: string } }>(
      "/settings/retention/preview",
      {},
    ),
  publishRetention: () =>
    api.post<{ data: { policy: RetentionPolicy; items: RetentionClass[] } }>(
      "/settings/retention/publish",
      {},
    ),
  globalDefaults: () => api.get<{ data: GlobalDefaults }>("/settings/global-defaults"),
  saveGlobalDefaults: (body: Omit<GlobalDefaults, "id">) =>
    api.put<{ data: GlobalDefaults }>("/settings/global-defaults", body),
  recipients: () =>
    api.get<{ data: { items: NotificationRecipient[]; scope: string } }>("/settings/notification-recipients"),
  saveRecipients: (items: Pick<NotificationRecipient, "id" | "primary" | "ccEscalate" | "channel" | "trigger">[]) =>
    api.put<{ data: { items: NotificationRecipient[]; scope: string } }>("/settings/notification-recipients", { items }),
  recordStatuses: () => api.get<{ data: { items: RecordStatusMapping[] } }>("/settings/record-statuses"),
  createRecordStatus: (body: RecordStatusMappingInput) =>
    api.post<{ data: RecordStatusMapping }>("/settings/record-statuses", body),
  updateRecordStatus: (id: string, body: RecordStatusMappingInput) =>
    api.patch<{ data: RecordStatusMapping }>(`/settings/record-statuses/${id}`, body),
  deleteRecordStatus: (id: string) => api.delete<{ data: { id: string } }>(`/settings/record-statuses/${id}`),
  calendarSettings: () => api.get<{ data: CalendarSettings }>("/settings/calendar"),
  saveCalendarSettings: (body: CalendarSettingsInput) =>
    api.put<{ data: CalendarSettings }>("/settings/calendar", body),
  timeCategories: () => api.get<{ data: { items: TimeCategory[] } }>("/settings/time-categories"),
  createTimeCategory: (body: TimeCategoryInput) =>
    api.post<{ data: TimeCategory }>("/settings/time-categories", body),
  updateTimeCategory: (id: string, body: TimeCategoryInput) =>
    api.patch<{ data: TimeCategory }>(`/settings/time-categories/${id}`, body),
  deleteTimeCategory: (id: string) => api.delete<{ data: { id: string } }>(`/settings/time-categories/${id}`),
  reorderTimeCategories: (ids: string[]) =>
    api.put<{ data: { items: TimeCategory[] } }>("/settings/time-categories/order", { ids }),
  payrollRules: () => api.get<{ data: PayrollRules }>("/settings/payroll-rules"),
  savePayrollRules: (body: PayrollRulesInput) => api.put<{ data: PayrollRules }>("/settings/payroll-rules", body),
  exportPayroll: () => api.post<{ data: PayrollRules }>("/settings/payroll-rules/export", {}),
  mobileSync: (params: { q?: string; status?: string; page?: string; sort?: string; pageSize?: string; crew?: string; version?: string }) =>
    api.get<{ data: MobileSyncPage }>(`/settings/mobile-sync${query(params)}`),
  forceSyncAll: (ids?: string[]) =>
    api.post<{ data: MobileSyncPage & { started: string[]; deferred: string[] } }>("/settings/mobile-sync/force", { ids }),
  forceSyncDevice: (id: string) =>
    api.post<{ data: { deferred: boolean; technician: string; deviceId: string } }>(`/settings/mobile-sync/${id}/force`, {}),
  resetDevice: (id: string, reason: string) =>
    api.post<{ data: { id: string; reason: string } }>(`/settings/mobile-sync/${id}/reset`, { reason }),
  contactTechnician: (id: string) =>
    api.post<{ data: { message: string; phone: string | null; email: string | null } }>(`/settings/mobile-sync/${id}/contact`, {}),
  contactTechnicians: (ids: string[]) =>
    api.post<{ data: { message: string; count: number } }>("/settings/mobile-sync/contact", { ids }),
  deviceHistory: (id: string) => api.get<{ data: DeviceHistory }>(`/settings/mobile-sync/${id}/history`),
  syncIncident: (code: string) => api.get<{ data: SyncIncident }>(`/settings/mobile-sync/errors/${code}`),
  setIncidentStep: (code: string, stepId: string, done: boolean) =>
    api.patch<{ data: SyncIncident }>(`/settings/mobile-sync/errors/${code}/steps/${stepId}`, { done }),
  retryIncident: (code: string) => api.post<{ data: SyncIncident }>(`/settings/mobile-sync/errors/${code}/retry`, {}),
  discardIncident: (code: string, reason: string) =>
    api.post<{ data: SyncIncident }>(`/settings/mobile-sync/errors/${code}/discard`, { reason }),
  /** Admins only, like every /settings/logins call. */
  logins: (params: { q?: string; role?: string; state?: string; employee?: string; page?: string; pageSize?: string }) =>
    api.get<{ data: LoginsPage }>(`/settings/logins${query(params)}`),
  login: (id: string) => api.get<{ data: LoginDetail }>(`/settings/logins/${id}`),
  createOfficeLogin: (body: { firstName: string; lastName: string; signInName: string; role: HrLoginRole }) =>
    api.post<{ data: HrTemporaryPassword }>("/settings/logins", body),
  resetLogin: (id: string) => api.post<{ data: HrTemporaryPassword }>(`/settings/logins/${id}/reset`, {}),
  disableLogin: (id: string, reason: string) => api.post<{ data: LoginDetail }>(`/settings/logins/${id}/disable`, { reason }),
  enableLogin: (id: string, phoneApp: boolean) => api.post<{ data: LoginDetail }>(`/settings/logins/${id}/enable`, { phoneApp }),
  changeLoginRole: (id: string, role: HrLoginRole) => api.post<{ data: LoginDetail }>(`/settings/logins/${id}/role`, { role }),
  /** Makes the employee from the sign-up. `phoneNotSaved`: the typed number, when the server could not store it. */
  approveNewSignUp: (id: string, body: { signInName: string; firstName: string; lastName: string; roleTitle: string }) =>
    api.post<{ data: HrTemporaryPassword & { employeeId: string; phoneNotSaved: string | null } }>(`/settings/logins/${id}/approve-new`, body),
  refuseSignUp: (id: string, reason: string) => api.post<{ data: LoginDetail }>(`/settings/logins/${id}/refuse`, { reason }),
  tieLogin: (id: string, employeeId: string) => api.post<{ data: LoginDetail }>(`/settings/logins/${id}/tie`, { employeeId }),
  untieLogin: (id: string) => api.post<{ data: LoginDetail }>(`/settings/logins/${id}/untie`, {}),
  /** Names of the people who can sign in, for pickers. */
  staffNames: () => api.get<{ data: { items: { id: string; name: string }[] } }>("/settings/staff-names"),
  accessAudit: (params: { q?: string; type?: string; result?: string; severity?: string; actor?: string; range?: string; chip?: string; page?: string; pageSize?: string; sort?: string }) =>
    api.get<{ data: AccessAuditPage }>(`/settings/access/audit${query(params)}`),
  onCallRules: () => api.get<{ data: OnCallRules }>("/settings/on-call-rules"),
  saveOnCallRules: (body: OnCallRules) => api.put<{ data: OnCallRules }>("/settings/on-call-rules", body),
  formLibrary: (category?: string) => api.get<{ data: FormLibraryPage }>(`/settings/forms/library${query({ category })}`),
  formTemplate: (id: string) => api.get<{ data: FormTemplateDetail }>(`/settings/forms/templates/${encodeURIComponent(id)}`),
  formSubmissions: (params: { q?: string; review?: string }) => api.get<{ data: FormSubmissionsPage }>(`/settings/forms/submissions${query(params)}`),
  formDocument: (id: string) => api.get<{ data: FormDocument }>(`/settings/forms/documents/${encodeURIComponent(id)}`),
  markSubmissionsReviewed: () => api.post<{ data: FormSubmissionsPage }>("/settings/forms/submissions/mark-reviewed", {}),
  archivedForms: (params: { q?: string; windows?: string }) => api.get<{ data: { items: ArchivedForm[] } }>(`/settings/forms/archived${query(params)}`),
  restoreArchivedForm: (id: string) => api.post<{ data: { items: ArchivedForm[] } }>(`/settings/forms/archived/${id}/restore`, {}),
  formDraft: () => api.get<{ data: FormDraft | null }>("/settings/forms/builder"),
  saveFormDraft: (body: { title: string; sections: FormSection[] }) => api.post<{ data: FormDraft }>("/settings/forms/builder", body),
  notificationPreferences: () => api.get<{ data: { items: NotificationPreference[] } }>("/settings/notifications"),
  saveNotificationPreference: (code: string, body: { inApp: boolean; email: boolean; sms: boolean }) =>
    api.patch<{ data: NotificationPreference }>(`/settings/notifications/${code}`, body),
  dataIntegrations: () => api.get<{ data: { items: DataIntegration[] } }>("/settings/integrations"),
};

export type TimeCategory = {
  id: string;
  code: string;
  name: string;
  entryCount: number;
  paid: boolean;
  billable: boolean;
  countsToOt: boolean;
  payrollCode: string;
};

export type TimeCategoryInput = Pick<TimeCategory, "name" | "paid" | "billable" | "countsToOt" | "payrollCode">;

export type PayrollRules = {
  id: string;
  payCycleLength: string;
  currentCycleStart: string;
  overtimeThreshold: string;
  longShiftFlag: string;
  seventhDayRule: boolean;
  autoApproveClean: boolean;
  roundClockEntries: string;
  requireAdminNote: boolean;
  gracePeriod: string;
  minimumShift: string;
  exportTo: string;
  lastExportLabel: string;
  lastExportDate: string;
  nextCloseLabel: string;
  nextCloseDate: string;
};

export type PayrollRulesInput = Omit<PayrollRules, "id" | "overtimeThreshold" | "lastExportLabel" | "lastExportDate" | "nextCloseLabel" | "nextCloseDate">;

export type DeviceQueueItem = {
  id: string;
  itemType: string;
  detail: string;
  createdLabel: string;
  sizeLabel: string;
  status: string;
  errorLabel: string | null;
  errorCode: string | null;
};

export type FieldDevice = {
  id: string;
  technician: string;
  truck: string;
  status: string;
  statusLabel: string;
  failed: number;
  queued: number;
  lastSyncLabel: string;
  lastSyncDetail: string | null;
  appVersion: string;
  versionNote: string | null;
  deviceId: string;
  phone: string | null;
  email: string | null;
  lastLocation: string | null;
  crew: string | null;
  connectivity: string | null;
  sessionLabel: string | null;
  platform: string | null;
  queueItems: DeviceQueueItem[];
  incidents: { code: string }[];
};

export type MobileSyncSummary = {
  devices: number;
  upToDate: number;
  queued: number;
  failed: number;
  offline: number;
  attention: number;
  offlineName: string;
  latestVersion: string;
};

export type MobileSyncPage = {
  items: FieldDevice[];
  summary: MobileSyncSummary;
  crews: string[];
  latestVersion: string;
  resetReasons: string[];
  page: number;
  pageSize: number;
  total: number;
};

export type DeviceHistoryEvent = {
  id: string;
  whenLabel: string;
  title: string;
  detail: string | null;
  status: string;
};

export type DeviceHistory = {
  deviceId: string;
  technician: string;
  truck: string;
  platform: string | null;
  appVersion: string;
  events: DeviceHistoryEvent[];
};

export type SyncIncident = {
  id: string;
  code: string;
  message: string;
  occurredLabel: string;
  attemptCount: number;
  statusNote: string;
  retryMode: string;
  workOrder: string;
  workOrderNote: string | null;
  queuedWith: string;
  deviceLine: string;
  discarded: boolean;
  discardReason: string | null;
  device: {
    id: string;
    technician: string;
    truck: string;
    status: string;
    statusLabel: string;
    deviceId: string;
    phone: string | null;
    email: string | null;
    lastLocation: string | null;
    lastSyncLabel: string;
    lastSyncDetail: string | null;
    queued: number;
    failed: number;
  };
  items: { id: string; itemType: string; detail: string; createdLabel: string; sizeLabel: string }[];
  steps: { id: string; number: number; text: string; done: boolean }[];
  attempts: { id: string; timeLabel: string; message: string; tone: string }[];
  cases: { code: string; title: string; guidance: string }[];
};

export type LoginStatus = "ACTIVE" | "LOCKED" | "PENDING_PASSWORD" | "WAITING" | "INVITED" | "DISABLED";
export type LoginMark = "WAITING" | "INVITED_LONG_AGO" | "NO_EMPLOYEE" | "NEVER_SIGNED_IN";

/** One login that exists. */
export type LoginRow = {
  id: string;
  /** For a sign-up nobody approved: as typed by whoever signed up. It proves nothing. */
  name: string;
  signInName: string | null;
  role: HrLoginRole;
  status: LoginStatus;
  refusedSignUp: boolean;
  lockedUntil: string | null;
  temporaryPasswordUntil: string | null;
  employee: { id: string; code: string; name: string } | null;
  lastSignInAt: string | null;
  createdAt: string;
  marks: LoginMark[];
  /** The signed-in admin's own login. */
  self: boolean;
};

export type LoginsPage = {
  items: LoginRow[];
  total: number;
  page: number;
  pageSize: number;
  /** Over all logins, whatever the filters. */
  summary: { total: number; needAttention: number; marks: Record<LoginMark, number> };
};

export type LoginDetail = LoginRow & {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  phoneApp: boolean;
  /** Why its employee may not have a login. */
  refusal: string | null;
  history: {
    id: string;
    action: string;
    reason: string | null;
    userName: string;
    createdAt: string;
    oldRole: string | null;
    newRole: string | null;
  }[];
};

export type AccessAuditEvent = {
  id: string;
  timeLabel: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
  ip: string;
  method: string;
  type: string;
  result: string;
  severity: string;
  drawer: {
    eventCode: string;
    kind: string;
    actorRole: string;
    targetMeta: string;
    before: string;
    after: string;
    location: string;
    session: string;
    timestampFull: string;
    ip: string;
  };
};

export type TeamMember = { name: string; role: string; note: string; status: string };
export type TeamProfile = {
  subtitle: string;
  ownerRole: string;
  accessNote: string;
  members: TeamMember[];
  moduleAccess: string;
  dashboards: string;
  mobile: string;
  custom: { label: string; detail: string }[];
};

export type OnCallRules = {
  maxConsecutiveDays: number;
  minRestDays: number;
  leadHours: number;
  balanceEvenly: boolean;
  autoPublish: boolean;
  requireBackup: boolean;
  sameZoneSwaps: boolean;
  notifyBeforeShift: boolean;
  /** Default shift window, "HH:mm" Texas time. */
  shiftStart: string | null;
  shiftEnd: string | null;
  responseMinutes: number | null;
  /** Where the technician checks in, per zone. */
  zoneAreas: OnCallZoneAreas | null;
};

export type OnCallZoneName = "NORTH" | "SOUTH" | "CENTRAL";
export type OnCallZoneAreas = Partial<Record<OnCallZoneName, { lat: number; lng: number; radiusFt: number } | null>>;

export type FormDocumentField = { label: string; value: string };
export type FormDocumentSection =
  | { kind: "fields"; title?: string; columns?: 2 | 3; fields: FormDocumentField[] }
  | { kind: "table"; title?: string; columns: string[]; rows: string[][] }
  | { kind: "pictures"; title?: string; urls: string[] }
  | { kind: "signature"; name: string; role: string; extra?: FormDocumentField[] }
  | { kind: "checks"; title: string; columns: Array<{ title: string; status?: string; items: string[] }> }
  | { kind: "note"; label: string; value: string };
/** formId: the form has a page of its own, /forms/<formId>, and the printed copy leads there. */
export type FormDocument = { id: string; title: string; kicker: string; sections: FormDocumentSection[]; formId?: string };

const FORM_PRINTS: Record<string, string> = {
  "JOB SAFETY ANALYSIS": "job-safety-analysis",
  "PERMIT TO WORK": "permit-to-work",
  "AIR QUALITY TESTING": "gas-sampling",
  "BBS STOP CARD": "bbs-stop-card",
  "INCIDENT INVESTIGATION": "incident-investigation",
  "NOISE EXPOSURE MONITORING": "noise-exposure",
  "RENTAL EQUIPMENT REPORT": "rental-equipment",
  "RIG INSPECTION": "rig-inspection",
  "FIRE EXTINGUISHER INSPECTION": "fire-extinguisher",
  "CUSTOMER OWNED EQUIPMENT INSPECTION": "customer-equipment",
  "SALES TICKET": "sales-ticket",
  "VENDOR PURCHASE ORDER": "vendor-po",
  "MONITOR INSPECTION": "monitor-inspection",
  "GAS SAMPLING & MONITORING REPORT": "gas-sampling",
  "AIR QUALITY TESTING REPORT": "gas-sampling",
  "CALIBRATION REPORT": "calibration-report",
};

/** One filed submission: its form page, or the printed copy by its form number for the kinds that have none. */
export function filedFormPath({ formId, formNumber }: { formId: string | null; formNumber: string }) {
  return formId ? `/forms/${encodeURIComponent(formId)}` : `/settings/forms/builder/print/${encodeURIComponent(formNumber)}`;
}

export function formTemplatePath(name: string) {
  const known = FORM_PRINTS[name.trim().toUpperCase()];
  const slug = known ?? name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  return `/settings/forms/builder/template/${slug}`;
}

/** submissions: null when no real count is recorded */
export type FormTemplate = { id: string; name: string; category: string; submissions: number | null; templateId?: string | null };

export type FormTemplateDetail = {
  id: string;
  name: string;
  title: string;
  category: string;
  /** null: not recorded (no template versioning, status or source is stored yet) */
  version: string | null;
  source: string | null;
  status: string | null;
  ownerModule: string;
  jobTypes: string;
  mobileEnabled: string;
  payrollBlocking: string;
  approvalRequired: string | null;
  billingImpact: string | null;
  /** Filings on file from the handoff; null when none are counted */
  submissionsThisCycle: number | null;
  filingsNote: string | null;
  autoUpdates: string;
  flow: string;
  whereUsed: string;
  versions: Array<{ version: string; note: string; when: string; current: boolean }>;
  permissions: Array<{ action: string; who: string }>;
  filings: Array<{ id: string; formId: string | null; submittedLabel: string; formNumber: string; workOrder: string; customer: string; submittedBy: string; review: string; source: string }>;
  submissions: FormSubmission[];
  mobile: Array<{ id: string; code: string; formType: string; customer: string; submittedBy: string; submittedLabel: string; review: string; source: string }>;
};
export type FormLibraryPage = {
  items: FormTemplate[];
  /** null: not tracked yet */
  summary: { activeTemplates: number; submissions: number; missingRequired: number | null; failedImports: number | null; pendingReview: number | null };
};
export type FormSubmission = {
  id: string;
  /** What /forms/<id> opens it by; null for the kinds that have no form page. */
  formId: string | null;
  submittedLabel: string;
  formType: string;
  formNumber: string;
  weather: string;
  customer: string;
  submittedBy: string;
  /** null: not counted (imported filings) */
  attachments: number | null;
  review: string;
  source: string;
  linked: string;
};
export type FormSubmissionsPage = { items: FormSubmission[]; rejected: number };
export type ArchivedForm = {
  id: string;
  name: string;
  category: string;
  version: string;
  subs: number;
  lastLabel: string;
  reason: string;
  window: string;
};
export type FormField = { id: string; label: string; kind: string; placeholder: string; config?: string };
export type FormSection = { id: string; title: string; required: boolean; config?: string; fields: FormField[] };
export type FormDraft = { title: string; sections: FormSection[]; mobileCode?: string };

export type NotificationPreference = {
  id: string;
  code: string;
  event: string;
  detail: string;
  inApp: boolean;
  email: boolean;
  sms: boolean;
};

export type DataIntegration = {
  id: string;
  code: string;
  name: string;
  summary: string;
  badge: string;
  actionLabel: string;
  href: string;
};

export type AccessAuditPage = {
  items: AccessAuditEvent[];
  summary: {
    today: number;
    week: number;
    permChanges: number;
    logins: number;
    failed: number;
    permission: number;
    user: number;
    auth: number;
    data: number;
  };
  actors: string[];
  page: number;
  pageSize: number;
  total: number;
};

export type RecordStatusMappingInput = { recordType: string; sourceValue: string; internalStatus: string };
export type RecordStatusMapping = RecordStatusMappingInput & { id: string; sortOrder: number };

export type CalendarSettingsInput = {
  outlookConnected: boolean;
  googleConnected: boolean;
  twoWaySync: boolean;
  showSalesActivities: boolean;
  includeFollowUps: boolean;
  defaultReminder: string;
};
export type CalendarSettings = CalendarSettingsInput & { id: string };
