import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import { whole } from "@/lib/whole-answer";
import type { BillDocument } from "@/lib/crm-api";
import type { DispatchJobDates } from "@/lib/dispatch-calendar";
import type { DispatchCheck } from "@/lib/dispatch-checks";
import type { LastPositions } from "@/lib/last-positions";
import type { JobTruck } from "@/lib/job-trucks";
import type { RecordPages } from "@/lib/record-pages";

type ApiData<T> = { data: T };
type ApiList<T> = {
  data: {
    items: T[];
    total: number;
    page: number;
    pageSize: number;
  };
};

function q(params?: Record<string, string | number | undefined | null>) {
  return ApiClient.query(params as Record<string, string | number | boolean | undefined>);
}

export type DispatchStatus =
  | "TO_DISPATCH"
  | "POSTED"
  | "ACCEPTED"
  | "DECLINED"
  | "NO_RESPONSE"
  | "CONFLICT"
  | "PTO"
  | "CANCELLED"
  | "REASSIGNED"
  | string;

export type DispatchCard = {
  id: string;
  /** Null on a job of the board that nobody was ever put on: it can only be assigned. */
  assignmentId: string | null;
  /** From the client's records: read-only. */
  clientRecord?: boolean;
  workOrderId: string;
  workOrderCode: string;
  workOrderStatus: string;
  /** The step the job is at, as on its own page (lib/job-label). */
  jobStep?: string;
  /** Why nobody can be assigned, moved or posted on this job (on hold, cancelled, finished, a client record); null when they can. */
  dispatchBlocked?: string | null;
  /** The client's job type (job_type), else wo_type. */
  workOrderType?: string | null;
  /** The same, one by one. */
  jobTypes: string[];
  customerId: string;
  customerName: string;
  /** Null when the site is only a typed name. */
  locationId: string | null;
  locationName: string;
  locationMeta?: string | null;
  scheduledDate: string;
  startTime?: string | null;
  endTime?: string | null;
  status: DispatchStatus;
  /** What to show: COMPLETED or CANCELLED once the job itself is, else the status. */
  shownStatus: DispatchStatus;
  /** shownStatus, or NO_TECHNICIAN while the job waits for somebody: what the page counts and filters by. */
  state: string;
  /** What would stop it today, on a job still to be worked. Only on the board. */
  problems?: Array<{ text: string; href: string | null }>;
  conflictKind?: string | null;
  conflictLabel?: string | null;
  declineReason?: string | null;
  notes?: string | null;
  postedAt?: string | null;
  /** Until when the technician has to answer; null when answered, or without a limit. */
  respondBy?: string | null;
  highPriority?: boolean;
  acceptedAt?: string | null;
  responseMinutes?: number | null;
  employeeId?: string | null;
  employeeName: string;
  crew?: string | null;
  /** The truck given to this technician for this job. */
  truck?: string | null;
  /** What to show: that truck, or the ones a client or older job names. */
  trucks?: JobTruck[];
  overrideReason?: string | null;
  overrideByName?: string | null;
  overriddenAt?: string | null;
};

/** What the Dispatch page is filtered by. `tech`: an employee, or NONE. */
export type DispatchFilters = { q?: string; crew?: string; customerId?: string; jobType?: string; tech?: string; state?: string; only?: string };

/** One week. The cards are the rows' and `unassigned` together; `all` and `choices` count them, each with the other filters on. */
export type DispatchBoard = {
  from: string;
  to: string;
  /** Why this week, when none was asked for. */
  opened: "THIS" | "NEXT" | "LAST" | "NONE" | null;
  rows: Array<{
    employeeId: string;
    employeeName: string;
    crew?: string | null;
    /** `off`: approved time off that day. */
    cells: Array<{ date: string; off: boolean; cards: DispatchCard[] }>;
  }>;
  unassigned: DispatchCard[];
  all: number;
  choices: Record<"state" | "tech" | "customerId" | "jobType" | "only", Array<{ value: string; label: string; n: number }>>;
};

/** A choice to check before it is saved: a saved job, or the customer and the PO answers of one still being written. */
export type DispatchChecksAsked = {
  workOrderId?: string;
  customerId?: string;
  poRequired?: "true" | "false";
  poNumber?: string;
  employeeId?: string;
  date?: string;
  /** The last day, for a job still being written that runs over several. */
  endDate?: string;
  startTime?: string;
  endTime?: string;
  truck?: string;
  /** The assignment that is moved: it is not another job of its own. */
  assignmentId?: string;
};

export type DispatchEligibility = {
  workOrderId: string;
  workOrderCode: string;
  workOrderStatus?: string;
  /** Why this job can't be dispatched at all; then nothing is checked. */
  dispatchBlocked?: string | null;
  customerName: string;
  locationName: string;
  blocked: boolean;
  issueCount: number;
  /** About the job itself. */
  checks: DispatchCheck[];
  technicians: Array<{
    employeeId: string;
    name: string;
    assignmentId: string;
    assignmentStatus: DispatchStatus;
    scheduledDate: string;
    truck: string | null;
    blocked: boolean;
    checks: DispatchCheck[];
  }>;
};

