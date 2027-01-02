import type { Paginated } from "@dark-horse-safety/types";
import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import { whole, type Blank } from "@/lib/whole-answer";
import type { BillDocument, CrmChoice, CrmRecordEvent } from "@/lib/crm-api";
import type { DashboardPeriod } from "@/lib/operations-api";

export type ApiData<T> = { data: T };
export type ApiList<T> = ApiData<Paginated<T>>;

export type HrListParams = {
  q?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  direction?: "asc" | "desc";
  [key: string]: string | number | boolean | undefined;
};

function q(params?: HrListParams) {
  return ApiClient.query(params);
}

export type HrEmployee = {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  name: string;
  roleTitle: string;
  status: "ACTIVE" | "NEED_REVIEW" | "OFFLINE" | string;
  assignedTruck?: string | null;
  hoursThisCycle: number;
  certExpiringLabel: string;
  certExpiringTone: string;
  bbsThisWeek: string;
  crew?: string | null;
  certificationHeld?: string | null;
  hasOpenTimeEdit: boolean;
  missingBbs: boolean;
  onLeave: boolean;
  supervisor?: { id: string; code: string; name: string } | null;
};

/** Private details of one employee, for admins only. */
export type HrRestrictedFields = {
  available: boolean;
  reason: string;
  /** Field keys an admin changed from the delivered value. */
  edited: string[];
  /** key is null when the field cannot be edited; value is "" when nothing is on file. */
  fields: Array<{ key: string | null; label: string; value: string }>;
};

/** One pay check from the client's payroll export. */
export type HrPayCheck = {
  id: string;
  checkDate: string;
  regularHours: number;
  overtimeHours: number;
  ptoHours: number;
  /** Null when the server cannot read it. */
  gross: number | null;
  /** ADP pay rates for this check. */
  payRates: string;
  /** Payment method for this check. */
  payment: string;
};

export type HrEmployeeExpense = { id: string; code: string; expenseDate: string; merchant: string; category: string | null; amount: number };

type HrPersonLink = { id: string; code: string; name: string };

/** The employee page's header and Overview, and the edit form. Restricted fields are never in it (see employeeRestricted). */
export type HrEmployeeDetail = {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  name: string;
  /** As stored; for payroll people it is the payroll name (the join key to pay checks), never changed in the app. */
  displayName: string | null;
  /** Other spellings used on job tickets (nicknames, first name only). */
  otherNames: string[];
  /** Loaded from the client's files. */
  imported: boolean;
  status: "ACTIVE" | "NEED_REVIEW" | "OFFLINE" | string;
  archivedAt: string | null;
  roleTitle: string;
  jobTitle: string | null;
  email: string | null;
  crew: string | null;
  hireDate: string | null;
  lastDay: string | null;
  terminatedAt: string | null;
  offboardingStartedAt: string | null;
  /** The last day of the approved time off that covers today. */
  offUntil: string | null;
  /** An empty id: a name in the payroll file that is not tied to an employee. */
  supervisor: HrPersonLink | null;
  reports: HrPersonLink[];
  assignedTruck: string | null;
  /** The truck's page in Fleet. */
  truck: { id: string; name: string } | null;
  /** The client's payroll profile (supp_profile), or null when the person is not in it. */
  payrollProfile: { department: string | null; firstPaycheck: string | null; lastPaycheck: string | null; statusNote: string | null; periodNote: string | null } | null;
  /** Outside trainees only. */
  company: string | null;
  /** What each tab holds for the signed-in user; 0 when there is nothing or it is not theirs to see. */
  counts: { jobs: number; tickets: number; time: number; forms: number; training: number; timeOff: number; equipment: number; history: number };
  // Admins and supervisors only, from here on.
  notes?: Array<{ id: string; text: string; createdAt: string }>;
  canEmailResetLink?: boolean;
  employmentType?: string;
  payType?: string;
  emergencyContactName?: string | null;
  overtimeEligible?: boolean;
  adpEmployeeId?: string | null;
  defaultTimeCategory?: string | null;
  mobileAppAccess?: boolean;
  sseEnabled?: boolean;
  sseMentorId?: string | null;
  ssePeriodDays?: number | null;
  sseEvaluationSchedule?: string | null;
  companyCreditCard?: boolean;
  assignedEquipment?: string[];
  ppeIssued?: string[];
  certificationHeld?: string | null;
  certReminderLeadDays?: number | null;
  certIssuingBody?: string | null;
  certIssueDate?: string | null;
  certExpiryDate?: string | null;
  // Admins only.
  payHistory?: Array<{ id: string; date: string; by?: string; label: string }>;
  /** Changes noted on the employee itself: created, note added, offboarding. */
  recorded?: Array<{ id: string; at: string; label: string }>;
};

export type HrEmployeeJob = {
  id: string;
  code: string;
  status: string;
  /** The status as the job's own page words it, and a client job's label (lib/job-label). */
  shownStatus?: string | null;
  jobLabel?: "NO_PAPERWORK" | "SCHEDULED" | null;
  jobType: string | null;
  date: string | null;
  endDate: string | null;
  customer: { id: string; name: string };
  location: { id: string; name: string } | null;
  /** The site as typed on the client's form, when it is not in the site list. */
  siteText: string | null;
  /** Admins and supervisors only; null when no time is recorded on the job. */
  hours?: number | null;
};

/** What a customer was billed on one of the person's tickets. Not pay. */
export type HrEmployeeTicket = {
  id: string;
  code: string;
  date: string;
  customer: { id: string; name: string };
  job: { id: string; code: string } | null;
  total: number | null;
  documents: BillDocument[];
};

export type HrEmployeeTimeCycle = {
  label: string;
  start: string | null;
  end: string | null;
  hours: number;
  byType: Array<{ type: string; hours: number }>;
  entries: Array<{
    id: string;
    date: string;
    category: string;
    hours: number;
    clockIn: string | null;
    clockOut: string | null;
    status: string;
    customerName: string | null;
    job: { id: string | null; code: string } | null;
    /** Repeats another entry, so its hours are not counted again. */
    repeated: boolean;
  }>;
};

export type HrEmployeeForms = {
  sse: Array<{
    id: string;
    date: string;
    number: string;
    role: "SSE" | "MENTOR";
    with: string;
    withId: string | null;
    submitter: string;
    /** Admins and supervisors only. */
    rating?: number | null;
  }>;
  sent: Array<{ number: string; name: string; date: string | null; draft: boolean; workOrderCode: string | null; href: string | null }>;
  closeouts: Array<{ id: string; status: string; submittedAt: string; workOrder: { id: string; code: string } }>;
  // Empty for operators.
  timeEdits: Array<{ id: string; date: string; status: string; type: string; workOrderCode: string | null }>;
  timeCorrections: Array<{ submission: string | null; date: string | null; clockIn: string | null; clockOut: string | null; reason: string | null }>;
};

export type HrEmployeeTraining = {
  id: string;
  topic: string;
  kind: string | null;
  date: string | null;
  expiresAt: string | null;
  instructor: string | null;
  source: string | null;
  score: string | null;
  status: string;
  submissionNumber: string | null;
  certificateUrl: string | null;
};

export type HrEmployeeTimeOff = {
  items: Array<{ id: string; status: string; start: string; end: string; days: number; /** Admins and supervisors only. */ type?: string }>;
  /** Admins and supervisors only: hours paid by type on the ADP earnings records (check dates from-to), or null when none. */
  paid?: { pto: number; sick: number; holiday: number; from: string | null; to: string | null } | null;
};

export type HrEmployeeEquipment = {
  assets: Array<{ code: string; label: string; type: string | null; status: string }>;
  given: string[];
  ppe: string[];
};

export type HrOffboardingTask = {
  id: string;
  category: string;
  label: string;
  blocking: boolean;
  dueDate: string;
  status: "PENDING" | "COMPLETE" | "BLOCKED" | string;
};

export type HrOffboarding = {
  employeeId: string;
  name: string;
  roleTitle: string;
  lastDay: string;
  startedAt?: string | null;
  progress: { complete: number; total: number };
  categories: Array<{
    category: string;
    complete: number;
    total: number;
    tasks: HrOffboardingTask[];
  }>;
  tasks: HrOffboardingTask[];
  outstandingItems: Array<{
    id: string;
    label: string;
    badge: string;
    badgeTone: string;
    amount: number | null;
  }>;
};

export type HrTerminationPreview = HrOffboarding & {
  totalLiability: number;
  warnings: string[];
};

export type HrEmployeeKpi = {
  active: number;
  activeDelta: number;
  period?: DashboardPeriod | null;
  hoursThisCycle: number;
  hoursAvg: number;
  pendingRequests: number;
  pendingEdits: number;
  pendingTimeOff: number;
  trainingFlags: number;
  trainingFlagsMeta: string;
};

export type HrEmployeeFilterOptions = {
  statuses: { value: string; label: string }[];
  roles: { value: string; label: string }[];
  crews: { value: string; label: string }[];
  trucks: { value: string; label: string }[];
  certifications: { value: string; label: string }[];
  supervisors: { value: string; label: string }[];
  wizard?: {
    roles: string[];
    employmentTypes: string[];
    payTypes: string[];
    timeCategories: string[];
    roleTemplates: string[];
    certificationTypes: string[];
    reminderLeadDays: { value: string; label: string }[];
    equipmentOptions: string[];
    ppeOptions: string[];
    trucks: string[];
    crews: string[];
    ssePeriods: { value: string; label: string }[];
    sseSchedules: string[];
  };
};

export type HrLoginRole = "ADMIN" | "SUPERVISOR" | "OPERATOR" | "TECHNICIAN";

export type HrWaitingSignUp = {
  id: string;
  /** As typed by whoever signed up. It proves nothing. */
  typedName: string;
  signInName: string | null;
  signedUpAt: string;
};