export type DispatchReassignData = {
  assignmentId: string;
  workOrderId: string;
  workOrderCode: string;
  customerName: string;
  locationName: string;
  scheduledDate: string;
  dateLabel?: string;
  jobTypeLabel?: string;
  summaryLine?: string;
  scheduleLine?: string;
  /** The truck the assignment has now. */
  truck?: string | null;
  originally: string;
  currentBanner?: string;
  /** Null when the technician did not decline it. */
  declineReason: string | null;
  eligibleCount?: number;
  blockedCount?: number;
  /** More than there are candidates: the list is cut, and a search finds the others. */
  total: number;
  /** Checked for that day. The truck is picked in the dialog, so nothing here is about a truck. */
  candidates: Array<{
    employeeId: string;
    name: string;
    truck: string | null;
    eligible: boolean;
    detail: string;
    checks: DispatchCheck[];
  }>;
};

export type DispatchReassignResult = {
  workOrderId: string;
  workOrderCode: string;
  message: string;
  banner: string;
  newTechnicianName?: string;
  oldTechnicianName?: string;
  notifiedNew?: boolean;
};

/** People for a technician field; `total` is more when the list is cut. */
export type DispatchTechnicians = { total: number; items: Array<{ value: string; label: string; crew?: string | null }> };

export type DispatchOptions = {
  technicians: Array<{ value: string; label: string; crew?: string | null }>;
  workOrders: Array<{
    value: string;
    label: string;
    serviceDate?: string | null;
    /** The last day of a job that runs over several. */
    serviceEndDate?: string | null;
  }>;
  crews: Array<{ value: string; label: string }>;
};

/** A job of the day that is not posted, and why. */
export type DispatchLeftOut = {
  assignmentId: string;
  workOrderId: string;
  workOrderCode: string;
  technician: string;
  reasons: Array<{ text: string; href: string | null }>;
};

export type DispatchDeliveryPreview = {
  kind: "post";
  jobs: number;
  technicianCount: number;
  dateLabel: string;
  scheduleDate: string;
  summaryLine: string;
  technicians: Array<{
    employeeId: string;
    name: string;
    assignmentIds: string[];
  }>;
  assignmentIds: string[];
  leftOut: DispatchLeftOut[];
};

/** Posting writes POSTED (the mobile app lists those jobs); no push or text is sent. */
export type DispatchDeliveryResult = {
  ok: boolean;
  outcome: "success";
  jobs: number;
  technicianCount: number;
  deliveredCount: number;
  dateLabel: string;
  message: string;
  banner: string;
  title?: string;
  summaryLine?: string;
  leftOut: DispatchLeftOut[];
  technicians: Array<{
    employeeId: string;
    name: string;
    status: "POSTED";
    assignmentIds?: string[];
  }>;
  updated?: number;
};

/** The pay cycle a dashboard shows. latestId: the one it picks by itself (the current one, or the latest with data while that is empty). */
export type DashboardPeriod = {
  id: string; startDate: string; endDate: string; state: string; isCurrent: boolean; latestId: string;
  current: { id: string; startDate: string; endDate: string };
};

export type OpsCycleOption = { id: string; code: string; startDate: string; endDate: string; status: string };

type DashboardDays = { from: string; to: string };
/** Jobs that miss something: how many, and the first 5, newest first. */
export type DashboardJobs = { total: number; rows: Array<{ id: string; code: string; day: string; customer: string }> };

/** GET /operations/dashboard: what waits for the office, and the work of a pay cycle. Empty queues are left out. */
export type OperationsDashboard = {
  period: DashboardPeriod;
  days: DashboardDays;
  waiting: Array<{ id: "FORMS" | "FORM_CORRECTIONS" | "CLOSEOUTS" | "CLOSEOUTS_HELD" | "TICKETS" | "EXTRA_FORMS" | "TIME_EDITS" | "GPS_FLAGS"; count: number }>;
  dispatch: Array<{ id: "NEEDS_TECHNICIAN" | "DECLINED" | "NO_ANSWER" | "IN_PROGRESS" | "ON_HOLD"; count: number }>;
  jobs: { total: number; byStatus: Array<{ id: string; n: number }> };
  billed: Record<"ticket" | "other", { amount: number; rows: number }>;
  hours: { total: number; people: number };
  attention: { notBilled: DashboardJobs; noForms: DashboardJobs; noPo: DashboardJobs };
  perDay: Array<{ id: string; n: number }>;
  people: Array<{ id: string; name: string; hours: number; jobs: number }>;
  types: Array<{ id: string; n: number }>;
};

/** GET /operations/dashboard/main: the business in a pay cycle. Null money is "not known", never $0. */
export type MainDashboard = {
  period: DashboardPeriod;
  days: DashboardDays;
  previous: DashboardDays | null;
  tiles: {
    billed: { value: number | null; before: number | null };
    jobs: { value: number; before: number | null };
    hours: { value: number; people: number; before: number | null };
    owed: { amount: number; customers: number };
    overdue: { amount: number; customers: number; oldestDays: number | null };
  };
  /** Only in the answer for admins. */
  gross?: { value: number | null; before: number | null; source: "PAY_CHECKS" | "TIME_ENTRIES"; people: number };
  /** Pay cycles up to the one shown, oldest first. */
  chart: Array<{ id: string; from: string; to: string; jobs: number; billed: number | null }>;
  attention: {
    notBilled: DashboardJobs;
    noForms: DashboardJobs;
    overdue: { total: number; amount: number; rows: Array<{ id: string; name: string; overdue: number; days: number | null }> };
    quotes: { total: number; amount: number; rows: Array<{ id: string; number: string; amount: number; day: string; customer: string }> };
  };
  customers: { total: number; rows: Array<{ id: string; name: string; jobs: number; billed: number | null; hours: number | null }> };
};