/** The login of one employee. Admins only. */
export type HrEmployeeAccess =
  | {
      status: "NONE";
      /** Why this record cannot have a login. */
      refusal: string | null;
      /** `listedAs` is the name on the client's login list; `shared` when more people on it use this login. */
      suggestion: { email: string; listedAs: string | null; shared: boolean } | null;
      signUps: HrWaitingSignUp[];
    }
  | {
      status: "ACTIVE" | "LOCKED" | "DISABLED" | "INVITED" | "PENDING_PASSWORD";
      refusal: string | null;
      signInName: string | null;
      role: HrLoginRole;
      lastSignInAt: string | null;
      lockedUntil: string | null;
      phoneApp: boolean;
      temporaryPasswordUntil: string | null;
      /** The signed-in admin's own login. */
      self: boolean;
    };

/** What the phone app holds of one person. Admins only. */
export type HrPhoneApp = {
  phoneApp: boolean;
  login: {
    name: string;
    email: string | null;
    phone: string | null;
    madeAt: string;
    lastSignInAt: string | null;
    /** Null: the office made this login. */
    signUp: { approvedAt: string; approvedBy: string } | null;
  } | null;
  notificationsEnabled: boolean | null;
  sync: { auto: boolean; everyMinutes: number } | null;
  /** Used at clock-in when their default category is non-billable. */
  nonBillableReason: string | null;
  /** lat and lng are null when the address was typed by hand. */
  home: { address: string | null; lat: number | null; lng: number | null; setAt: string | null } | null;
  homeRequests: Array<HrPhoneRequest & { address: string; lat: number | null; lng: number | null; reason: string | null }>;
  accessRequests: Array<HrPhoneRequest & { text: string | null }>;
  phones: Array<{
    id: string;
    platform: string;
    appVersion: string | null;
    locationPermission: string | null;
    pushEnabled: boolean;
    firstSeenAt: string;
    lastSeenAt: string;
  }>;
  places: Array<{
    id: string;
    kind: "CLOCK_IN" | "CLOCK_OUT" | "CHECK_IN";
    at: string | null;
    day: string;
    lat: number;
    lng: number;
    distanceMi: number | null;
    site: string | null;
    job: string | null;
    timeEntryId: string | null;
    flagged: boolean;
  }>;
  /** There may be older places than these. */
  morePlaces: boolean;
};
type HrPhoneRequest = { id: string; status: string; sentAt: string; decidedAt: string | null; decidedBy: string | null; note: string | null };

/** Shown once: the API keeps no copy of the password. */
export type HrTemporaryPassword = {
  signInName: string;
  temporaryPassword: string;
  temporaryPasswordUntil: string;
};

export type HrTimeEntryDoc = {
  id: string;
  name: string;
  impact: string;
  status: string;
};

export type HrTimeEntryHistory = {
  id: string;
  at: string;
  label: string;
  detail?: string;
  /** Who did it; missing on older lines. */
  actor?: string;
};

export type HrTimeEntry = {
  id: string;
  /** TE-000001; null on the client's timesheet rows. */
  code?: string | null;
  date: string;
  dateLabel: string;
  cycleLabel: string;
  technician: { id: string; code: string; name: string };
  workOrderShort?: string | null;
  workOrderCode?: string | null;
  /** The work order the typed WO code names, when it exists. */
  workOrderId?: string | null;
  category: string;
  clockIn?: string | null;
  clockOut?: string | null;
  source: string;
  hours: number;
  workHours?: number | null;
  travelHours?: number | null;
  billable: boolean;
  gpsFlagged: boolean;
  gpsLabel: string;
  status: string;
  locked: boolean;
  correctionRequested: boolean;
  systemSuggestedHours?: number | null;
  correctionApplied?: boolean;
  correctionReason?: string | null;
  jobLocation?: string | null;
  jobType?: string | null;
  salesTicketId?: string | null;
  salesTicketCode?: string | null;
  customerName?: string | null;
  missingDocs?: boolean;
  docsSubmitted?: number;
  docsRequired?: number;
  payrollBlockCount?: number;
  gpsStatusLabel?: string | null;
  clockInLat?: number | null;
  clockInLng?: number | null;
  clockInDistanceMi?: number | null;
  clockOutLat?: number | null;
  clockOutLng?: number | null;
  clockOutDistanceMi?: number | null;
  jobLat?: number | null;
  jobLng?: number | null;
  jobSiteLabel?: string | null;
  payrollHours?: number;
  billableHours?: number;
  nonBillableReason?: string | null;
  nonBillableHours?: number | null;
  nonBillableContext?: string | null;
  adminNote?: string | null;
  requiredDocuments?: HrTimeEntryDoc[];
  editHistory?: HrTimeEntryHistory[];
  notes?: Array<{ id: string; text: string; createdAt: string }>;
  gpsTrail?: Array<{ at: string; lat: number; lng: number }>;
  /** The client's QA flags on the imported row. */
  importFlags?: string[];
  /** Set when this client row repeats another entry; it is not counted again. */
  duplicateOfId?: string | null;
  /** From the client's timesheets: read-only. */
  clientRecord?: boolean;
};

/** One entry with its job, crew, pay cycle and where it came from. */
export type HrTimeEntryDetail = HrTimeEntry & {
  job: {
    id: string;
    code: string;
    jobType: string | null;
    customer: { id: string; name: string } | null;
    location: { id: string; name: string } | null;
  } | null;
  ticket: { id: string; number: string; total: number | null } | null;
  /** Tickets on the job, when the entry is on a job and tied to none of them. */
  jobTickets?: number | null;
  /** The entry's GPS flags without a decision yet. */
  gpsFlags: Array<{ id: string; noGps: boolean; notAssigned: boolean; at: "CLOCK_IN" | "CLOCK_OUT" }>;
  /** Who approved or rejected an entry made in the app, and when; null while it waits, and for the client's rows. */
  decided?: { by: string | null; at: string } | null;
  /** Everybody else with time on the job, one line per person and day. */
  crew: Array<{
    id: string;
    name: string;
    sameDay: boolean;
    date: string;
    hours: number;
    clockIn: string | null;
    clockOut: string | null;
    entryId: string;
    entries: number;
  }>;
  /** This person's time in the pay cycle of the entry, this one included. */
  period: {
    cycle: { id: string; code: string; startDate: string; endDate: string } | null;
    startDate: string;
    endDate: string;
    /** Without repeated rows. */
    hours: number;
    entries: Array<{
      id: string;
      date: string;
      hours: number;
      category: string;
      nonBillableReason: string | null;
      clockIn: string | null;
      clockOut: string | null;
      workOrderCode: string | null;
      workOrderId: string | null;
      customerName: string | null;
      repeated: boolean;
    }>;
  };
  /** The client's timesheet; null for an entry made in the app. */
  sheet: {
    kind: "WEEKLY" | "OFFICE" | "DAILY" | "CYCLE";
    number: string | null;
    date: string | null;
    supervisor: { name: string; id: string | null } | null;
    /** Found by person and day, not by the exact line. */
    byDay: boolean;
  } | null;
  pauses: Array<{ id: string; reason: string | null; note: string | null; photoUrl: string | null; startedAt: string; endedAt: string | null }>;
  original: { id: string; date: string; hours: number } | null;
  /** The time change the technician asked for, while it is not decided. */
  editRequest?: { id: string; status: "PENDING" | "NEEDS_CLARIFICATION" } | null;
};

const TIME_ENTRY: Blank<HrTimeEntryDetail> = { technician: {}, crew: [], period: { entries: [] }, pauses: [], gpsFlags: [] };

/** The figures of the shown days and filters; a repeated row counts only as repeated. */
export type HrTimeEntryKpi = {
  entries: number;
  hours: number;
  billableEntries: number;
  billableHours: number;
  people: number;
  /** Sent from the phone and waiting for a decision. */
  toApprove: number;
  missingClockOut: number;
  /** Regular time that names no job. */
  jobMissing: number;
  gpsFlagged: number;
  repeated: number;
  /** null when dates or all time are shown. */
  period: DashboardPeriod | null;
};

type HrTimeChoice = { value: string; label: string; n: number };
export type HrTimeEntryFilterOptions = {
  /** The pay cycles that hold time. */
  cycles: Array<{ id: string; code: string; startDate: string; endDate: string }>;
  technicians: HrTimeChoice[];
  customers: HrTimeChoice[];
  jobTypes: HrTimeChoice[];
  categories: HrTimeChoice[];
  billable: HrTimeChoice[];
  workOrder: HrTimeChoice[];
  flags: HrTimeChoice[];
  statuses: HrTimeChoice[];
};
const TIME_CHOICES: Blank<HrTimeEntryFilterOptions> = { cycles: [], technicians: [], customers: [], jobTypes: [], categories: [], billable: [], workOrder: [], flags: [], statuses: [] };

/** One of the client's old time correction forms, read-only. The file does not say what was decided. */
export type HrCorrectionForm = {
  id: string;
  person: { id: string | null; name: string };
  /** YYYY-MM-DD */
  day: string | null;
  clockIn: string | null;
  clockOut: string | null;
  reason: string | null;
  number: string | null;
  gps: { lat: number; lon: number } | null;
};
export type HrCorrectionFormList = Paginated<HrCorrectionForm> & {
  all: number;
  choices: { tech: HrTimeChoice[]; year: HrTimeChoice[] };
};
export type HrCorrectionFormDetail = HrCorrectionForm & {
  /** The person's time entries of that day. */
  entries: Array<{ id: string; clockIn: string | null; clockOut: string | null; hours: number; customerName: string | null; repeated: boolean }>;
  /** The other days asked for on the same form. */
  sameForm: HrCorrectionForm[];
  /** How many forms this person sent in, this one included. */
  personForms: number;
};
const CORRECTION_FORMS: Blank<HrCorrectionFormList> = { items: [], choices: { tech: [], year: [] } };
const CORRECTION_FORM: Blank<HrCorrectionFormDetail> = { person: {}, entries: [], sameForm: [] };