/** GET /operations/dashboard/now: equipment that cannot go out, and safety, whatever the cycle. */
export type DashboardNow = {
  fleet: { assets: number; issues: Array<{ id: string; words: string; assets: number; names: Array<{ code: string; name: string }> }> };
  safety: {
    recordable: { id: string; day: string; days: number } | null;
    /** `text` is null when it is for admins only. */
    actions: { total: number; overdue: number; rows: Array<{ id: string; text: string | null; from: string; day: string | null; overdueDays: number }> };
  };
};

export const operationsApi = {
  dashboardOperations: (cycleId?: string) => api.get<ApiData<OperationsDashboard>>(`/operations/dashboard${q({ cycleId })}`),
  dashboardMain: (cycleId?: string) => api.get<ApiData<MainDashboard>>(`/operations/dashboard/main${q({ cycleId })}`),
  dashboardNow: () => api.get<ApiData<DashboardNow>>(`/operations/dashboard/now`),
  dashboardCycles: () => api.get<ApiData<OpsCycleOption[]>>(`/operations/dashboard/cycles`),

  /** Without `from`: the week the page opens on. */
  dispatchSchedule: (params?: DispatchFilters & { from?: string }) => api.get<ApiData<DispatchBoard>>(`/operations/dispatch/schedule${q(params)}`),

  /** Managers only. */
  dispatchPositions: (params: { day: string } & Omit<DispatchFilters, "state" | "only">) =>
    api.get<ApiData<LastPositions>>(`/operations/dispatch/positions${q(params)}`),

  /** `jobId`: a job that has to be in the list, whatever is searched. */
  dispatchOptions: (params?: { woQ?: string; jobId?: string }) =>
    api.get<ApiData<DispatchOptions>>(`/operations/dispatch/options${q(params)}`),

  /** The field staff; with `q`, everybody who works here with that name. */
  dispatchTechnicians: (search?: string) => api.get<ApiData<DispatchTechnicians>>(`/operations/dispatch/technicians${q({ q: search })}`),

  dispatchEligibility: (workOrderId: string) =>
    api.get<ApiData<DispatchEligibility>>(
      `/operations/dispatch/eligibility/${workOrderId}`,
    ),

  /** Every check of one choice, before it is saved. `refusal`: the job itself can't be dispatched. */
  dispatchChecks: (asked: DispatchChecksAsked) =>
    api.get<ApiData<{ refusal: string | null; checks: DispatchCheck[] }>>(`/operations/dispatch/checks${q(asked)}`),

  getDispatchAssignment: (id: string) =>
    api.get<ApiData<DispatchCard>>(`/operations/dispatch/${id}`),

  assignDispatchJob: (body: {
    workOrderId: string;
    employeeId: string;
    scheduledDate: string;
    jobType?: string;
    startTime?: string;
    endTime?: string;
    notes?: string;
    postToMobile?: boolean;
    truck?: string;
    overrideReason?: string;
  }) =>
    api.post<ApiData<DispatchCard>>(`/operations/dispatch/assign`, body),

  /** Null takes the truck off. */
  setDispatchTruck: (id: string, truck: string | null, overrideReason?: string) =>
    api.patch<ApiData<DispatchCard>>(`/operations/dispatch/${id}/truck`, { truck, overrideReason }),

  postDispatchPreview: (date?: string) =>
    api.get<ApiData<DispatchDeliveryPreview>>(
      `/operations/dispatch/post-to-mobile/preview${q({ date })}`,
    ),

  postDispatchToMobile: (body?: { ids?: string[]; date?: string }) =>
    api.post<ApiData<DispatchDeliveryResult>>(
      `/operations/dispatch/post-to-mobile`,
      body ?? {},
    ),

  /** Asks the same technician again after the time to answer has passed. */
  postDispatchAgain: (id: string) => api.post<ApiData<DispatchCard>>(`/operations/dispatch/${id}/post-again`, {}),

  rescheduleDispatch: (
    id: string,
    body: {
      employeeId?: string;
      scheduledDate?: string;
      force?: boolean;
      reason?: string;
      overrideReason?: string;
      /** true: the job's own date and everybody on it move too. Left out: only this technician. */
      moveJob?: boolean;
    },
  ) =>
    api.post<
      ApiData<{
        preview?: boolean;
        /** The job's own date; null when the card stays on its day or the job has no date. */
        job?: DispatchJobDates | null;
        /** After a confirmed move of the whole job. */
        movedJob?: { start: string; end: string; cards: number } | null;
        jobLabel?: string;
        fromLabel?: string;
        toLabel?: string;
        checks?: DispatchCheck[];
        assignment?: DispatchCard;
      }>
    >(`/operations/dispatch/${id}/reschedule`, body),

  reassignCandidates: (id: string, search?: string) =>
    api.get<ApiData<DispatchReassignData>>(
      `/operations/dispatch/${id}/reassign-candidates${q({ q: search })}`,
    ),

  reassignDispatch: (
    id: string,
    body: {
      employeeId: string;
      notifyTechnician?: boolean;
      note?: string;
      /** Left out: the truck the assignment has. Null: no truck. */
      truck?: string | null;
      overrideReason?: string;
    },
  ) =>
    api.post<ApiData<DispatchReassignResult>>(
      `/operations/dispatch/${id}/reassign`,
      body,
    ),

  leaveDispatchUnassigned: (id: string) =>
    api.post<ApiData<DispatchCard>>(
      `/operations/dispatch/${id}/leave-unassigned`,
      {},
    ),

  overrideDispatch: (
    id: string,
    body: { reason: string },
  ) =>
    api.post<
      ApiData<{ assignment: DispatchCard; posted: boolean; message: string }>
    >(`/operations/dispatch/${id}/override`, body),

  cancelDispatch: (id: string, body: { reason: string }) =>
    api.patch<ApiData<DispatchCard>>(`/operations/dispatch/${id}/cancel`, body),

  /** cycleId: a pay cycle, "all" for every ticket, empty for the current cycle; status: one reconciliation status, "ALL", or empty for every exception. */
  billingOverview: (params?: Record<string, string | number | undefined>) =>
    api.get<
      ApiData<{
        kpis: BillingKpi;
        items: BillingVarianceItem[];
        total: number;
        page: number;
        pageSize: number;
        statusCounts: Record<string, number>;
        cycle: { id: string | null; code: string | null; from: string; to: string } | null;
      }>
    >(`/operations/billing${q(params)}`),

  /** list: the filters of the list the ticket was opened from, so Previous / Next stay inside it. */
  getBillingDetail: (id: string, list?: Record<string, string | undefined>) =>
    api.get<ApiData<BillingDetail>>(`/operations/billing/${id}${q(list)}`),

  markBillingReviewed: (
    id: string,
    body: {
      note?: string;
      netsuiteRef?: string;
      markNetsuiteUpdated?: boolean;
    },
  ) =>
    api.patch<ApiData<BillingDetail>>(`/operations/billing/${id}`, body),

  purchaseOrdersOverview: (params?: {
    q?: string;
    status?: string;
    workOrderId?: string;
    sort?: string;
    direction?: "asc" | "desc";
    page?: number;
    pageSize?: number;
  }) =>
    api.get<
      ApiData<{
        kpis: PurchaseOrderKpi;
        statuses: Array<{ id: string; label: string; count: number }>;
        items: OpsPurchaseOrderItem[];
        total: number;
        page: number;
        pageSize: number;
      }>
    >(`/operations/purchase-orders${q(params)}`),

  purchaseOrderDetail: (key: string) =>
    api.get<ApiData<PurchaseOrderDetail>>(`/operations/purchase-orders/${encodeURIComponent(key)}`),

  purchaseOrderOptions: () =>
    api.get<
      ApiData<{
        vendors: string[];
        categories: string[];
        deliveryLocations: string[];
        receivers: string[];
        approvalThreshold: number;
        nextPoCode: string;
      }>
    >(`/operations/purchase-orders/options`),

  purchaseOrderWorkOrders: (search?: string) =>
    api.get<
      ApiData<Array<{ id: string; code: string; customerName: string; ticketId: string | null; ticketCode: string | null }>>
    >(`/operations/purchase-orders/work-orders${q({ q: search || undefined })}`),

  createPurchaseOrder: (body: {
    vendor: string;
    vendorContact?: string;
    orderDate?: string;
    expectedDelivery?: string;
    workOrderId?: string;
    ticketId?: string;
    category?: string;
    description: string;
    lineItems?: Array<{ item: string; qty: number; unitPrice: number }>;
    deliveryLocation?: string;
    received?: boolean;
    receivedBy?: string;
    receivedDate?: string;
    notes?: string;
    billBack?: boolean;
    markupPct?: number;
    blocksPayroll?: boolean;
  }) =>
    api.post<
      ApiData<{
        id: string;
        code: string;
        status: string;
        statusLabel: string;
        amount: number;
        amountLabel: string;
        billableAmount: number;
        billableAmountLabel: string;
        overThreshold: boolean;
        ticketId: string;
        workOrderId?: string | null;
        customerName: string;
      }>
    >(`/operations/purchase-orders`, body),

  netsuiteOverview: (params?: Record<string, string | number | undefined>) =>
    api.get<
      ApiData<{
        kpis: NetsuiteKpi;
        items: NetsuiteHandoffItem[];
        total: number;
        page: number;
        pageSize: number;
        statusCounts: Record<string, number>;
        connected: boolean;
        notConnected: string;
      }>
    >(`/operations/netsuite${q(params)}`),

  sendToNetsuite: (id: string) =>
    api.post<
      ApiData<{
        id: string;
        code: string;
        netsuiteStatus: string | null;
        workflowStep: string | null;
      }>
    >(`/operations/netsuite/${id}/send`, {}),

  exportReadyToNetsuite: () =>
    api.post<ApiData<{ exported: number; message: string }>>(
      `/operations/netsuite/export-ready`,
      {},
    ),

  getNetsuiteError: (id: string) =>
    api.get<ApiData<NetsuiteErrorDetail>>(`/operations/netsuite/${id}/error`),

  markNetsuiteFollowUp: (id: string) =>
    api.post<ApiData<NetsuiteErrorDetail>>(
      `/operations/netsuite/${id}/follow-up`,
      {},
    ),

  retryNetsuiteSend: (id: string) =>
    api.post<
      ApiData<
        Partial<NetsuiteErrorDetail> & {
          ok?: boolean;
          message?: string;
        }
      >
    >(`/operations/netsuite/${id}/retry`, {}),

  getInvoicePreview: (id: string) =>
    api.get<ApiData<InvoicePreview>>(`/operations/invoices/${id}/preview`),

  saveInvoice: (
    id: string,
    body: { invoiceNotes?: string; netsuiteRef?: string },
  ) =>
    api.patch<ApiData<InvoicePreview>>(`/operations/invoices/${id}`, body),

  sendInvoice: (
    id: string,
    body: {
      recipient: string;
      cc?: string;
      subject: string;
      message?: string;
    },
  ) =>
    api.post<ApiData<InvoiceSendResult>>(
      `/operations/invoices/${id}/send`,
      body,
    ),

  listSalesTickets: (params?: {
    page?: number;
    pageSize?: number;
    q?: string;
    status?: string;
    customerId?: string;
    sort?: string;
    /** Days of the job; with `billed`, the days the money counts in. */
    from?: string;
    to?: string;
    billed?: string;
    /** "0" skips the queue KPIs (they don't change with the filters). */
    kpi?: string;
  }) =>
    api.get<
      ApiList<SalesTicket> & {
        kpi: SalesTicketQueueKpi | null;
      }
    >(`/operations/sales-tickets${q(params)}`),

  getSalesTicket: (id: string) =>
    api
      .get<ApiData<SalesTicketDetail>>(`/operations/sales-tickets/${id}`)
      .then(
        whole<SalesTicketDetail>({
          corrections: [],
          detail: { documents: [], clientNumbers: [], crew: [], company: {}, site: {}, techTime: [], vendorPos: { items: [] }, photos: [], versions: [] },
        }),
      ),

  saveSalesTicket: (
    id: string,
    body: {
      netsuiteReason?: string;
      netsuiteReference?: string;
      markNetsuiteUpdated?: boolean;
    },
  ) =>
    api.patch<ApiData<SalesTicketDetail>>(
      `/operations/sales-tickets/${id}`,
      body,
    ),

  acceptSalesTicket: (id: string) =>
    api.post<ApiData<SalesTicketDetail>>(
      `/operations/sales-tickets/${id}/accept`,
      {},
    ),

  salesTicketCorrectionFields: () =>
    api.get<ApiData<SalesTicketCorrectionField[]>>(
      `/operations/sales-tickets/correction-fields`,
    ),

  /** A line of the office on the ticket. `amount` is signed: a discount is below zero. */
  addTicketOfficeLine: (
    id: string,
    body: { kind: "CORRECTION" | "DISCOUNT"; amount: number; reason: string },
  ) =>
    api.post<ApiData<SalesTicketDetail>>(
      `/operations/sales-tickets/${id}/office-lines`,
      body,
    ),

  removeTicketOfficeLine: (id: string, lineId: string) =>
    api.delete<ApiData<SalesTicketDetail>>(
      `/operations/sales-tickets/${id}/office-lines/${lineId}`,
    ),

  returnSalesTicket: (
    id: string,
    body: {
      /** `field` is a correction field, or LINE for one line of the ticket: `issue` then names it. */
      corrections: Array<{ field: string; issue?: string; expected?: string }>;
      note: string;
      dueBackBy?: string;
    },
  ) =>
    api.post<ApiData<SalesTicket>>(
      `/operations/sales-tickets/${id}/return-for-correction`,
      body,
    ),

  listRecurringSeries: (params?: {
    page?: number;
    pageSize?: number;
    q?: string;
    status?: string;
  }) =>
    api.get<
      ApiList<RecurringWorkOrderSeries> & {
        summary: { total: number; active: number; label: string };
      }
    >(`/operations/recurring-series${q(params)}`),

  getRecurringSeries: (id: string) =>
    api.get<ApiData<RecurringSeriesDetail>>(
      `/operations/recurring-series/${id}`,
    ),

  recurringSeriesOptions: () =>
    api.get<ApiData<RecurringSeriesOptions>>(
      `/operations/recurring-series/options`,
    ),

  createRecurringSeries: (body: {
    customerId: string;
    jobType: string;
    frequency:
      | "WEEKLY"
      | "FORTNIGHTLY"
      | "MONTHLY"
      | "QUARTERLY"
      | "ANNUALLY";
    /** First service day "YYYY-MM-DD" (yard day); the API requires it. */
    nextOccurrence?: string;
    endsAfterOccurrences?: number;
    /** Older form of endsAfterOccurrences: made + remaining. */
    generatedCount?: number;
    remainingCount?: number;
    /** Work order already made for the first day; becomes occurrence 01. */
    firstWorkOrderId?: string;
    notes?: string;
  }) =>
    api.post<ApiData<RecurringWorkOrderSeries>>(
      `/operations/recurring-series`,
      body,
    ),

  updateRecurringSeries: (
    id: string,
    body: {
      jobType?: string;
      frequency?:
        | "WEEKLY"
        | "FORTNIGHTLY"
        | "MONTHLY"
        | "QUARTERLY"
        | "ANNUALLY";
      endsAfterOccurrences?: number;
      crewTemplate?: string | null;
      estimatedDurationHours?: number | null;
      requiredForms?: string | null;
      requiredEquipment?: string | null;
      notes?: string | null;
    },
  ) =>
    api.patch<
      ApiData<RecurringSeriesDetail & { lastUpdate?: { message: string } }>
    >(`/operations/recurring-series/${id}`, body),

  cancelRecurringSeries: (id: string, body: { reason: string }) =>
    api.post<
      ApiData<
        RecurringSeriesDetail & {
          cancelResult?: {
            remainingStopped: number;
            generatedIntact: number;
            message: string;
          };
        }
      >
    >(`/operations/recurring-series/${id}/cancel`, body ?? {}),
};

export type SalesTicketStatus =
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "RETURNED"
  | "ADJUSTED"
  | "APPROVED"
  | "CANCELLED"
  | string;

export type BillingKpi = {
  ticketsThisCycle: number;
  cycleLabel: string;
  matched: number;
  matchedPct: number;
  /** tickets with worked and billed hours both known (the matched % base) */
  reconcilable?: number;
  needsCorrection: number;
  needsCorrectionMeta: string;
  unbilledValue: number;
  unbilledValueLabel: string;
  unbilledMeta: string;
  readyForNetsuite: number;
  readyForNetsuiteValueLabel: string;
  variances: number;
  underbilled: number;
  overbilled: number;
  missing: number;
  underValue: number;
  underValueLabel: string;
  periodLabel: string;
};

export type BillingVarianceItem = {
  id: string;
  code: string;
  workOrderId?: string | null;
  workOrderCode?: string | null;
  workOrderYear?: string | null;
  customerName: string;
  locationLabel?: string | null;
  submittedBy?: string;
  employs?: string;
  employsName?: string;
  employsCompany?: string;
  reconciliation?: string | null;
  reconciliationLabel: string;
  workedHours: number | null;
  billedHours: number | null;
  deltaHours: number | null;
  workedLabel?: string;
  billedLabel?: string;
  differenceLabel?: string;
  netsuiteStatus?: string;
  amount: number;
  amountLabel: string;
  issueLabel?: string | null;
  approvalStatus?: string | null;
  jobDateLabel?: string | null;
  /** the client's sales ticket number(s) */
  stNumbers?: string | null;
};