export type HrTimeEditRequest = {
  id: string;
  employeeId: string;
  technician: { id: string; code: string; name: string };
  timeEntryId?: string | null;
  workDate: string;
  dateLabel: string;
  cycleLabel: string;
  workOrderCode?: string | null;
  customerName?: string | null;
  type: string;
  typeLabel: string;
  status: string;
  deltaHours: number;
  deltaLabel: string;
  differenceKind: string;
  relativeTime?: string | null;
  originalClockIn?: string | null;
  originalClockOut?: string | null;
  originalHours?: number | null;
  requestedClockIn?: string | null;
  requestedClockOut?: string | null;
  requestedHours?: number | null;
  technicianReason?: string | null;
  gpsContext?: string | null;
  /** Only the office sees this. */
  adminNote?: string | null;
  /** Questions and answers, oldest first. */
  messages?: { at: string; from: "OFFICE" | "EMPLOYEE"; name: string | null; text: string; attachmentUrl?: string; attachmentName?: string }[];
  /** What the technician was told with the decision. */
  decisionNote?: string | null;
  decidedByName?: string | null;
  needsClarification: boolean;
  lockedCycle?: boolean;
  payrollCycleLabel?: string | null;
  cycleClosedLabel?: string | null;
  dollarDelta?: number | null;
  /** For admins only. */
  dollarDeltaLabel?: string | null;
  auditWarning?: string | null;
  offCycleRunLabel?: string | null;
  overrideByName?: string | null;
  overrideAt?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type HrTimeEditRequestKpi = {
  pending: number;
  needsClarification: number;
  approvedCycle: number;
  avgTurnaroundHours: number | null;
  rejectedCycle: number;
  /** null when no pay cycle covers today. */
  lockedCycle: boolean | null;
  cycleLabel: string | null;
};

export type HrTimeOffRequest = {
  id: string;
  employeeId: string;
  employee: { id: string; code: string; name: string; crew?: string | null };
  /** Leave type, reason, notes, files and balance: absent for anyone but admins and supervisors. */
  type?: string;
  /** NO_APPROVAL_RECORDED: a client form without an approval. It is history and can't be decided. */
  status: string;
  startDate: string;
  endDate: string;
  startLabel: string;
  endLabel: string;
  dayCount: number;
  hoursRequested: number;
  balanceAfter?: number | null;
  /** null: no cover recorded on a request that is already over. */
  coverage: "COVERED" | "NEEDED" | null;
  durationMode?: string;
  partialHours?: number | null;
  coveragePersonId?: string | null;
  coveragePersonName?: string | null;
  allowOverride?: boolean;
  overrideRoles?: string[];
  requireOverrideReason?: boolean;
  notifySupervisor?: boolean;
  attachments?: Array<{ name?: string; size?: string; kind?: string; url?: string }>;
  requestedAt: string;
  requestedLabel: string;
  reason?: string | null;
  /** From the client's files: the form fields below are what it said. */
  imported: boolean;
  submissionNumber: string | null;
  returnDate: string | null;
  partDayDetail?: string | null;
  formType?: string | null;
  formStatus: string | null;
  formFlags: string[];
  decisionNote?: string | null;
  decidedAt: string | null;
  onCallDates?: string[];
  assignedJobs?: Array<{ code: string; date: string; label?: string }>;
  createdAt: string;
  updatedAt: string;
};

export type HrTimeOffPreview = {
  dayCount: number;
  hoursRequested: number;
  durationMode: string;
  /** null: not checked (leave type uses no balance, or none on file; see balanceNote). */
  balanceBefore: number | null;
  balanceAfter: number | null;
  shortfall: number;
  insufficient: boolean;
  balanceBeforeLabel: string;
  balanceAfterLabel: string;
  balanceNote: string | null;
  insufficientMessage: string | null;
  coverageConflict: {
    message: string;
    personName: string;
    rangeLabel: string;
  } | null;
};

export type HrTimeOffCoverageCheck = {
  id: string;
  kind: "OVERLAP" | "CONFLICT";
  label: string;
  detail: string;
  tone: "warning" | "danger";
};

export type HrTimeOffReview = {
  request: HrTimeOffRequest;
  summary: string;
  conflictCount: number;
  coverageChecks: HrTimeOffCoverageCheck[];
  balance: {
    current: number | null;
    requested: number;
    requestedDays: number;
    after: number | null;
    status: "SUFFICIENT" | "INSUFFICIENT" | "NOT_CHECKED";
    note: string | null;
  };
};

export type HrTimeOffCalendarEvent = {
  id: string;
  employeeName: string;
  /** Admins and supervisors only. */
  type?: string;
  status: string;
  startDate: string;
  endDate: string;
  startLabel: string;
  endLabel: string;
  coverage: "COVERED" | "NEEDED" | null;
};

export type HrTimeOffCalendar = {
  year: number;
  month: number;
  monthLabel: string;
  events: HrTimeOffCalendarEvent[];
};

export type HrTimeOffKpi = {
  pending: number;
  pendingMeta: string;
  approved: number;
  approvedMeta: string;
  denied: number;
  deniedMeta: string;
  upcoming: number;
  upcomingMeta: string;
  coverageNeeded: number;
  coverageNeededMeta: string;
};

export type HrPayCycleRow = {
  id: string;
  code: string;
  cycleLabel: string;
  dateRange: string;
  startDate: string;
  endDate: string;
  lockTime: string;
  /** OPEN, UPCOMING, ENDED – NOT LOCKED or LOCKED. */
  status: string;
  locked: boolean;
  canLock: boolean;
  /** Locked and not paid. */
  canUnlock: boolean;
  /** The day on the client's pay checks; null until the cycle is paid. */
  checkDate: string | null;
  /** With a pay check, or before that the people on the Payroll page; null for a cycle that has not started. */
  people: number | null;
  hours: number | null;
  /** Null when not known. */
  amount: number | null;
  /** What to say instead when `amount` is null. */
  amountLabel: string | null;
  isCurrent: boolean;
};

export type HrPayCycleHoliday = {
  id: string;
  dateLabel: string;
  observedOn: string;
  name: string;
  hoursCredited: number;
};

export type HrPayCycleOverview = {
  year: number;
  years: number[];
  cycleCount: number;
  headerSubtitle: string;
  cycles: HrPayCycleRow[];
  overtime: {
    dailyOtThresholdHrs: number;
    weeklyOtThresholdHrs: number;
    otMultiplier: number;
    doubleTimeAfterHrs: number;
    minBillableBlock: string;
    roundTo: string;
  };
  holidays: HrPayCycleHoliday[];
  holidaysMeta: string;
  currentCycle: {
    id: string;
    code: string;
    dateRange: string;
    status: string;
    locked: boolean;
    canLock: boolean;
    /** Locked and not paid. */
    canUnlock: boolean;
    activeEmployees: number;
    daysRemaining: number;
    totalHours: number;
    pendingEdits: number;
    lockedEntries: number;
  } | null;
  ptoRules: {
    annualPtoDays: number;
    accrualRatePerPeriod: number;
    annualSickDays: number;
    carryoverCapDays: number;
    noticeRequiredDays: number;
    blackout: string;
  };
  cadence: {
    cadence: string;
    cycleLengthDays: number;
    lockTime: string;
    autoApproveRules: string;
    gracePeriodDays: number;
  };
  notes?: string | null;
};

export type HrPayrollException = {
  id: string;
  label: string;
  tone: "warn" | "danger" | "info";
  kind?: string;
  /** The time entry of a missing clock-out, which is entered on the Payroll page itself. */
  targetId?: string;
  /** Where every other one is solved. */
  href?: string;
};

/** One person in a pay cycle, the same on both steps of Payroll. */
export type HrPayrollRow = {
  id: string;
  employeeId: string;
  name: string;
  code: string;
  /** Timesheet hours: on jobs, and all other work with training. Together they are workedHours. */
  jobHours: number;
  otherWorkHours: number;
  workedHours: number;
  /** workedHours again, split into regular time and overtime. */
  rtHours: number;
  otHours: number;
  holidayHours: number;
  sickHours: number;
  vacationHours: number;
  /** Leave and other hours of a pay check that does not say what kind they are. */
  ptoHours: number;
  otherHours: number;
  /** Everything above added up. */
  totalHours: number;
  /** On the pay checks: 0 when a check gives no hours, null without a check. */
  paidHours: number | null;
  /** No timesheet in the cycle: the hours above are the pay check's. */
  hoursFromChecks: boolean;
  /** Null when not known; `grossLabel` is what to show. */
  gross: number | null;
  grossLabel: string;
  adpCode: string | null;
  reviewerName: string;
  exceptions: HrPayrollException[];
  /** PAID, NO_CHECK, READY, REVIEW, BLOCK or EXPORTED. */
  status: string;
  /** The export file this person is in. */
  exportNumber: number | null;
};

/** Somebody who is not in the next file for ADP, and why. */
export type HrExportPerson = { employeeId: string; name: string; code: string; reason: string };

export type HrPayrollExport = {
  id: string;
  number: number;
  at: string;
  exportedByName: string | null;
  filename: string;
  /** The file can be downloaded again. */
  kept: boolean;
  people: Array<{ employeeId: string; name: string; code: string; hours: number }>;
};

/** One request in an off-cycle run. */
export type HrOffCycleRequest = {
  id: string;
  employeeId: string;
  name: string;
  code: string;
  cycle: string;
  hours: number;
  /** Null when not known. */
  pay: number | null;
  /** Waiting for the technician's answer. */
  waiting: boolean;
};

export type HrPayCycleOption = {
  id: string;
  code: string;
  startDate: string;
  endDate: string;
  dateRange: string;
  status: string;
  locked: boolean;
};

export type HrPayrollKpi = {
  cycleId: string;
  cycleCode: string;
  startDate: string;
  endDate: string;
  /** PAID SEP 25, 2026, LOCKED, OPEN, UPCOMING or ENDED – NOT LOCKED. */
  cycleStatus: string;
  /** The date on the client's pay checks: the cycle is paid, so nothing can be approved, locked or exported. */
  paidOn: string | null;
  locked: boolean;
  /** Started and not locked yet. */
  canLock: boolean;
  /** "derived": dates worked out from the client's pay check dates; "generated": added by the app's biweekly calendar. */
  cycleSource: "derived" | "generated" | null;
  payrollApprovedAt: string | null;
  payrollApprovedBy: string | null;
  payrollExportedAt: string | null;
  /** The last day of the cycle is not over, so it can't be exported yet. */
  running: boolean;
  /** Set while this cycle is empty: the latest cycle that was worked. */
  latestWithData?: { id: string; dateRange: string } | null;
  /** Set while another cycle than the current one is shown. */
  currentCycle?: { id: string; dateRange: string } | null;
  /** The screen opened on the last worked cycle because the current one is empty. */
  currentIsEmpty?: boolean;
  people: number;
  checks: number;
  /** Each one is the sum of the rows. */
  hours: {
    job: number;
    otherWork: number;
    worked: number;
    regular: number;
    overtime: number;
    holiday: number;
    sick: number;
    vacation: number;
    pto: number;
    other: number;
    total: number;
    paid: number;
  };
  withTimesheet: number;
  noTimesheet: number;
  /** The pay checks say what the overtime is; false: it is worked out from the timesheet. */
  overtimeFromChecks: boolean;
  weeklyLimit: number;
  gross: string;
  withoutPay: number;
  /** Only when the pay checks split their pay. */
  grossParts: { regular: string; overtime: string; leave: string; other: string } | null;
  /** The hours pay is worked out from while there is no pay check. */
  basisHours: number;
  exceptions: number;
  missingDocs: number;
  statuses: Record<string, number>;
  anyAdp: boolean;
  anyReviewer: boolean;
  /** Only for a cycle that still has to be exported. */
  missingAdp: { people: number; firstEmployeeId: string } | null;
};

export type CreateEmployeeBody = {
  firstName: string;
  lastName: string;
  roleTitle: string;
  displayName?: string;
  status?: string;
  supervisorId?: string;
  assignedTruck?: string;
  crew?: string;
  email?: string;
  phone?: string;
  homeAddress?: string;
  dateOfBirth?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  jobTitle?: string;
  hireDate?: string;
  employmentType?: string;
  payType?: string;
  payRate?: string;
  overtimeEligible?: boolean;
  adpEmployeeId?: string;
  defaultTimeCategory?: string;
  certificationHeld?: string;
  certIssueDate?: string;
  certExpiryDate?: string;
  certIssuingBody?: string;
  certReminderLeadDays?: number;
  assignedEquipment?: string[];
  ppeIssued?: string[];
  companyCreditCard?: boolean;
  cardLast4?: string;
  roleTemplate?: string;
  moduleOverrides?: string;
  mobileAppAccess?: boolean;
  sendInvite?: boolean;
  sseEnabled?: boolean;
  sseMentorId?: string;
  ssePeriodDays?: number;
  sseEvaluationSchedule?: string;
};

export type HrDashboardStat = {
  value: number | string;
  meta: string;
  action: string;
  href: string;
  icon: string;
};

export type HrDashboardReviewItem = {
  id: string;
  category: string;
  categoryLabel: string;
  title: string;
  href: string;
};

export type HrDashboardActivityItem = {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  status: string;
  statusVariant: string;
  href: string;
  at: string;
};

export type HrDashboardOverview = {
  lastSyncAt: string;
  lastSyncLabel: string;
  stats: {
    activeEmployees: HrDashboardStat;
    onShift: HrDashboardStat;
    pendingRequests: HrDashboardStat;
    timeOffReqs: HrDashboardStat;
    certExpirations: HrDashboardStat;
    payrollReady: HrDashboardStat;
    trainingDue: HrDashboardStat;
    onboarding: HrDashboardStat;
    supervisorRouting: HrDashboardStat;
  };
  needingReview: HrDashboardReviewItem[];
  activity: HrDashboardActivityItem[];
  reviewCategories: Array<{ id: string; label: string }>;
  activityTypes: Array<{ id: string; label: string }>;
};

export type HrCockpit = {
  syncedAt: string;
  period: DashboardPeriod | null;
  /** latestEntryDay: the last timesheet day, set when the cycle has no time entries. */
  cycle: {
    number: number; code: string | null; status: string | null;
    day: number; totalDays: number; lockIn: string; latestEntryDay: string | null;
  };
  kpis: {
    /** Current staff, as the Employees page's Active tile counts them. */
    staff: number; blockedAtGate: number; leaving: number;
    /** The cycle's jobs: with forms filed, and all of them. */
    docsPct: number | null; docsSubmitted: number; docsRequired: number;
    /** Requests waiting for a yes or no: the sum of decisionsDetail without newHires. */
    decisions: number;
    /** Time entries that still hold up the cycle, and the Time Entries status filter that shows them. */
    blocking: number; blockingStatus: "PENDING" | "MISSING_CO" | "REJECTED" | null;
  };
  /** Null for anyone but an admin (company pay data). Amounts are null when there are hours but no pay on file. */
  gross: null | {
    total: number | null; hours: number; techs: number;
    /** False: the pay checks don't say which hours are overtime or PTO, so `regular` holds them all. */
    split: boolean;
    /** Pay outside regular, overtime and PTO. Part of `total`. */
    other: number | null;
    /** Cycle shown; source PAY_CHECKS = totals are the pay checks issued for the cycle. */
    cycleCode: string | null; cycleDates?: string | null; source: "TIME_ENTRIES" | "PAY_CHECKS";
    /** People with hours whose pay is not known: not in the total. */
    withoutPay: number;
    regular: { hours: number; value: number | null }; overtime: { hours: number; value: number | null }; pto: { hours: number; value: number | null };
  };
  timeEntry: { pct: number; approved: number; total: number; pending: number; gps: number; blocked: number };
  decisionsDetail: {
    timeEdits: { count: number; clarify: number };
    timeOff: { count: number; needsCoverage: number };
    gpsFlags: { count: number; explained: number; awaiting: number };
    newHires: { count: number };
  };
  /** billingPct null: no worked hours to divide by. deductionTotal null for non-admins. */
  bonus: { quarter: number; billingPct: number | null; docPct: number | null; deductionCount: number; deductionTotal: number | null; bbsCards?: number; bbsLatest?: string | null };
  certs: { expiring: Array<{ label: string; who: string; days: number }>; withExpiry: number; assignmentsDue: number; sseOpen: number; sseForms: number };
  /** Everyone with hours or a job in the cycle, most hours first. */
  crew: Array<{
    id: string; name: string;
    /** null: on a job in the cycle but no time entry. */
    hours: number | null;
    jobs: number; jobsFiled: number; jobsMissing: Array<{ id: string; code: string; date: string | null; customer: string | null }>;
    bbs: number;
    /** null: no certificate on file has an expiry date. */
    certs: "EXPIRED" | "EXPIRING" | "NONE EXPIRING SOON" | "NO EXPIRY ON FILE" | null;
    /** From the filed forms only; null: no jobs, nothing measured. */
    bonus: "ON TRACK" | "PARTIAL" | "AT RISK" | null;
  }>;
  onCall: { weekends: Array<{ date: string; label: string; person: string | null }>; unassigned: string[]; weekendsLeft: number };
};

export const hrApi = {
  dashboardCockpit: (cycleId?: string) =>
    api.get<ApiData<HrCockpit>>(`/hr/dashboard/cockpit${q({ cycleId })}`),

  employeesKpi: () =>
    api.get<ApiData<HrEmployeeKpi>>("/hr/employees/kpi"),
  listEmployees: (params?: HrListParams) =>
    api.get<ApiList<HrEmployee>>(`/hr/employees${q(params)}`),
  /** CSV of every employee matching the list filters, built by the API. */
  exportEmployees: (params?: HrListParams) =>
    api.get<ApiData<{ csv: string; filename: string; count: number }>>(`/hr/employees/export${q(params)}`),
  employeeFilterOptions: () =>
    api.get<ApiData<HrEmployeeFilterOptions>>("/hr/employees/filter-options"),
  getEmployee: (id: string) =>
    api.get<ApiData<HrEmployeeDetail>>(`/hr/employees/${id}`).then(whole<HrEmployeeDetail>({ otherNames: [], reports: [], counts: {} })),
  /** Admins only (403 for others). */
  employeePayChecks: (id: string) => api.get<ApiData<HrPayCheck[]>>(`/hr/employees/${id}/pay-checks`),
  employeeJobs: (id: string, page: number, pageSize = 25) =>
    api.get<ApiList<HrEmployeeJob>>(`/hr/employees/${id}/jobs${q({ page, pageSize })}`),
  employeeTickets: (id: string, page: number) =>
    api.get<ApiList<HrEmployeeTicket>>(`/hr/employees/${id}/tickets${q({ page })}`),
  /** Admins and supervisors only. A page is 6 pay cycles. */
  employeeTime: (id: string, page: number) =>
    api.get<ApiList<HrEmployeeTimeCycle>>(`/hr/employees/${id}/time${q({ page, pageSize: 6 })}`),
  employeeForms: (id: string) => api.get<ApiData<HrEmployeeForms>>(`/hr/employees/${id}/forms`),
  employeeTraining: (id: string) => api.get<ApiData<HrEmployeeTraining[]>>(`/hr/employees/${id}/training`),
  employeeTimeOff: (id: string) => api.get<ApiData<HrEmployeeTimeOff>>(`/hr/employees/${id}/time-off`),
  employeeEquipment: (id: string) => api.get<ApiData<HrEmployeeEquipment>>(`/hr/employees/${id}/equipment`),
  /** Admins only: home, phones and the places sent. */
  employeePhoneApp: (id: string) => api.get<ApiData<HrPhoneApp>>(`/hr/employees/${id}/phone-app`),
  /** Admins only: who gave, changed or ended this person's login, and the dispatch checks a manager let past for them. */
  employeeHistory: async (id: string): Promise<ApiList<CrmRecordEvent>> => {
    const [access, dispatch] = await Promise.all(["EMPLOYEE_ACCESS", "EMPLOYEE"].map((type) => api.get<ApiList<CrmRecordEvent>>(`/history/${type}/${id}?pageSize=100`)));
    const items = [...access!.data.items, ...dispatch!.data.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { data: { ...access!.data, items, total: access!.data.total + dispatch!.data.total } };
  },
  employeeExpenses: (id: string) =>
    api.get<ApiData<HrEmployeeExpense[]> & { total: number; totalAmount: number }>(`/hr/employees/${id}/expenses`),
  /** Admins only. */
  employeeRestricted: (id: string) => api.get<ApiData<HrRestrictedFields>>(`/hr/employees/${id}/restricted`),
  /** Admins only. An empty value goes back to the delivered one. */
  updateEmployeeRestricted: (id: string, fields: Record<string, string>) =>
    api.patch<ApiData<HrRestrictedFields>>(`/hr/employees/${id}/restricted`, { fields }),
  createEmployee: (body: CreateEmployeeBody) =>
    api.post<ApiData<HrEmployee>>("/hr/employees", body),
  updateEmployee: (
    id: string,
    body: {
      [K in keyof CreateEmployeeBody]?: CreateEmployeeBody[K] | null;
    } & {
      onLeave?: boolean;
      bbsThisWeek?: string | null;
      missingBbs?: boolean;
      maxClockInRadiusEnabled?: boolean;
      maxClockInRadius?: string | null;
      minBillableBlock?: string | null;
      autoFlagNoShow?: string | null;
      statusChangeReason?: string | null;
      statusEffectiveDate?: string | null;
      payRateEffectiveDate?: string | null;
      supervisorEffectiveDate?: string | null;
    },
  ) => api.patch<ApiData<HrEmployeeDetail>>(`/hr/employees/${id}`, body),
  bulkAssignEmployees: (body: {
    ids: string[];
    supervisorId?: string;
    crew?: string;
    trainingLabel?: string;
  }) =>
    api.patch<ApiData<{ updated: number }>>(
      "/hr/employees/bulk-assign",
      body,
    ),
  addEmployeeNote: (id: string, text: string) =>
    api.post<ApiData<HrEmployeeDetail>>(`/hr/employees/${id}/notes`, { text }),
  addEmployeeTraining: (
    id: string,
    body: { name: string; expiresAt?: string; status?: string },
  ) =>
    api.post<ApiData<HrEmployeeDetail>>(`/hr/employees/${id}/training`, body),
  /** A short, read-only session as this person. */
  previewAsEmployee: (id: string) => api.post<ApiData<{ accessToken: string; expiresAt: string; name: string; role: string }>>(`/hr/employees/${id}/login/preview`, {}),
  resetEmployeePassword: (id: string) =>
    api.post<ApiData<{ message: string; email: string }>>(
      `/hr/employees/${id}/reset-password`,
      {},
    ),
  employeeAccess: (id: string) =>
    api.get<ApiData<HrEmployeeAccess>>(`/hr/employees/${id}/login`),
  giveEmployeeAccess: (id: string, body: { signInName: string; role: HrLoginRole }) =>
    api.post<ApiData<HrTemporaryPassword>>(`/hr/employees/${id}/login`, body),
  approveEmployeeSignUp: (
    id: string,
    body: { signUpId: string; signInName: string; role: HrLoginRole },
  ) => api.post<ApiData<HrTemporaryPassword>>(`/hr/employees/${id}/login/approve`, body),
  resetEmployeeAccess: (id: string) =>
    api.post<ApiData<HrTemporaryPassword>>(`/hr/employees/${id}/login/reset`, {}),
  disableEmployeeAccess: (id: string, reason: string) =>
    api.post<ApiData<HrEmployeeAccess>>(`/hr/employees/${id}/login/disable`, { reason }),
  enableEmployeeAccess: (id: string, body: { phoneApp?: boolean }) =>
    api.post<ApiData<HrEmployeeAccess>>(`/hr/employees/${id}/login/enable`, body),
  changeEmployeeRole: (id: string, role: HrLoginRole) =>
    api.post<ApiData<HrEmployeeAccess>>(`/hr/employees/${id}/login/role`, { role }),
  startOffboarding: (id: string, body?: { lastDay?: string }) =>
    api.post<ApiData<HrOffboarding>>(
      `/hr/employees/${id}/offboarding/start`,
      body ?? {},
    ),
  getOffboarding: (id: string) =>
    api.get<ApiData<HrOffboarding>>(`/hr/employees/${id}/offboarding`),
  updateOffboarding: (
    id: string,
    body: {
      lastDay?: string;
      tasks?: Array<{ id: string; status?: string }>;
    },
  ) =>
    api.patch<ApiData<HrOffboarding>>(
      `/hr/employees/${id}/offboarding`,
      body,
    ),
  terminationPreview: (id: string) =>
    api.get<ApiData<HrTerminationPreview>>(
      `/hr/employees/${id}/termination-preview`,
    ),
  terminateEmployee: (id: string) =>
    api.post<ApiData<HrEmployeeDetail>>(`/hr/employees/${id}/terminate`, {}),

  timeEntriesKpi: (params?: HrListParams) =>
    api.get<ApiData<HrTimeEntryKpi>>(`/hr/time-entries/kpi${q(params)}`),
  listTimeEntries: (params?: HrListParams) =>
    api.get<ApiList<HrTimeEntry>>(`/hr/time-entries${q(params)}`),
  timeEntryFilterOptions: (params?: HrListParams) =>
    api
      .get<ApiData<HrTimeEntryFilterOptions>>(`/hr/time-entries/filter-options${q(params)}`)
      .then(whole(TIME_CHOICES)),
  getTimeEntry: (id: string) =>
    api.get<ApiData<HrTimeEntryDetail>>(`/hr/time-entries/${id}`).then(whole(TIME_ENTRY)),
  exportTimeEntries: (params?: HrListParams) =>
    api.get<ApiData<{ csv: string; filename: string; count: number }>>(
      `/hr/time-entries/export${q(params)}`,
    ),
  bulkApproveTimeEntries: (ids: string[]) =>
    api.patch<ApiData<{ updated: number; message: string }>>(
      "/hr/time-entries/bulk-approve",
      { ids },
    ),
  requestTimeEntryCorrection: (
    id: string,
    body?: {
      reason?: string;
      nonBillableReason?: string;
      nonBillableHours?: number;
      nonBillableContext?: string;
    },
  ) =>
    api.post<ApiData<HrTimeEntry>>(
      `/hr/time-entries/${id}/request-correction`,
      body ?? {},
    ),
  addTimeEntryNote: (id: string, text: string) =>
    api.post<ApiData<HrTimeEntry>>(`/hr/time-entries/${id}/notes`, { text }),
  approveTimeEntry: (id: string) =>
    api.post<ApiData<HrTimeEntry>>(`/hr/time-entries/${id}/approve`, {}),
  rejectTimeEntry: (id: string, reason?: string) =>
    api.post<ApiData<HrTimeEntry>>(`/hr/time-entries/${id}/reject`, {
      reason,
    }),
  saveTimeEntryAdminNote: (id: string, adminNote: string) =>
    api.post<ApiData<HrTimeEntry>>(`/hr/time-entries/${id}/admin-note`, {
      adminNote,
    }),
  updateTimeEntryAdmin: (
    id: string,
    body: {
      hours?: number;
      payrollHours?: number;
      billableHours?: number;
      correctionApplied?: boolean;
      correctionReason?: string;
      clockIn?: string;
      clockOut?: string;
      adminNote?: string;
      nonBillableReason?: string;
      nonBillableHours?: number;
      nonBillableContext?: string;
    },
  ) => api.patch<ApiData<HrTimeEntry>>(`/hr/time-entries/${id}`, body),

  correctionForms: (params?: HrListParams) =>
    api.get<ApiData<HrCorrectionFormList>>(`/hr/time-edit-requests/forms${q(params)}`).then(whole(CORRECTION_FORMS)),
  correctionForm: (id: string) =>
    api.get<ApiData<HrCorrectionFormDetail>>(`/hr/time-edit-requests/forms/${id}`).then(whole(CORRECTION_FORM)),

  timeEditRequestsKpi: () =>
    api.get<ApiData<HrTimeEditRequestKpi>>("/hr/time-edit-requests/kpi"),
  listTimeEditRequests: (params?: HrListParams) =>
    api.get<ApiList<HrTimeEditRequest>>(
      `/hr/time-edit-requests${q(params)}`,
    ),
  getTimeEditRequest: (id: string) =>
    api.get<ApiData<HrTimeEditRequest>>(
      `/hr/time-edit-requests/${id}`,
    ),
  /** `note` is sent to the technician; `adminNote` stays in the office. */
  approveTimeEditRequest: (id: string, body: { note?: string; adminNote?: string } = {}) =>
    api.post<ApiData<HrTimeEditRequest>>(
      `/hr/time-edit-requests/${id}/approve`,
      body,
    ),
  adminOverrideTimeEditRequest: (
    id: string,
    body?: { adminNote?: string },
  ) =>
    api.post<ApiData<HrTimeEditRequest>>(
      `/hr/time-edit-requests/${id}/admin-override`,
      body ?? {},
    ),
  rejectTimeEditRequest: (id: string, reason?: string) =>
    api.post<ApiData<HrTimeEditRequest>>(
      `/hr/time-edit-requests/${id}/reject`,
      { reason },
    ),
  clarifyTimeEditRequest: (id: string, message?: string) =>
    api.post<ApiData<HrTimeEditRequest>>(
      `/hr/time-edit-requests/${id}/clarify`,
      { message },
    ),
  saveTimeEditAdminNote: (id: string, adminNote: string) =>
    api.post<ApiData<HrTimeEditRequest>>(
      `/hr/time-edit-requests/${id}/admin-note`,
      { adminNote },
    ),
  addTimeEditNote: (text: string, requestId: string) =>
    api.post<ApiData<HrTimeEditRequest>>(`/hr/time-edit-requests/add-note`, {
      text,
      requestId,
    }),
  exportTimeEditRequests: () =>
    api.get<ApiData<{ csv: string; filename: string }>>(
      "/hr/time-edit-requests/export",
    ),

  timeOffKpi: () => api.get<ApiData<HrTimeOffKpi>>("/hr/time-off/kpi"),
  listTimeOff: (params?: HrListParams) =>
    api.get<ApiList<HrTimeOffRequest>>(`/hr/time-off${q(params)}`),
  getTimeOff: (id: string) =>
    api.get<ApiData<HrTimeOffRequest>>(`/hr/time-off/${id}`),
  reviewTimeOff: (id: string) =>
    api.get<ApiData<HrTimeOffReview>>(`/hr/time-off/${id}/review`),
  timeOffCalendar: (params?: {
    year?: number;
    month?: number;
    status?: string;
    type?: string;
    coverage?: string;
    q?: string;
  }) =>
    api.get<ApiData<HrTimeOffCalendar>>(
      `/hr/time-off/calendar${q(params)}`,
    ),
  createTimeOff: (body: {
    employeeId: string;
    type: string;
    startDate: string;
    endDate: string;
    reason?: string;
    durationMode?: string;
    partialHours?: number;
    coveragePersonId?: string;
    coveragePersonName?: string;
    allowOverride?: boolean;
    overrideRoles?: string[];
    requireOverrideReason?: boolean;
    notifySupervisor?: boolean;
    attachments?: Array<{ name: string; size?: string }>;
  }) => api.post<ApiData<HrTimeOffRequest>>("/hr/time-off", body),
  previewTimeOff: (body: {
    employeeId: string;
    type: string;
    startDate: string;
    endDate: string;
    durationMode?: string;
    partialHours?: number;
    coveragePersonId?: string;
    coveragePersonName?: string;
  }) => api.post<ApiData<HrTimeOffPreview>>("/hr/time-off/preview", body),
  approveTimeOff: (id: string, adminNote?: string) =>
    api.post<ApiData<HrTimeOffRequest>>(`/hr/time-off/${id}/approve`, {
      adminNote,
    }),
  denyTimeOff: (id: string, reason?: string) =>
    api.post<ApiData<HrTimeOffRequest>>(`/hr/time-off/${id}/deny`, {
      reason,
    }),
  exportTimeOff: (params?: HrListParams) =>
    api.get<ApiData<{ csv: string; filename: string }>>(
      `/hr/time-off/export${q(params)}`,
    ),

  payCycleSettings: (year?: number) =>
    api.get<ApiData<HrPayCycleOverview>>(
      `/hr/pay-cycle${q({ year })}`,
    ),
  updatePayCycleOvertime: (body: Partial<HrPayCycleOverview["overtime"]>) =>
    api.patch<ApiData<unknown>>(`/hr/pay-cycle/settings/overtime`, body),
  updatePayCyclePto: (body: Partial<HrPayCycleOverview["ptoRules"]>) =>
    api.patch<ApiData<unknown>>(`/hr/pay-cycle/settings/pto`, body),
  updatePayCycleCadence: (body: Partial<HrPayCycleOverview["cadence"]>) =>
    api.patch<ApiData<unknown>>(`/hr/pay-cycle/settings/cadence`, body),
  updatePayCycleHoliday: (
    id: string,
    body: { name?: string; hoursCredited?: number; observedOn?: string },
  ) =>
    api.patch<ApiData<HrPayCycleHoliday>>(
      `/hr/pay-cycle/holidays/${id}`,
      body,
    ),
  addPayCycleHoliday: (body: { name: string; hoursCredited: number; observedOn: string }) =>
    api.post<ApiData<HrPayCycleHoliday>>(`/hr/pay-cycle/holidays`, body),
  addPayCycleNote: (text: string) =>
    api.post<ApiData<{ notes: string | null }>>(`/hr/pay-cycle/notes`, {
      text,
    }),

  payrollReviewKpi: (cycleId?: string) =>
    api.get<ApiData<HrPayrollKpi>>(
      `/hr/payroll-review/kpi${q({ cycleId })}`,
    ),
  payrollCycles: () =>
    api.get<ApiData<HrPayCycleOption[]>>(`/hr/payroll-review/cycles`),
  listPayrollReview: (params?: HrListParams) =>
    api.get<ApiList<HrPayrollRow>>(
      `/hr/payroll-review${q(params)}`,
    ),
  approvePayrollReview: (cycleId?: string) =>
    api.post<ApiData<{ id: string; payrollApprovedAt: string | null; message: string }>>(
      `/hr/payroll-review/approve${q(cycleId ? { cycleId } : undefined)}`,
      {},
    ),
  generatePayrollReport: (cycleId?: string) =>
    api.get<ApiData<{ csv: string; filename: string; cycleId: string; cycleCode: string }>>(
      `/hr/payroll-review/report${q(cycleId ? { cycleId } : undefined)}`,
    ),
  exportPayrollReview: (params?: HrListParams) =>
    api.get<ApiData<{ csv: string; filename: string }>>(
      `/hr/payroll-review/export${q(params)}`,
    ),

  payrollResolveContext: (kind: string, targetId: string) =>
    api.get<ApiData<Record<string, unknown>>>(
      `/hr/payroll-review/resolve/${encodeURIComponent(kind)}/${encodeURIComponent(targetId)}`,
    ),
  payrollResolveClockOut: (id: string, clockOut: string) =>
    api.post<ApiData<{ id: string; clockOut: string | null; message: string }>>(
      `/hr/payroll-review/resolve/clock-out/${id}`,
      { clockOut },
    ),
  payrollAskEmployee: (id: string, message?: string) =>
    api.post<ApiData<{ message: string }>>(
      `/hr/payroll-review/resolve/ask/${id}`,
      { message },
    ),
  payrollLockPreview: (cycleId: string) =>
    api.get<
      ApiData<{
        cycleId: string;
        cycle: string;
        startDate: string;
        endDate: string;
        canLock: boolean;
        employees: string;
        totalHours: string;
        grossTotal: string;
        /** Each one stops the lock; `href` is where it is solved. */
        problems: Array<{ id: string; count: number; label: string; href: string }>;
        /** Approved entries made in the app that the lock closes. */
        toLock: number;
        timeOffWaiting: number;
      }>
    >(`/hr/payroll-review/lock-preview${q({ cycleId })}`),
  payrollLockCycle: (cycleId: string) =>
    api.post<ApiData<{ id: string; status: string; message: string }>>(
      `/hr/payroll-review/lock${q({ cycleId })}`,
      {},
    ),
  payrollUnlockPreview: (cycleId: string) =>
    api.get<
      ApiData<{
        cycleId: string;
        cycle: string;
        startDate: string;
        endDate: string;
        /** Null for a cycle that arrived closed in the client's files. */
        lockedAt: string | null;
        lockedBy: string | null;
        exportedAt: string | null;
      }>
    >(`/hr/payroll-review/unlock-preview${q({ cycleId })}`),
  payrollUnlockCycle: (cycleId: string, reason: string) =>
    api.post<ApiData<{ id: string; message: string }>>(
      `/hr/payroll-review/unlock${q({ cycleId })}`,
      { reason },
    ),
  offCycleKpi: () =>
    api.get<
      ApiData<{
        entriesReopened: number;
        totalDeltaHours: string;
        totalDeltaDollars: string;
        approvedBy: string;
        runStatus: string;
        pendingCount: number;
        processedCount: number;
        /** Off-cycle check runs already paid in ADP (from the import) */
        pastRuns: Array<{ code: string; checkDate: string; periodStart: string; periodEnd: string; checks: number; hours: number; status: string }>;
      }>
    >(`/hr/payroll-review/off-cycle/kpi`),
  listOffCycle: (params?: HrListParams) =>
    api.get<
      ApiList<{
        id: string;
        employeeId: string;
        name: string;
        code: string;
        originalCycle: string;
        reason: string;
        original: string;
        updated: string;
        delta: string;
        dollarImpact: string;
        status: string;
      }>
    >(`/hr/payroll-review/off-cycle${q(params)}`),
  /** Every entry matching the search, as CSV. Logged: it holds pay. */
  offCycleCsv: (params?: HrListParams) =>
    api.get<ApiData<{ csv: string; filename: string }>>(`/hr/payroll-review/off-cycle/export${q(params)}`),
  /** What a run would do; changes nothing. */
  offCyclePreview: () =>
    api.get<
      ApiData<{
        ready: HrOffCycleRequest[];
        notReady: HrOffCycleRequest[];
        people: number;
        hours: number;
        pay: number | null;
        withoutPay: number;
      }>
    >(`/hr/payroll-review/off-cycle/preview`),
  /** Approves the requests that were shown, after the confirmation. */
  processOffCycleRun: (ids: string[]) =>
    api.post<
      ApiData<{ processed: number; runLabel: string; message: string }>
    >(`/hr/payroll-review/off-cycle/process`, { ids, confirm: true }),

  /** Every row matching the search and filter, as CSV. Logged: it holds pay. */
  adpExportTable: (params?: HrListParams) =>
    api.get<ApiData<{ csv: string; filename: string; rows: number }>>(`/hr/payroll-export/table${q(params)}`),
  adpExportConfirm: (cycleId?: string) =>
    api.get<
      ApiData<{
        cycleId: string;
        payCycle: string;
        cyclePeople: number;
        employeeCount: string;
        exportableCount: number;
        /** In an earlier file of this cycle. */
        already: Array<HrExportPerson & { number: number }>;
        leftOut: HrExportPerson[];
        totalHours: string;
        grossTotal: string;
        fileFormat: string;
        destination: string;
        cycleLocked: boolean;
        warning: string | null;
      }>
    >(`/hr/payroll-export/confirm${q({ cycleId })}`),
  adpExportNow: (cycleId?: string) =>
    api.post<
      ApiData<{
        id: string;
        number: number;
        csv: string;
        filename: string;
        file: string;
        payCycle: string;
        employees: number;
        /** Everybody else in the cycle. */
        others: number;
        grossTotal: string;
        timestamp: string;
        cycleLocked: boolean;
        cycleId: string;
        warning: string | null;
      }>
    >(`/hr/payroll-export/export${q(cycleId ? { cycleId } : undefined)}`, {}),
  adpExports: (cycleId?: string) =>
    api.get<ApiData<HrPayrollExport[]>>(`/hr/payroll-export/exports${q({ cycleId })}`),
  /** An earlier file as it was made. Logged: it holds pay. */
  adpExportFile: (id: string) =>
    api.get<ApiData<{ csv: string; filename: string }>>(`/hr/payroll-export/exports/${id}/file`),

  supervisorRoutingKpi: () =>
    api.get<
      ApiData<{
        supervisors: number;
        supervisorsMeta: string;
        crews: number;
        crewsMeta: string;
        members: number;
        membersMeta: string;
        regions: number;
        regionsMeta: string;
        unrouted: number;
        unroutedMeta: string;
      }>
    >(`/hr/supervisor-routing/kpi`),
  supervisorRoutingOverview: (params?: HrListParams) =>
    api.get<
      ApiData<{
        managerTier: string;
        routes: {
          items: HrSupervisorRoute[];
          page: number;
          pageSize: number;
          total: number;
        };
        /** Supervisors set on employee records; filled only while no routes exist. */
        fromRecords: HrSupervisorRecordGroup[];
        structureDrives: Array<{
          id: string;
          label: string;
          href: string;
          description: string;
        }>;
      }>
    >(`/hr/supervisor-routing${q(params)}`),
  /** Current staff who can lead a route (as on the Employees page). */
  supervisorRouteOptions: () =>
    api.get<ApiData<Array<{ id: string; code: string; name: string; roleTitle: string | null }>>>(
      "/hr/supervisor-routing/supervisor-options",
    ),
  createSupervisorRoute: (body: {
    name: string;
    code?: string;
    status?: string;
    managerTier?: string;
    region?: string;
    crew?: string;
    escalatesTo?: string;
    escalateDelay?: string;
    backupName?: string;
    coverageWindow?: string;
    onCall?: boolean;
    approvesTimeEdit?: boolean;
    approvesTimeOff?: boolean;
    memberCount?: number;
    supervisorEmployeeId?: string;
  }) =>
    api.post<ApiData<HrSupervisorRoute>>(`/hr/supervisor-routing`, body),

  trainingDashboard: () =>
    api.get<ApiData<HrTrainingDashboard>>(`/hr/training/dashboard`),
  listTrainingRecords: (params?: HrListParams) =>
    api.get<ApiList<HrTrainingRecord>>(`/hr/training/records${q(params)}`),
  trainingRecordFilters: (params?: HrListParams) =>
    api.get<ApiData<HrTrainingFilters>>(`/hr/training/records/filters${q(params)}`),
  /** Every record matching the list filters (kind, q, sort) as CSV. */
  exportTrainingRecords: (params?: HrListParams) =>
    api.get<ApiData<{ csv: string; filename: string }>>(`/hr/training/records/export${q(params)}`),
  listTrainingCourses: () =>
    api.get<ApiData<Array<{ id: string; name: string; kind: string }>>>(`/hr/training/courses`),
  createTrainingRecord: (body: {
    employeeId: string;
    courseId?: string;
    topic?: string;
    issuingBody?: string;
    instructor?: string;
    completedAt?: string;
    expiryAt?: string;
    score?: string;
    cost?: string;
    certificateName?: string;
    certificateSize?: string;
    certificateUrl?: string;
    reminderLead?: string;
    notes?: string;
    kind?: string;
  }) =>
    api.post<ApiData<HrTrainingRecord>>(`/hr/training/records`, body),
  assignTraining: (body: {
    courseId?: string;
    courseName?: string;
    employeeIds: string[];
    dueDate?: string;
    reason?: string;
    notify?: boolean;
    linkedSource?: string;
  }) =>
    api.post<ApiData<{ count: number }>>(`/hr/training/assign`, body),
  createTrainingCertificate: (body: {
    employeeId: string;
    label: string;
    expiryAt?: string;
    verification?: string;
    issuingBody?: string;
    fileName?: string;
    fileSize?: string;
    fileUrl?: string;
    renewalReminder?: boolean;
  }) => api.post<ApiData<{ id: string }>>(`/hr/training/certificates`, body),
  sseDashboard: () => api.get<ApiData<HrSseDashboard>>(`/hr/training/sse`),
  createSsePairing: (body: { mentorId: string; menteeId: string }) =>
    api.post<ApiData<{ id: string }>>(`/hr/training/sse`, body),

  onCallMonth: (params?: { year?: number; month?: number }) =>
    api.get<ApiData<HrOnCallMonth>>(`/hr/on-call${q(params)}`),
  onCallPool: () =>
    api.get<
      ApiData<{
        technicians: Array<{ id: string; name: string }>;
      }>
    >(`/hr/on-call/pool`),
  getOnCallAssignment: (id: string) =>
    api.get<ApiData<HrOnCallAssignment>>(`/hr/on-call/${id}`),
  /** Jobs dispatched that day: a shift can be linked to one of its own people's jobs. */
  onCallJobs: (id: string) => api.get<ApiData<{ jobs: HrOnCallJob[] }>>(`/hr/on-call/${id}/jobs`),
  updateOnCallAssignment: (
    id: string,
    body: {
      employeeId?: string | null;
      backupId?: string | null;
      zone?: string | null;
      status?: string;
      notes?: string | null;
      startTime?: string | null;
      endTime?: string | null;
      responseMinutes?: number | null;
      dispatchAssignmentId?: string | null;
    },
  ) => api.patch<ApiData<HrOnCallAssignment>>(`/hr/on-call/${id}`, body),
  /** Every swap request that waits, and the ten decided last. */
  onCallSwaps: () => api.get<ApiData<{ pending: HrOnCallSwap[]; decided: HrOnCallSwap[] }>>(`/hr/on-call/swaps`),
  decideOnCallSwap: (id: string, decision: "approve" | "decline", note?: string) =>
    api.post<ApiData<HrOnCallSwap>>(`/hr/on-call/swaps/${id}/${decision}`, { note }),
  createOnCallSwap: (body: {
    assignmentId: string;
    toEmployeeId: string;
    swapType?: string;
    reason?: string;
  }) => api.post<ApiData<{ id: string }>>(`/hr/on-call/swaps`, body),
  previewOnCallGenerate: (body: HrOnCallGenerateBody) =>
    api.post<
      ApiData<{
        assignments: Array<{
          date: string;
          dateLabel: string;
          name: string | null;
          backupName: string | null;
          status: "OK" | "CONFLICT";
        }>;
        summary: { generated: number; conflicts: number; existing: number; label: string };
        rules: { maxConsecutive: number | null; minGap: number; requireBackup: boolean };
      }>
    >(`/hr/on-call/generate/preview`, body),
  generateOnCall: (body: HrOnCallGenerateBody) =>
    api.post<
      ApiData<{
        created: number;
        conflicts: number;
        replaced: number;
        pattern: string;
      }>
    >(`/hr/on-call/generate`, body),
  publishOnCall: (params?: { year?: number; month?: number }) =>
    api.post<ApiData<{ published: number }>>(
      `/hr/on-call/publish${q(params)}`,
      {},
    ),

  gpsFlagsOverview: () =>
    api.get<ApiData<HrGpsFlagsOverview>>(`/hr/gps-flags`),
  getGpsFlag: (id: string) =>
    api.get<ApiData<HrGpsFlagDetail>>(`/hr/gps-flags/${id}`),
  decideGpsFlag: (
    id: string,
    body: {
      decision: string;
      rejectReason?: string;
      notifyVia?: string;
      notes?: string;
    },
  ) => api.post<ApiData<HrGpsFlagDetail>>(`/hr/gps-flags/${id}/decision`, body),

  getCloseout: (id: string) =>
    api.get<ApiData<HrCloseoutDetail>>(`/hr/closeouts/${id}`),
  decideCloseout: (
    id: string,
    body: { decision: "ACCEPT" | "RETURN" | "HOLD"; note?: string },
  ) =>
    api.post<ApiData<HrCloseoutDetail>>(`/hr/closeouts/${id}/decision`, body),
};

export type HrGpsFlagListItem = {
  id: string;
  employeeId: string;
  employee: string;
  at: "CLOCK_IN" | "CLOCK_OUT";
  eventAt: string;
  eventAtLabel: string;
  ageLabel: string;
  distanceLabel: string;
  distanceMi: number;
  type: string;
  typeLabel: string;
  decision: string;
  /** The technician has sent an explanation. */
  explained?: boolean;
  /** Who accepted or rejected it, and when. */
  decidedBy: string | null;
  decidedAt: string | null;
};

export type HrGpsFlagDetail = HrGpsFlagListItem & {
  /** The time entry it was raised on, while that still exists. */
  timeEntryId: string | null;
  title: string;
  alertBanner: string;
  timeOfEvent: string;
  workOrder?: string | null;
  customer?: string | null;
  flagAge: string;
  explanation?: string | null;
  explainedAt?: string | null;
  explainedAtLabel?: string | null;
  photoLabel?: string | null;
  photoMeta?: string | null;
  map: {
    jobLat?: number | null;
    jobLng?: number | null;
    clockLat?: number | null;
    clockLng?: number | null;
  };
  decisionNotes?: string | null;
  rejectReason?: string | null;
};

export type HrGpsFlagsOverview = {
  kpis: {
    openFlags: number;
    openMeta: string;
    avgDistance: string;
    avgMeta: string;
    oldestFlag: string;
    oldestMeta: string;
  };
  flags: HrGpsFlagListItem[];
  /** Accepted and rejected, the last decided first; the newest only. */
  decided: HrGpsFlagListItem[];
  decidedCount: number;
};

export type HrCloseoutDetail = {
  id: string;
  workOrderId: string;
  workOrderCode: string;
  customerId: string;
  customerName: string;
  location: string | null;
  serviceDate: string | null;
  submittedBy: string | null;
  submittedById: string | null;
  submittedAt: string;
  status: "PENDING" | "HELD" | "RETURNED" | "ACCEPTED";
  flagCount: number;
  flags: Array<{ code: string; message: string }>;
  /** False on one accepted before closeouts kept what the office saw: its sections are not known. */
  recordsKept: boolean;
  /** How far from the job people clocked in. */
  avgDistanceMi: number | null;
  timeRows: Array<{
    technician: string;
    clocked: number;
    billable: number | null;
    nonBillable: number | null;
  }>;
  forms: Array<{ name: string; status: "SUBMITTED" | "MISSING" | string }>;
  /** `locked`: a signature; the others are pictures of the job. */
  photos: Array<{ label: string; locked?: boolean; url?: string }>;
  salesLines: Array<{
    item: string;
    hours: number | null;
    total: number;
  }>;
  salesTotal: number;
  purchaseOrders: Array<{
    code: string;
    label: string;
    amount: number;
    overThreshold: boolean;
  }>;
  salesTicketId: string | null;
  /** The miles and extra costs each technician entered on the phone; only on the detail. Null: not entered. */
  travel?: Array<{ id: string; technician: string; mileage: number | null; extraCosts: Array<{ item: string; amount: number }> | null; extraCostsTotal: number | null }>;
  /** The technician's notes from the mobile app. */
  submissionNote?: string | null;
  decisionNote?: string | null;
  decidedAt?: string | null;
  decidedByName?: string | null;
  /** Every time it was sent and every answer of the office, oldest first; only on the detail. */
  rounds?: Array<{ id: string; action: string; round: number | null; note: string | null; by: string; at: string }>;
};

export type HrOnCallAssignment = {
  id: string;
  date: string;
  dateLabel: string;
  employeeId?: string | null;
  employeeName?: string | null;
  backupId?: string | null;
  backupName?: string | null;
  zone?: string | null;
  status: string;
  notes?: string | null;
  /** This shift's own values, "HH:mm" Texas time; null uses Settings → On-Call Rules. */
  startTime: string | null;
  endTime: string | null;
  responseMinutes: number | null;
  /** The job this shift covers. */
  dispatchAssignmentId: string | null;
  published: boolean;
  unassigned: boolean;
};

export type HrOnCallSwap = {
  id: string;
  assignmentId: string;
  /** The shift's day, YYYY-MM-DD. */
  date: string;
  from: { id: string; name: string } | null;
  to: { id: string; name: string } | null;
  swapType: "FULL_SHIFT" | "PARTIAL_SHIFT";
  reason: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
};

export type HrOnCallJob = {
  id: string;
  employeeId: string | null;
  startTime: string | null;
  code: string;
  customer: string;
};

export type HrOnCallMonth = {
  year: number;
  month: number;
  monthLabel: string;
  kpis: {
    onCallToday: string;
    onCallTodayMeta: string;
    unassignedDays: number;
    unassignedMeta: string;
    swapRequests: number;
    swapMeta: string;
  };
  calendar: {
    weekdays: string[];
    cells: Array<{
      day: number;
      inMonth: boolean;
      iso: string | null;
      assignment: HrOnCallAssignment | null;
    }>;
  };
  techCounts: Array<{
    id: string;
    name: string;
    days: number;
    pct: number;
    barTone: "orange" | "blue" | "gray";
  }>;
};

export type HrOnCallGenerateBody = {
  fromDate: string;
  toDate: string;
  coverage?: string;
  technicianIds: string[];
  pattern?: string;
  maxConsecutive?: number;
  minGap?: number;
  respectTimeOff?: boolean;
  /** Required when the period already has assignments: they are replaced. */
  replaceExisting?: boolean;
};

export type HrTrainingRecord = {
  id: string;
  employee: string;
  employeeId: string;
  employeeCode: string;
  /** A customer's worker, or somebody on the training file who is not on payroll: no employee page. */
  outside: boolean;
  /** H₂S / First Aid / Fit Test / BBS / SSE / General. */
  type: string;
  topic: string;
  /** The client's submission number (or an app record's course code). */
  reference?: string | null;
  /** The form the record came from (e.g. "SSE FORM"). */
  source?: string | null;
  certificateName?: string | null;
  certificateUrl?: string | null;
  date?: string | null;
  dateRaw?: string | null;
  /** YYYY-MM-DD; blank on every imported record. */
  expiry?: string | null;
  mentor?: string | null;
  score?: string | null;
  verification: string;
  status: string;
  kind: string;
  /** The client's cert_type (training, safety_meeting, equipment_check, ...); null on app records. */
  certType?: string | null;
  /** An imported trainee's companies, from the training file. */
  company?: string | null;
  /** Written on a record made in the app; admins and supervisors only. */
  notes?: string | null;
};

export type HrTrainingFilters = {
  /** Records of each group, and how many people they are of. */
  people: { everyone: number; employees: number; outside: number; employeePeople: number; outsidePeople: number };
  results: CrmChoice[];
  kinds: CrmChoice[];
};

export type HrTrainingDashboard = {
  kpis: {
    activeEmployees: number;
    enrolledLabel: string;
    recordsOnFile: number;
    topicsLabel: string;
    expiringSoon: number;
    /** How many records have an expiry date at all. */
    withExpiry?: number;
    dueLabel: string;
  };
  widgets: {
    completion: Array<{
      id: string;
      title: string;
      subtitle?: string | null;
      action: string;
    }>;
    assignments: {
      completed: number;
      total: number;
      overdueLabel: string;
      /** Not completed yet, the ones due first on top. */
      rows: Array<{
        id: string;
        employeeId: string;
        employee: string;
        course: string;
        dueDate: string | null;
        overdue: boolean;
        reason: string;
        linkedSource: string | null;
        status: string;
      }>;
    };
    certificates: {
      /** All of them; the client's ones repeat a training record. */
      total: number;
      /** The ones that no training record shows: added in the app. */
      added: Array<{
        id: string;
        employeeId: string;
        employee: string;
        label: string;
        issuer: string | null;
        expiry: string | null;
        verification: string;
        fileName: string | null;
        fileUrl: string | null;
        addedOn: string;
      }>;
    };
    quizzes: Array<{
      id: string;
      title: string;
      subtitle?: string | null;
      action: string;
    }>;
  };
};

export type HrSseForm = {
  id: string;
  /** The client's submission number. */
  number: string;
  date: string;
  /** The mentor rates the SSE, the SSE rates the mentor; the older onboarding forms rate nobody. */
  by: "MENTOR" | "SSE" | "ONBOARDING";
  sse: string;
  sseId: string | null;
  mentor: string;
  mentorId: string | null;
  /** Rating and comments: admins and supervisors only. */
  rating: number | null;
  ratingMax: number;
  comments: string;
  /** Onboarding forms only. */
  hireDate: string;
  years: string;
};

export type HrSsePair = {
  id: string;
  mentor: string;
  mentorId: string | null;
  sse: string;
  sseId: string | null;
  forms: number;
  latest: string | null;
  /** Only for a pairing set up in the app. */
  app?: { since: string; status: string; evaluation: string | null; graduation: string; decision: string | null; updated: string };
};

export type HrSseMentor = {
  id: string;
  name: string;
  employeeId: string | null;
  forms: number;
  /** Average rating by SSEs (of 140), and of SSEs by this mentor (of 130). */
  rated: number | null;
  rates: number | null;
};

export type HrSseDashboard = {
  /** Forms dated this week. */
  thisWeek: number;
  forms: HrSseForm[];
  pairs: HrSsePair[];
  mentors: HrSseMentor[];
};

export type HrSupervisorRoute = {
  id: string;
  code: string;
  name: string;
  status: string;
  managerTier: string;
  region?: string | null;
  crew?: string | null;
  locationLabel: string;
  escalatesTo: string;
  escalateDelay: string;
  escalateLabel: string;
  backupName?: string | null;
  coverageWindow: string | null;
  onCall: boolean;
  approvesTimeEdit: boolean;
  approvesTimeOff: boolean;
  memberCount: number;
  crewSummary: string;
  supervisorEmployeeId?: string | null;
  supervisorName?: string | null;
};

export type HrSupervisorRecordGroup = {
  supervisorId: string;
  code: string;
  name: string;
  roleTitle: string | null;
  status: string | null;
  memberCount: number;
};

export function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