export type BillingDetail = {
  id: string;
  code: string;
  billingFlag: string;
  statusLabel: string;
  headerBreadcrumb: string;
  title: string;
  subtitle: string;
  /** Its place in the list it was opened from; position 0 = not in it. */
  neighbors: { position: number; total: number; previousId: string | null; nextId: string | null };
  workOrder: {
    id?: string | null;
    code: string;
    location: string;
    serviceDate: string;
    customer: string;
    customerId: string;
    assigned: Array<{ name: string; id: string | null }>;
    jobStart: string;
    jobEnd: string;
  };
  salesTicket: {
    id: string;
    code: string;
    linkedLabel: string;
    hoursLabel: string;
    source: string;
    poNumber: string;
    status: string;
  };
  netsuiteCorrection: {
    status: string;
    type: string;
    action: string;
    reason: string;
    reference: string;
  };
  comparison: {
    deltaLabel: string;
    workedHours: number | null;
    workedLabel: string;
    workedMeta: string;
    billedHours: number | null;
    billedLabel: string;
    billedMeta: string;
    varianceHours: number | null;
    varianceLabel: string;
    varianceMeta: string;
  };
  techTime: Array<{
    name: string;
    employeeId?: string;
    date?: string;
    clockIn?: string;
    clockOut?: string;
    hours?: number;
    billable?: string;
    category?: string;
    status?: string;
  }>;
  compliance: {
    submittedLabel: string;
    items: Array<{ name: string; status: string }>;
  };
  techTimeNote?: string | null;
  adminNotes: Array<{ when: string; text: string }>;
  auditHistory: Array<{ when: string; title: string; detail: string }>;
  reviewed: boolean;
  reviewedLabel?: string | null;
  reconciliation?: string;
  stNumbers?: string | null;
};

export type PurchaseOrderKpi = {
  total: number;
  totalAmount: number;
  totalAmountLabel: string;
  /** null: only app-made POs have a receipt / invoice-check status (the client forms have none). */
  received: number | null;
  awaiting: number | null;
  billedBack: number;
  billedBackAmountLabel: string;
  notBilled: number;
  missingBeforeInvoice: number | null;
  overThreshold: number;
  overThresholdLabel: string;
  needApproval: number;
};

export type OpsPurchaseOrderItem = {
  id: string;
  /** Opens GET /operations/purchase-orders/:key. */
  key: string;
  code: string;
  source: "CLIENT" | "APP";
  status: string;
  statusLabel: string;
  vendor: string;
  type: string;
  employsName: string;
  employsCompany: string;
  approvedBy: string;
  customerName: string;
  workOrderId: string | null;
  workOrderCode: string | null;
  ticketId: string;
  ticketCode: string;
  amount: number;
  amountLabel: string;
  billedAmount: number;
  /** The client's reason when the PO was not billed back. */
  note: string | null;
  /** null: the client forms have no receipt field */
  received: boolean | null;
  billBack: boolean;
  overThreshold: boolean;
  dateLabel: string | null;
  itemsLabel: string | null;
};

export type PurchaseOrderDetail = {
  links: RecordPages;
  key: string;
  code: string;
  source: "CLIENT" | "APP";
  status: string;
  statusLabel: string;
  dateLabel: string | null;
  vendor: string;
  type: string;
  employeeName: string;
  approvedBy: string;
  customerName: string;
  workOrderId: string | null;
  workOrderCode: string | null;
  ticketId: string | null;
  ticketCode: string | null;
  clientTicketNumbers: string[];
  invoiceNumbers: string[];
  assetNumbers: string[];
  shippingMethods: string[];
  inspected: string[];
  notBilledReasons: string[];
  comments: string[];
  amount: number;
  amountLabel: string;
  lines: Array<{
    section: string | null;
    item: string | null;
    qty: number | null;
    unitPrice: number | null;
    total: number | null;
    billedBack: string | null;
  }>;
  photos: string[];
};

export type NetsuiteKpi = {
  ready: number;
  readyValue: number;
  readyValueLabel: string;
  readyMeta?: string;
  sent: number;
  sentValueLabel: string;
  sentMeta?: string;
  corrected: number;
  correctedMeta: string;
  failed: number;
  failedMeta: string;
};

export type NetsuiteHandoffItem = {
  id: string;
  code: string;
  workOrderId?: string | null;
  workOrderCode?: string | null;
  workOrderYear?: string | null;
  customerName: string;
  /** the client's location text as written */
  location?: string | null;
  /** the client's sales ticket number(s) */
  stNumbers?: string | null;
  serviceDate?: string;
  amount: number;
  amountLabel: string;
  netsuiteIdLabel?: string | null;
  approvalStatus?: string | null;
  netsuiteStatus: string;
  netsuiteLabel: string;
  exportStatus?: string;
  actionStatus?: string;
  workflowStep?: string | null;
  ready: boolean;
  /** why the ticket can't be sent, null when ready */
  notReady?: string | null;
  sent?: boolean;
  /** a recorded NetSuite send failure */
  failed?: boolean;
  /** hours to review on the billing screen (over billed, not bill, missing time) or a failed send */
  needsReview?: boolean;
  prePlatform?: boolean;
};

export type NetsuiteErrorDetail = {
  id: string;
  code: string;
  title: string;
  status: string;
  occurredLabel: string;
  salesTicket: string;
  workOrder: string;
  workOrderId?: string | null;
  customer: string;
  customerId?: string | null;
  errorCode: string;
  message: string;
  syncLog: Array<{ when: string; text: string }>;
  affected: {
    invoice: string;
    amountLabel?: string;
    lineItems: number;
    netsuiteResult: string;
  };
  resolution: string[];
  followUp: boolean;
  attempts: number;
  hasError?: boolean;
  stNumbers?: string | null;
  connected?: boolean;
  notConnected?: string;
};

export type InvoicePreview = {
  ticketId: string;
  ticketCode: string;
  invoiceCode: string;
  status: string;
  statusLabel: string;
  badgeTone: string;
  stepper: string[];
  stepperCurrent: string;
  stepperMeta: string;
  jobRef: {
    ticketCode: string;
    customer: string;
    customerId?: string | null;
    location: string;
    dateRange: string;
  };
  terms: string | null;
  subtotal: number;
  taxPct: number;
  tax: number;
  total: number;
  totalLabel: string;
  lineItems: Array<{
    item: string;
    /** Null on a line that is only an amount, like a discount. */
    qty: number | null;
    qtyDelta?: number;
    rate?: number;
    rateLabel?: string;
    amount: number;
    woLink?: string;
    note?: string;
  }>;
  techTime: Array<{
    name: string;
    clockIn?: string;
    clockOut?: string;
    hours?: number;
    status: string;
    date?: string;
  }>;
  quoteCompare: {
    quoted: number;
    invoiced: number;
    variance: number;
    variancePct: number;
    reason: string;
  } | null;
  netsuite: {
    statusLabel: string;
    invoiceNotes: string;
    netsuiteRef: string;
  };
  compose: {
    recipient: string;
    recipientEmail: string;
    cc: string;
    ccEmail: string;
    subject: string;
    message: string;
    signature: string;
    attachmentName: string;
    attachmentSize: string | null;
  };
  lastSend?: Record<string, unknown> | null;
  workOrderId?: string | null;
  workOrderCode?: string | null;
};

export type InvoiceSendResult = {
  ok: boolean;
  status: string;
  recipient: string;
  recipientEmail?: string;
  cc?: string | null;
  subject?: string;
  attachmentName: string;
  attachmentSize: string | null;
  sentAtLabel?: string;
  triedAtLabel?: string;
  reason?: string;
  invoiceCode: string;
  amountLabel: string;
};

export type SalesTicketQueueKpi = {
  waitingReview: number;
  returned: number;
  adjusted: number;
  total: number;
  approvedValue: number;
  approvedValueLabel: string;
  periodLabel: string;
  billedHours: number;
  billableHours: number;
  underbilledHours: number;
  matched: number;
  /** Tickets with both linked time and billed hours (the only ones that can match). */
  reconcilable?: number;
  matchedPct: number;
  needsReview: number;
  needsReviewMeta: string;
};

export type SalesTicket = {
  id: string;
  code: string;
  workOrderId?: string | null;
  workOrderCode?: string | null;
  customerId: string;
  customerName: string;
  locationLabel?: string | null;
  employeeId?: string | null;
  employeeName?: string | null;
  techName?: string | null;
  techStatus?: string | null;
  techExtraCount?: number;
  serviceItem: string;
  status: SalesTicketStatus;
  jobDateLabel?: string | null;
  hours?: number | null;
  billedHours?: number | null;
  deltaHours?: number | null;
  billedDeltaLabel?: string;
  reconciliation?: string | null;
  reconciliationLabel?: string;
  amount?: number;
  amountLabel?: string;
  issueLabel?: string | null;
  approvalStatus?: string | null;
  approvalLabel?: string;
  netsuiteStatus?: string | null;
  netsuiteLabel?: string;
  stMissing?: boolean;
  billingFlag?: string | null;
  workflowStep?: string | null;
  /** Client history and approved tickets can't be changed; the reason says why. */
  readOnly?: boolean;
  readOnlyReason?: string | null;
  submittedRate: number;
  submittedRateLabel: string;
  submittedHours: number;
  hoursLocked: boolean;
  rateSource: string | null;
  submittedValue: number;
  submittedValueLabel: string;
  corrections: TicketCorrection[];
  returnNote?: string | null;
  dueBackBy?: string | null;
  notifyPush: boolean;
  notifyEmail: boolean;
  returnedAt?: string | null;
  returnedByName?: string | null;
  headerLabel: string;
  returnHeaderLabel: string;
  createdAt: string;
  updatedAt: string;
};

/** One thing the technician has to fix. */
export type TicketCorrection = { field: string; issue: string; expected: string };

/** The ticket as it was before the technician sent it again. */
export type SalesTicketVersion = {
  version: number;
  sentAt: string;
  sentBy: string | null;
  notes: string | null;
  document: BillDocument;
  /** Office corrections that were for this version: they came off when the ticket was sent again. */
  takenOff: Array<{ id: string; label: string; amount: number; reason: string; by: string; at: string }>;
  /** Null when the technician sent it again without a return. */
  returned: { at: string; by: string | null; note: string | null; dueBackBy: string | null; corrections: TicketCorrection[] } | null;
};

export type SalesTicketDetail = SalesTicket & {
  detail: {
    /** The ticket(s) with their lines: a client job can hold several tickets. */
    documents: BillDocument[];
    /** What it comes to: billed, else waiting for approval. */
    total: number;
    /** The client's own ticket numbers, else the form's number. */
    clientNumbers: string[];
    jobDate: string | null;
    /** False for the client's ticket-only records: there is no job behind them. */
    hasJobPage: boolean;
    /** `id` is null for a name on the client's record that matches no employee. */
    crew: Array<{ id: string | null; name: string }>;
    approvedBy: string | null;
    poNumber: string | null;
    company: {
      name: string | null;
      phone: string | null;
      email: string | null;
      billingAddress: string | null;
      paymentTerms: string | null;
      industry: string | null;
      accountOwner: string | null;
      customerSince: string | null;
    };
    site: {
      id: string | null;
      name: string | null;
      area: string | null;
      rigNumber: string | null;
      contact: string | null;
      contactPhone: string | null;
      /** "form": where the form was filled in; "site": the site's own position. */
      gps: { lat: number; lng: number; from: "form" | "site" } | null;
    };
    techTime: Array<{
      id: string;
      /** Work day, "YYYY-MM-DD". */
      date: string;
      employeeId: string;
      name: string;
      clockIn: string | null;
      clockOut: string | null;
      hours: number;
      status: string;
      category?: string;
      billable?: boolean;
    }>;
    vendorPos: { items: Array<{ code: string; status: string }>; alert?: string };
    photos: Array<{ url: string; kind: string | null; formName: string | null; columnName: string | null }>;
    // Saved in the app.
    /** The technician's own notes. */
    notes?: string | null;
    /** Who checked the ticket on the phone before sending it, and when. */
    verifiedBy?: string | null;
    verifiedAt?: string | null;
    netsuiteCorrection?: { status?: string; valueLabel?: string; reason?: string; reference?: string };
    auditNotes?: Array<{ title: string; when: string; detail?: string }>;
    /** Billing: who looked at it last, the office's notes, the invoice's notes and its number in NetSuite, and the last time it was marked as sent. */
    billingReviewedAt?: string;
    billingReviewedBy?: string;
    adminNotes?: Array<{ when: string; text: string }>;
    invoiceNotes?: string;
    netsuiteRef?: string;
    invoiceSend?: { sentAt: string; recipient: string; cc: string | null; subject: string; message: string | null };
    /** Newest first. */
    versions: SalesTicketVersion[];
    stepper?: string[];
  };
};

export type SalesTicketCorrectionField = {
  value: string;
  label: string;
};

export type RecurringSeriesStatus = "ACTIVE" | "ENDED" | string;

export type RecurringSeriesFrequency =
  | "WEEKLY"
  | "FORTNIGHTLY"
  | "MONTHLY"
  | "QUARTERLY"
  | "ANNUALLY"
  | string;

export type RecurringSeriesOccurrence = {
  id: string;
  occurrenceNumber: number;
  occurrenceLabel: string;
  workOrderId: string | null;
  workOrderCode: string;
  serviceDate: string;
  serviceDateLabel: string | null;
  crewLabel: string;
  status: string;
  /** The linked job's status as its own page words it; null while the occurrence has no job. */
  shownStatus?: string | null;
};

export type RecurringWorkOrderSeries = {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  jobType: string;
  frequency: RecurringSeriesFrequency;
  nextOccurrence: string | null;
  nextOccurrenceLabel: string | null;
  nextOccurrenceLongLabel?: string | null;
  generatedCount: number;
  remainingCount: number;
  status: RecurringSeriesStatus;
  startDate?: string | null;
  startDateLabel?: string | null;
  dayRule?: string | null;
  endsAfterOccurrences?: number;
  crewTemplate?: string | null;
  estimatedDurationHours?: number | null;
  requiredForms?: string | null;
  requiredEquipment?: string | null;
  notes?: string | null;
  totalPlanned?: number;
  generatedOfLabel?: string;
  createdAt: string;
  updatedAt: string;
};

export type RecurringSeriesDetail = RecurringWorkOrderSeries & {
  isEnded?: boolean;
  statusHeadline?: string | null;
  settings: {
    frequency: string;
    dayRule: string;
    startLabel: string;
    generateLabel: string;
    endsLabel: string;
    footerNote?: string;
    footerTone?: "muted" | "warning";
  };
  template: {
    crewTemplate: string;
    estimatedDuration: string;
    requiredForms: string;
    requiredEquipment: string;
  };
  cancelPreview: {
    question: string;
    remainingHeadline: string;
    intactNote: string;
    keepLabel: string;
    confirmLabel: string;
  };
  occurrences: RecurringSeriesOccurrence[];
};

export type RecurringSeriesOptions = {
  frequencies: Array<{ value: string; label: string }>;
  jobTypes: Array<{ value: string; label: string }>;
};
