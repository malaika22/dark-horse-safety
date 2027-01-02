import type { Paginated } from "@dark-horse-safety/types";
import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import { whole } from "@/lib/whole-answer";
import type { DispatchCheck } from "@/lib/dispatch-checks";
import type { JobLabel } from "@/lib/job-label";
import type { JobTruck } from "@/lib/job-trucks";
import type { PeriodInfo } from "@/features/dashboard/period-picker";

export type ApiData<T> = { data: T };
export type ApiList<T> = ApiData<Paginated<T>>;

export type CrmListParams = {
  q?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  direction?: "asc" | "desc";
  [key: string]: string | number | boolean | undefined;
};

function q(params?: CrmListParams) {
  return ApiClient.query(params);
}

/** Thin CRM API surface — all routes need JWT via `api` singleton. */
export const crmApi = {
  // ── Dashboard overview ───────────────────────────────────────────────────
  dashboardSummary: (params?: { period?: string; from?: string; to?: string; rep?: string }) =>
    api.get<ApiData<CrmDashboardSummary>>(`/crm/dashboard/summary${q(params)}`),

  // ── Customers ────────────────────────────────────────────────────────────
  listCustomers: (params?: CrmListParams) =>
    api.get<ApiData<Paginated<CrmCustomerListItem> & { totals?: CrmCustomerTotals | null }>>(`/crm/customers${q(params)}`),
  customersKpi: () => api.get<ApiData<Record<string, number>>>("/crm/customers/kpi"),
  getCustomer: (id: string) =>
    api.get<ApiData<CrmCustomerDetail>>(`/crm/customers/${id}`),
  getCustomerOverview: (id: string) =>
    api
      .get<ApiData<CrmCustomerOverview>>(`/crm/customers/${id}/overview`)
      .then(whole<CrmCustomerOverview>({ counts: {}, jobsOnHold: [], callContacts: [], sites: [], billed: [], neighbors: {} })),
  listCustomerTickets: (id: string, params?: CrmListParams) =>
    api.get<ApiList<CrmCustomerTicket>>(`/crm/customers/${id}/tickets${q(params)}`),
  getCustomerRules: (id: string) =>
    api.get<ApiData<CrmCustomerRules>>(`/crm/customers/${id}/rules`),
  createCustomer: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmCustomer>>("/crm/customers", body),
  updateCustomer: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmCustomer>>(`/crm/customers/${id}`, body),
  archiveCustomer: (id: string) =>
    api.post<ApiData<CrmCustomer>>(`/crm/customers/${id}/archive`),
  duplicateCustomer: (id: string) =>
    api.post<ApiData<CrmCustomer>>(`/crm/customers/${id}/duplicate`),
  bulkArchiveCustomers: (ids: string[]) =>
    api.post<ApiData<{ updated: number }>>("/crm/customers/bulk/archive", { ids }),
  updateCustomerDocument: (
    customerId: string,
    documentId: string,
    body: Record<string, unknown>,
  ) =>
    api.patch<ApiData<CrmCustomerDocument>>(
      `/crm/customers/${customerId}/documents/${documentId}`,
      body,
    ),
  createCustomerDocument: (
    customerId: string,
    body: {
      name: string;
      kind?: string;
      url?: string;
      mimeType?: string;
      contentBase64?: string;
      expiresAt?: string | null;
    },
  ) =>
    api.post<ApiData<CrmCustomerDocument>>(
      `/crm/customers/${customerId}/documents`,
      body,
    ),
  deleteCustomerDocument: (customerId: string, documentId: string) =>
    api.delete<ApiData<{ deleted: boolean; id: string }>>(
      `/crm/customers/${customerId}/documents/${documentId}`,
    ),
  bulkUpdateCustomers: (body: {
    ids: string[];
    status?: string;
    assignedRepId?: string;
  }) =>
    api.post<ApiData<{ updated: number }>>(
      "/crm/customers/bulk/update",
      body,
    ),
  exportCustomers: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/customers/export${q(params)}`,
    ),

  // ── Contacts ─────────────────────────────────────────────────────────────
  listContacts: (params?: CrmListParams) =>
    api.get<ApiList<CrmContact>>(`/crm/contacts${q(params)}`),
  /** The figures and filter choices of the list, with the same search and filters as listContacts. */
  contactFilters: (params?: CrmListParams) => api.get<ApiData<CrmContactFilters>>(`/crm/contacts/filters${q(params)}`),
  getContact: (id: string) =>
    api.get<ApiData<CrmContact>>(`/crm/contacts/${id}`),
  getContactOverview: (id: string) => api.get<ApiData<CrmContactOverview>>(`/crm/contacts/${id}/overview`),
  createContact: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmContact>>("/crm/contacts", body),
  updateContact: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmContact>>(`/crm/contacts/${id}`, body),
  archiveContact: (id: string) =>
    api.post<ApiData<CrmContact>>(`/crm/contacts/${id}/archive`),
  bulkArchiveContacts: (ids: string[]) =>
    api.post<ApiData<{ updated: number }>>("/crm/contacts/bulk/archive", {
      ids,
    }),
  setContactPrimary: (id: string, customerId: string) =>
    api.post<ApiData<CrmContact>>(`/crm/contacts/${id}/set-primary`, {
      customerId,
    }),
  /** Takes the contact off one customer; the contact stays. */
  unlinkContact: (id: string, customerId: string) => api.post<ApiData<CrmContact>>(`/crm/contacts/${id}/unlink`, { customerId }),
  exportContacts: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/contacts/export${q(params)}`,
    ),

  // ── Locations ────────────────────────────────────────────────────────────
  listLocations: (params?: CrmListParams) =>
    api.get<ApiList<CrmLocation>>(`/crm/locations${q(params)}`),
  /** The figures and filter choices of the list, with the same search and filters as listLocations. */
  locationFilters: (params?: CrmListParams) => api.get<ApiData<CrmLocationFilters>>(`/crm/locations/filters${q(params)}`),
  /** Same search and filters as listLocations; no paging. */
  locationsMapPins: (params?: CrmListParams) =>
    api.get<ApiData<CrmMapPin[]>>(`/crm/locations/map-pins${q(params)}`),
  getLocation: (id: string) =>
    api.get<ApiData<CrmLocation>>(`/crm/locations/${id}`),
  getLocationOverview: (id: string) => api.get<ApiData<CrmLocationOverview>>(`/crm/locations/${id}/overview`),
  createLocation: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmLocation>>("/crm/locations", body),
  updateLocation: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmLocation>>(`/crm/locations/${id}`, body),
  archiveLocation: (id: string) =>
    api.post<ApiData<CrmLocation>>(`/crm/locations/${id}/archive`),
  bulkArchiveLocations: (ids: string[]) =>
    api.post<ApiData<{ updated: number }>>("/crm/locations/bulk/archive", {
      ids,
    }),
  exportLocations: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/locations/export${q(params)}`,
    ),

  /** Store a file on the API disk and return a public `/uploads/...` URL. */
  uploadFile: (body: {
    folder: string;
    fileName: string;
    mimeType?: string;
    contentBase64: string;
  }) =>
    api.post<
      ApiData<{
        url: string;
        storagePath: string;
        sizeBytes: number;
        fileName: string;
        mimeType: string | null;
      }>
    >("/crm/uploads", body),

  // ── Pricing rules ────────────────────────────────────────────────────────
  listPricingRules: (params?: CrmListParams) =>
    api.get<ApiList<CrmPricingRule>>(`/crm/pricing-rules${q(params)}`),
  pricingRulesKpi: () =>
    api.get<ApiData<Record<string, number>>>("/crm/pricing-rules/kpi"),
  pricingRulesSidePanels: () =>
    api.get<
      ApiData<{
        rateChanges: {
          id: string;
          label: string;
          from: string;
          to: string;
          cycle?: string;
          changedBy?: string;
          date?: string;
          reason?: string;
        }[];
        scheduleChanges: {
          id: string;
          customer: string;
          from?: string;
          to?: string;
          cycle?: string;
          scheduledBy?: string;
          effective: string;
        }[];
      }>
    >("/crm/pricing-rules/side-panels"),
  pricingRuleConflict: (params: {
    customerId: string;
    serviceItem: string;
    excludeId?: string;
  }) =>
    api.get<ApiData<CrmPricingRule | null>>(
      `/crm/pricing-rules/conflict${q(params)}`,
    ),
  pricingRuleImpact: (params: {
    customerId: string;
    serviceItem: string;
    effectiveFrom?: string;
  }) =>
    api.get<ApiData<{ openQuotes: number; effectiveCycleLabel?: string | null }>>(
      `/crm/pricing-rules/impact${q(params)}`,
    ),
  getPricingRule: (id: string) =>
    api.get<ApiData<CrmPricingRule>>(`/crm/pricing-rules/${id}`),
  createPricingRule: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmPricingRule>>("/crm/pricing-rules", body),
  updatePricingRule: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmPricingRule>>(`/crm/pricing-rules/${id}`, body),
  duplicatePricingRule: (id: string, body?: { customerId?: string }) =>
    api.post<ApiData<CrmPricingRule>>(
      `/crm/pricing-rules/${id}/duplicate`,
      body ?? {},
    ),
  deletePricingRule: (id: string) =>
    api.post<ApiData<CrmPricingRule>>(`/crm/pricing-rules/${id}/archive`).catch(
      () =>
        api.post<ApiData<{ updated: number }>>("/crm/pricing-rules/bulk/delete", {
          ids: [id],
        }),
    ),
  bulkDeletePricingRules: (ids: string[]) =>
    api.post<ApiData<{ updated: number }>>("/crm/pricing-rules/bulk/delete", {
      ids,
    }),
  exportPricingRules: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/pricing-rules/export${q(params)}`,
    ),
  pricingRuleHistory: (id: string) =>
    api.get<
      ApiData<{ events: { id: string; at: string; label: string; detail?: string }[] }>
    >(`/crm/pricing-rules/${id}/history`),

  // ── Requirements ─────────────────────────────────────────────────────────
  listRequirements: (params?: CrmListParams) =>
    api.get<ApiList<CrmRequirement>>(`/crm/requirements${q(params)}`),
  /** Of one customer, or of all. */
  requirementsKpi: (customerId?: string) =>
    api.get<ApiData<Record<string, number>>>(`/crm/requirements/kpi${q({ customerId })}`),
  getRequirement: (id: string) =>
    api.get<ApiData<CrmRequirement>>(`/crm/requirements/${id}`),
  createRequirement: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmRequirement>>("/crm/requirements", body),
  updateRequirement: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmRequirement>>(`/crm/requirements/${id}`, body),
  archiveRequirement: (id: string) =>
    api.post<ApiData<CrmRequirement>>(`/crm/requirements/${id}/archive`),
  bulkDeleteRequirements: (ids: string[]) =>
    api.post<ApiData<{ updated: number }>>("/crm/requirements/bulk/delete", {
      ids,
    }),
  exportRequirements: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/requirements/export${q(params)}`,
    ),
  requirementPreview: (params: {
    customerId?: string;
    requirementType?: string;
    name?: string;
    renewalLeadDays?: number;
    validityPeriod?: string;
    appliesTo?: string;
    appliesToRoles?: string[];
    enforcementLevel?: string;
    rolloutMode?: string;
    excludeId?: string;
  }) => {
    const { appliesToRoles, ...rest } = params;
    return api.get<
      ApiData<{
        checksOnSave: { ok: boolean; message: string }[];
        blockedTechnicians: { id: string; name: string }[];
        blockedCount: number;
        customerName: string;
      }>
    >(
      `/crm/requirements/preview${q({
        ...rest,
        appliesToRoles: appliesToRoles?.length
          ? appliesToRoles.join(",")
          : undefined,
      })}`,
    );
  },
  requirementsAffectedSummary: (customerId?: string) =>
    api.get<
      ApiData<{
        technicians: {
          id: string;
          name: string;
          role: string;
          status?: { label: string; variant: string };
          fails?: string | null;
        }[];
        workOrders: {
          id: string;
          workOrder: string;
          priority?: string;
          subtitle?: string;
          blockedBy?: string | null;
        }[];
        requirementStatus?: {
          id: string;
          label: string;
          count: number;
          variant: string;
        }[];
        enforcementItems?: {
          id: string;
          label: string;
          enforcement: { label: string; variant: string };
        }[];
        blockedTechnicians?: {
          id: string;
          name: string;
          fails: string;
        }[];
        blockedActions?: {
          id: string;
          label: string;
          level: { label: string; variant: string };
        }[];
        statusWells?: {
          id: string;
          label: string;
          status: { label: string; variant: string };
        }[];
      }>
    >(`/crm/requirements/affected-summary${q({ customerId })}`),
  requirementAffected: (id: string) =>
    api.get<
      ApiData<{
        technicians: {
          id: string;
          name: string;
          role: string;
          status?: { label: string; variant: string };
          fails?: string | null;
        }[];
        workOrders: {
          id: string;
          workOrder: string;
          priority?: string;
          subtitle?: string;
          blockedBy?: string | null;
        }[];
        requirementStatus?: {
          id: string;
          label: string;
          count: number;
          variant: string;
        }[];
        enforcementItems?: {
          id: string;
          label: string;
          enforcement: { label: string; variant: string };
        }[];
        blockedTechnicians?: {
          id: string;
          name: string;
          fails: string;
        }[];
        blockedActions?: {
          id: string;
          label: string;
          level: { label: string; variant: string };
        }[];
      }>
    >(`/crm/requirements/${id}/affected`),

  // ── Form rules ───────────────────────────────────────────────────────────
  listFormRules: (params?: CrmListParams) =>
    api.get<ApiList<CrmFormRule>>(`/crm/form-rules${q(params)}`),
  /** The forms technicians can open, and the job types a rule can name. */
  formRuleOptions: () => api.get<ApiData<CrmFormRuleOptions>>("/crm/form-rules/options"),
  getFormRule: (id: string) =>
    api.get<ApiData<CrmFormRule>>(`/crm/form-rules/${id}`),
  createFormRule: (body: CrmFormRuleBody) =>
    api.post<ApiData<CrmFormRule>>("/crm/form-rules", body),
  updateFormRule: (id: string, body: Partial<CrmFormRuleBody>) =>
    api.patch<ApiData<CrmFormRule>>(`/crm/form-rules/${id}`, body),
  /** Which forms a job would be asked for: a real one by its number, or a customer and job type. */
  testFormRules: (params: { customerId?: string; jobType?: string; workOrder?: string }) =>
    api.get<ApiData<CrmFormRuleTest>>(`/crm/form-rules/test${q(params)}`),
  /** On: work is refused while a before-work form is missing. */
  formStartCheck: () => api.get<ApiData<{ on: boolean }>>("/crm/form-rules/start-check"),
  setFormStartCheck: (on: boolean) => api.patch<ApiData<{ on: boolean }>>("/crm/form-rules/start-check", { on }),
  archiveFormRule: (id: string) =>
    api.post<ApiData<CrmFormRule>>(`/crm/form-rules/${id}/archive`),

  // ── Route rules ──────────────────────────────────────────────────────────
  listRouteRules: (params?: CrmListParams) =>
    api.get<ApiList<CrmRouteRule>>(`/crm/route-rules${q(params)}`),
  routeRulesKpi: () =>
    api.get<ApiData<Record<string, number | string | null>>>("/crm/route-rules/kpi"),
  routeRulesOverview: () =>
    api.get<
      ApiData<{
        kpi: Record<string, number | string | null>;
        systemDefault: {
          id: string;
          name: string;
          detail: string;
          gpsRequired: boolean;
          appliesTo: number;
        };
        customerDefaults: {
          id: string;
          customerId: string;
          name: string;
          geofenceRadius: string;
          gpsRequired: boolean;
          gpsLabel: string;
          sitesCount: number;
          detail: string;
        }[];
        siteOverrides: {
          id: string;
          name: string;
          customerId: string;
          customer: string;
          locationId: string | null;
          geofenceRadius: string;
          gpsRequired: boolean;
          gpsLabel: string;
          detail: string;
          overrides: string;
        }[];
        mapSites: {
          id: string;
          locationId: string;
          label: string;
          customerId: string;
          customer: string;
          latitude: number | null;
          longitude: number | null;
          ruleSource: string;
          gpsMode: "required" | "optional" | "not_required";
          flagCount: number;
          radiusFt: number;
          radiusLabel: string;
          geofenceRadius: string;
        }[];
        flags: {
          id: string;
          site: string;
          siteId: string;
          customer: string;
          technician: string;
          technicianInitials: string;
          flaggedAt: string;
          flagType: string;
          distanceOutside: string | null;
          radiusApplied: string | null;
          ruleSource: string;
          outcome: string;
          routeRuleId: string | null;
        }[];
        flagsSummary: { total: number; sites: number };
        insight: {
          site: string;
          locationId: string;
          message: string;
          routeRuleId: string | null;
        } | null;
      }>
    >("/crm/route-rules/overview"),
  routeRuleDefaults: (params: {
    customerId?: string;
    locationId?: string;
    originLocationId?: string;
    originYardId?: string;
  }) =>
    api.get<
      ApiData<{
        systemDefaultRadius: string;
        customerInheritedRadius: string | null;
        inheritedFrom: "site" | "customer" | null;
        customerName: string;
        siteName: string;
        siteLat: number | null;
        siteLng: number | null;
        originName: string;
        originLat: number | null;
        originLng: number | null;
        autoTravelMinutes: number | null;
        systemMileageRate: string | null;
        systemGpsAccuracy: string;
        systemGpsUnavailableBehavior: string;
        defaultClockInBeforeMin: number;
        defaultClockInAfterMin: number;
      }>
    >(`/crm/route-rules/defaults${q(params)}`),
  testRouteGeofence: (body: {
    locationId: string;
    geofenceRadius?: string;
    lat: number;
    lng: number;
  }) =>
    api.post<
      ApiData<{
        inside: boolean;
        distanceFt: number | null;
        overByFt: number | null;
        radiusFt: number;
        locationName: string;
        message: string;
      }>
    >("/crm/route-rules/test-geofence", body),
  getRouteRule: (id: string) =>
    api.get<ApiData<CrmRouteRule>>(`/crm/route-rules/${id}`),
  createRouteRule: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmRouteRule>>("/crm/route-rules", body),
  updateRouteRule: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmRouteRule>>(`/crm/route-rules/${id}`, body),
  archiveRouteRule: (id: string) =>
    api.post<ApiData<CrmRouteRule>>(`/crm/route-rules/${id}/archive`),
  copyRouteRuleToLocation: (id: string, locationId: string) =>
    api.post<ApiData<CrmRouteRule>>(`/crm/route-rules/${id}/copy-to-location`, {
      locationId,
    }),
  bulkDeleteRouteRules: (ids: string[]) =>
    api.post<ApiData<{ updated: number }>>("/crm/route-rules/bulk/delete", {
      ids,
    }),
  exportRouteRules: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/route-rules/export${q(params)}`,
    ),
  testRouteCoordinate: (id: string, lat: number, lng: number) =>
    api.post<
      ApiData<{
        inside: boolean;
        distanceFt: number;
        radiusFt: number;
        locationName?: string | null;
      }>
    >(`/crm/route-rules/${id}/test-coordinate`, { lat, lng }),
  routeRuleGpsFlags: (id: string) =>
    api.get<
      ApiData<{
        flags: { id: string; severity: string; message: string; at: string }[];
      }>
    >(`/crm/route-rules/${id}/gps-flags`),

  // ── Accountability (EOD, weekly report, book club) ───────────────────────
  accountabilityOverview: (week?: string) =>
    api.get<ApiData<AccountabilityOverview>>(`/crm/accountability/overview${week ? `?week=${week}` : ""}`),
  // attention "0": leave out the missing/late list (not sent back), for a search or sort.
  accountabilityWeekly: (params?: { q?: string; sort?: string; attention?: "0" }) =>
    api.get<ApiData<{ items: WeeklyReportRow[]; attention?: AccountabilityAttention[] }>>(`/crm/accountability/weekly${q(params)}`),
  accountabilityMonthly: (params?: { q?: string; sort?: string; attention?: "0" }) =>
    api.get<ApiData<{ items: BookClubRow[]; attention?: AccountabilityAttention[] }>>(`/crm/accountability/monthly${q(params)}`),
  reviewWeeklyReport: (id: string, note?: string) => api.patch<ApiData<unknown>>(`/crm/accountability/weekly/${id}/review`, { note }),
  reviewBookClub: (id: string, note?: string) => api.patch<ApiData<unknown>>(`/crm/accountability/monthly/${id}/review`, { note }),
  remindReps: (body: { targets: Array<{ repId: string; kind: AccountabilityAttention["kind"]; label?: string }>; message?: string; viaEmail: boolean; viaPush: boolean }) =>
    api.post<ApiData<{ sent: number; pushed: number; skipped: string[]; notEmailed: number; emailProblem: string | null }>>("/crm/accountability/remind", body),

  // ── EOD reports ──────────────────────────────────────────────────────────
  listEodReports: (params?: CrmListParams) =>
    api.get<ApiList<CrmEodReport>>(`/crm/eod-reports${q(params)}`),
  eodReportsKpi: () =>
    api.get<ApiData<Record<string, number>>>("/crm/eod-reports/kpi"),
  getEodReport: (id: string) =>
    api.get<ApiData<CrmEodReport>>(`/crm/eod-reports/${id}`),
  createEodReport: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmEodReport>>("/crm/eod-reports", body),
  updateEodReport: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmEodReport>>(`/crm/eod-reports/${id}`, body),
  remindEodReport: (
    id: string,
    body?: { message?: string; viaEmail?: boolean; viaPush?: boolean },
  ) =>
    api.post<ApiData<{ sent: boolean; emailed?: boolean; pushed?: boolean; emailProblem?: string | null; id?: string }>>(
      `/crm/eod-reports/${id}/remind`,
      body ?? {},
    ),
  bulkRemindEodReports: (
    ids: string[],
    body?: { message?: string; viaEmail?: boolean; viaPush?: boolean },
  ) =>
    api.post<ApiData<{ sent: number; ids: string[]; results: Array<{ id: string; sent: boolean; reason?: "no_email"; emailProblem?: string | null }> }>>(
      "/crm/eod-reports/bulk/remind",
      { ids, ...body },
    ),
  listEodAttention: () =>
    api.get<
      ApiData<{
        items: {
          id: string;
          reportCode: string;
          reportDate: string;
          submittedAt?: string | null;
          status: string;
          kind: "missing" | "late";
          detail: string;
          selectedByDefault?: boolean;
          rep?: CrmUserRef | null;
          repName?: string | null;
        }[];
      }>
    >("/crm/eod-reports/attention"),
  requestEodDetail: (
    id: string,
    body: {
      missing?: string[];
      note?: string;
      dueBackBy?: string;
      viaEmail?: boolean;
      viaPush?: boolean;
    },
  ) =>
    api.post<
      ApiData<{
        report: CrmEodReport;
        emailed: boolean;
        emailProblem?: string | null;
        pushed: boolean;
        missing: string[];
        dueBackBy: string | null;
      }>
    >(`/crm/eod-reports/${id}/request-detail`, body),
  /** Acknowledge (or approve) as the signed-in user; the API records who and when. */
  acknowledgeEodReport: (id: string, body?: { note?: string; approve?: boolean }) =>
    api.post<ApiData<CrmEodReport>>(
      `/crm/eod-reports/${id}/acknowledge`,
      body ?? {},
    ),
  exportEodReports: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/eod-reports/export${q(params)}`,
    ),

  // ── Sales activities ─────────────────────────────────────────────────────
  listSalesActivities: (params?: CrmListParams) =>
    api.get<ApiList<CrmSalesActivity>>(`/crm/sales-activities${q(params)}`),
  salesActivityFilters: (params?: CrmListParams) =>
    api.get<ApiData<CrmSalesFilters>>(`/crm/sales-activities/filters${q(params)}`),
  salesActivitiesSummary: (params?: CrmListParams) =>
    api.get<ApiData<CrmSalesActivitySummary>>(`/crm/sales-activities/summary${q(params)}`),
  getSalesActivity: (id: string) =>
    api.get<ApiData<CrmSalesActivity>>(`/crm/sales-activities/${id}`),
  getSalesActivityOverview: (id: string) =>
    api.get<ApiData<CrmSalesActivityOverview>>(`/crm/sales-activities/${id}/overview`),
  createSalesActivity: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmSalesActivity>>("/crm/sales-activities", body),
  updateSalesActivity: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmSalesActivity>>(`/crm/sales-activities/${id}`, body),
  followUpSalesActivity: (
    id: string,
    body: { followUpAt: string; notes?: string },
  ) =>
    api.post<ApiData<CrmSalesActivity>>(
      `/crm/sales-activities/${id}/follow-up`,
      body,
    ),
  archiveSalesActivity: (id: string) =>
    api.post<ApiData<CrmSalesActivity>>(`/crm/sales-activities/${id}/archive`),
  exportSalesActivities: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/sales-activities/export${q(params)}`,
    ),

  // ── CRM tasks ────────────────────────────────────────────────────────────
  listTasks: (params?: CrmListParams) =>
    api.get<ApiList<CrmTask>>(`/crm/tasks${q(params)}`),
  getTask: (id: string) => api.get<ApiData<CrmTask>>(`/crm/tasks/${id}`),
  createTask: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmTask>>("/crm/tasks", body),
  updateTask: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmTask>>(`/crm/tasks/${id}`, body),
  completeTask: (id: string) =>
    api.post<ApiData<CrmTask>>(`/crm/tasks/${id}/complete`),
  archiveTask: (id: string) =>
    api.post<ApiData<CrmTask>>(`/crm/tasks/${id}/archive`),

  // ── Expenses ─────────────────────────────────────────────────────────────
  listExpenses: (params?: CrmListParams) => api.get<ApiData<CrmExpenseList>>(`/crm/expenses${q(params)}`),
  exportExpenses: (params?: CrmListParams) => api.get<ApiData<{ csv: string; filename: string }>>(`/crm/expenses/export${q(params)}`),
  getExpense: (id: string) => api.get<ApiData<CrmExpense>>(`/crm/expenses/${id}`),
  getExpenseHistory: (id: string) => api.get<ApiList<CrmRecordEvent>>(`/history/EXPENSE/${id}?pageSize=100`),
  createExpense: (body: CrmExpenseBody) => api.post<ApiData<CrmExpense>>("/crm/expenses", body),
  updateExpense: (id: string, body: Partial<CrmExpenseBody>) => api.patch<ApiData<CrmExpense>>(`/crm/expenses/${id}`, body),
  archiveExpense: (id: string) => api.post<ApiData<{ id: string }>>(`/crm/expenses/${id}/archive`),
  approveExpense: (id: string) => api.post<ApiData<CrmExpense>>(`/crm/expenses/${id}/approve`),
  /** Back to the person, with what must be fixed. */
  returnExpense: (id: string, reason: string) => api.post<ApiData<CrmExpense>>(`/crm/expenses/${id}/return`, { reason }),

  // ── Card reconciliation ──────────────────────────────────────────────────
  getCustomerCardReconciliation: (
    customerId: string,
    params?: { paymentCardId?: string },
  ) =>
    api.get<ApiData<CrmCardReconciliation>>(
      `/crm/customers/${customerId}/card-reconciliation${q(params)}`,
    ),
  listPaymentCards: (params?: { activeOnly?: boolean }) =>
    api.get<
      ApiData<{ items: CrmPaymentCard[]; total: number }>
    >(`/crm/payment-cards${q(params as CrmListParams)}`),
  createPaymentCard: (body: {
    brand: string;
    last4: string;
    isCompanyCard?: boolean;
    ownerId?: string;
  }) => api.post<ApiData<CrmPaymentCard>>("/crm/payment-cards", body),
  updatePaymentCard: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmPaymentCard>>(`/crm/payment-cards/${id}`, body),
  archivePaymentCard: (id: string) =>
    api.post<ApiData<CrmPaymentCard>>(`/crm/payment-cards/${id}/archive`),
  getCardReconciliation: (id: string) =>
    api.get<ApiData<CrmCardReconciliation>>(`/crm/card-reconciliations/${id}`),
  syncCardReconciliation: (id: string) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/sync`,
    ),
  autoMatchCardReconciliation: (id: string) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/auto-match`,
    ),
  addCardReconciliationCharge: (
    id: string,
    body: { exceptionDate: string; merchant: string; amount: number },
  ) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/charges`,
      body,
    ),
  finishCardReconciliation: (id: string, body?: { force?: boolean }) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/finish`,
      body ?? {},
    ),
  requestCardExceptionReceipt: (id: string, exceptionId: string) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/exceptions/${exceptionId}/request-receipt`,
    ),
  waiveCardException: (
    id: string,
    exceptionId: string,
    body: { reason: string },
  ) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/exceptions/${exceptionId}/waive`,
      body,
    ),
  linkCardExceptionExpense: (
    id: string,
    exceptionId: string,
    body: { expenseId: string },
  ) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/exceptions/${exceptionId}/link-expense`,
      body,
    ),
  markCardExceptionPersonal: (id: string, exceptionId: string) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/exceptions/${exceptionId}/mark-personal`,
    ),
  disputeCardException: (id: string, exceptionId: string) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/exceptions/${exceptionId}/dispute`,
    ),
  deleteCardException: (id: string, exceptionId: string) =>
    api.post<ApiData<CrmCardReconciliation>>(
      `/crm/card-reconciliations/${id}/exceptions/${exceptionId}/delete`,
    ),

  // ── Quotes ───────────────────────────────────────────────────────────────
  listQuotes: (params?: CrmListParams) =>
    api.get<ApiList<CrmQuote>>(`/crm/quotes${q(params)}`),
  quoteFilters: (params?: CrmListParams) => api.get<ApiData<CrmQuoteFilters>>(`/crm/quotes/filters${q(params)}`),
  getQuote: (id: string) => api.get<ApiData<CrmQuote>>(`/crm/quotes/${id}`),
  getQuoteOverview: (id: string) =>
    api
      .get<ApiData<CrmQuoteOverview>>(`/crm/quotes/${id}/overview`)
      .then(whole<CrmQuoteOverview>({ workOrders: [], possibleJobs: [], cancelledJobs: [], customerJobs: {}, otherQuotes: [], contactMatches: [], activities: [], tasks: [], attachments: [] })),
  createQuote: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmQuote>>("/crm/quotes", body),
  updateQuote: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmQuote>>(`/crm/quotes/${id}`, body),
  sendQuote: (
    id: string,
    body?: {
      to?: string;
      subject?: string;
      message?: string;
      schedule?: "now" | "later";
      scheduledAt?: string;
      attachmentIds?: string[];
      attachPdf?: boolean;
      /** For the office: the quote is not marked sent. */
      copyOnly?: boolean;
    },
  ) => api.post<ApiData<CrmQuote>>(`/crm/quotes/${id}/send`, body ?? {}),
  cancelQuoteSchedule: (id: string) => api.post<ApiData<CrmQuote>>(`/crm/quotes/${id}/cancel-schedule`),
  sendDueQuotes: () =>
    api.post<
      ApiData<{
        processed: number;
        results: { id: string; ok: boolean; error?: string }[];
      }>
    >("/crm/quotes/send-due"),
  approvePricingRule: (id: string) =>
    api.post<ApiData<CrmPricingRule>>(`/crm/pricing-rules/${id}/approve`),
  requestRequirementEvidence: (id: string) =>
    api.post<
      ApiData<{ emailed?: boolean; to?: string } & Record<string, unknown>>
    >(`/crm/requirements/${id}/request`),
  listQuoteVersions: (id: string) =>
    api.get<
      ApiData<{
        quoteId: string;
        quoteNumber: string;
        customer: string;
        currentRevision: number;
        versions: {
          id: string;
          revision: number;
          label: string;
          badge: "CURRENT" | "SUPERSEDED" | "DRAFT";
          amount: number;
          sentAt?: string | null;
          createdAt: string;
          author: string;
          status: string;
          isCurrent?: boolean;
        }[];
      }>
    >(`/crm/quotes/${id}/versions`),
  compareQuoteVersions: (
    id: string,
    params?: { left?: number; right?: number },
  ) =>
    api.get<
      ApiData<{
        quoteId: string;
        quoteNumber: string;
        left: { revision: number; label: string; date: string };
        right: {
          revision: number;
          label: string;
          date: string;
          isCurrent?: boolean;
        };
        rows: {
          field: string;
          left: string | null;
          right: string | null;
          change: "same" | "changed" | "added" | "removed";
        }[];
      }>
    >(
      `/crm/quotes/${id}/versions/compare${q({
        left: params?.left,
        right: params?.right,
      })}`,
    ),
  listQuoteAttachments: (quoteId: string) =>
    api.get<ApiData<CrmQuoteAttachment[]>>(
      `/crm/quotes/${quoteId}/attachments`,
    ),
  uploadQuoteAttachment: (
    quoteId: string,
    body: { fileName: string; mimeType?: string; contentBase64: string },
  ) =>
    api.post<ApiData<CrmQuoteAttachment>>(
      `/crm/quotes/${quoteId}/attachments`,
      body,
    ),
  deleteQuoteAttachment: (quoteId: string, attachmentId: string) =>
    api.delete<ApiData<{ deleted: boolean }> | void>(
      `/crm/quotes/${quoteId}/attachments/${attachmentId}`,
    ),
  quoteConvertEligibility: (id: string) =>
    api.get<ApiData<CrmQuoteConvertEligibility>>(
      `/crm/quotes/${id}/convert-eligibility`,
    ),
  /** The customer's jobs this quote may have become; without a search only those that match by item and price. */
  getQuoteJobChoices: (id: string, search: CrmLinkSearch) => api.get<ApiData<CrmLinkChoices>>(`/crm/quotes/${id}/job-choices${q(search)}`),
  /** The other way round: the customer's quotes for a job. */
  getWorkOrderQuoteChoices: (workOrderId: string, search: CrmLinkSearch) => api.get<ApiData<CrmLinkChoices>>(`/crm/quotes/for-work-order/${workOrderId}${q(search)}`),
  linkQuoteJob: (id: string, workOrderId: string) => api.post<ApiData<{ quoteNumber: string; code: string }>>(`/crm/quotes/${id}/work-orders/${workOrderId}`),
  unlinkQuoteJob: (id: string, workOrderId: string, reason: string) =>
    api.post<ApiData<{ quoteNumber: string; code: string; quoteOpen: boolean }>>(`/crm/quotes/${id}/work-orders/${workOrderId}/unlink`, { reason }),
  /** Jobs linked, unlinked and made, newest first. */
  /** What was added, changed and archived on a customer, contact or site, newest first. */
  getAccountHistory: (type: "CUSTOMER" | "CONTACT" | "LOCATION", id: string) => api.get<ApiList<CrmRecordEvent>>(`/history/${type}/${id}?pageSize=100`),
  getQuoteHistory: (id: string) => api.get<ApiList<CrmRecordEvent>>(`/history/QUOTE/${id}?pageSize=100`),
  duplicateQuote: (id: string) =>
    api.post<ApiData<CrmQuote>>(`/crm/quotes/${id}/duplicate`),
  markQuoteWon: (id: string) =>
    api.post<ApiData<CrmQuote>>(`/crm/quotes/${id}/mark-won`),
  markQuoteLost: (id: string) =>
    api.post<ApiData<CrmQuote>>(`/crm/quotes/${id}/mark-lost`),
  archiveQuote: (id: string) =>
    api.post<ApiData<CrmQuote>>(`/crm/quotes/${id}/archive`),
  bulkArchiveQuotes: (ids: string[]) =>
    api.post<ApiData<{ updated: number }>>("/crm/quotes/bulk/archive", { ids }),
  exportQuotes: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/quotes/export${q(params)}`,
    ),

  // ── Work orders ──────────────────────────────────────────────────────────
  createWorkOrder: (body: Record<string, unknown>) =>
    api.post<ApiData<CrmWorkOrder>>("/crm/work-orders", body),
  listWorkOrders: (params?: CrmListParams) =>
    api.get<ApiList<CrmOpsWorkOrderRow>>(`/crm/work-orders${q(params)}`),
  workOrdersKpi: () =>
    api.get<
      ApiData<{
        open: number;
        inProgress: number;
        pending: number;
        completed7d: number;
        startingToday: number;
      }>
    >("/crm/work-orders/kpi"),
  /** The list's figures and filter choices for the same filters as listWorkOrders. */
  workOrderFilters: (params?: CrmListParams) => api.get<ApiData<CrmWorkOrderFilters>>(`/crm/work-orders/filters${q(params)}`),
  workOrderFormOptions: () =>
    api.get<ApiData<CrmWorkOrderFormOptions>>("/crm/work-orders/form-options"),
  /** Create form pickers searched on the server: up to 25 matches for q, or the one record id. */
  workOrderFormSearch: (params: {
    kind: "customer" | "location" | "contact" | "quote" | "technician";
    q?: string;
    id?: string;
    customerId?: string;
  }) =>
    api.get<ApiData<CrmWorkOrderPickerOption[]>>(`/crm/work-orders/form-options/search${q(params)}`),
  getWorkOrder: (id: string) =>
    api.get<ApiData<CrmWorkOrder>>(`/crm/work-orders/${id}`),
  getWorkOrderPacket: (id: string) =>
    api.get<ApiData<CrmJobPacket>>(`/crm/work-orders/${id}/packet`).then(
      whole<CrmJobPacket>({
        po: {}, crew: [], timeEntries: [], forms: [], formsNeeded: [], missingForms: [], charges: { documents: [] }, vendorPos: [], openItems: [], customer: {}, lifecycle: [], tags: [],
        jobInfo: {}, complianceForms: [], photos: {}, signatures: {}, gpsTrail: {}, timeSummary: { rows: [] }, salesTickets: [], technicians: [], billing: {},
        hoursByPayCycle: { cycles: [] }, audit: [],
      }),
    ),
  /** The equipment the rules ask for on the job, against its trucks and the equipment on it. */
  getWorkOrderEquipmentReadiness: (id: string) =>
    api.get<ApiData<CrmJobEquipmentReadiness>>(`/crm/work-orders/${id}/equipment-readiness`),
  /** What the job page's Overview shows besides the packet. */
  getWorkOrderOverview: (id: string) =>
    api.get<ApiData<CrmJobOverview>>(`/crm/work-orders/${id}/overview`).then(whole<CrmJobOverview>({ work: [], notes: [], contact: {}, roles: {}, assets: [] })),
  /** Who changed the job, when and why, newest first. */
  getWorkOrderHistory: (id: string) =>
    api.get<ApiList<CrmRecordEvent>>(`/history/WORK_ORDER/${id}?pageSize=100`),
  getWorkOrderHoursByPayCycle: (id: string) =>
    api.get<ApiData<CrmHoursByPayCycle>>(
      `/crm/work-orders/${id}/hours-by-pay-cycle`,
    ),
  /** What "Edit work order" starts from. */
  getWorkOrderEdit: (id: string) => api.get<ApiData<CrmWorkOrderEdit>>(`/crm/work-orders/${id}/edit`),
  /** What saving this edit would say; nothing is saved. */
  checkWorkOrderEdit: (id: string, body: Record<string, unknown>) => api.post<ApiData<CrmWorkOrderEditCheck>>(`/crm/work-orders/${id}/check-edit`, body),
  updateWorkOrder: (id: string, body: Record<string, unknown>) =>
    api.patch<ApiData<CrmWorkOrder>>(`/crm/work-orders/${id}`, body),
  /** A held job goes back to the step it was at. `expectedStatus`: refused if someone changed the job meanwhile. */
  releaseWorkOrder: (id: string, body: { note?: string; expectedStatus?: string; overrideReason?: string } = {}) =>
    api.post<ApiData<{ ok: boolean; id: string; code: string; status: string }>>(`/crm/work-orders/${id}/release`, body),
  /** Lets this one job start without its before-work forms. */
  allowWorkOrderStart: (id: string, reason: string) => api.post<ApiData<{ ok: boolean }>>(`/crm/work-orders/${id}/allow-start`, { reason }),
  /** Refused, in the fleet's words, when the item can't go out. `warnings`: what is wrong with one that can. */
  addWorkOrderEquipment: (id: string, assetCode: string) => api.post<ApiData<{ ok: boolean; assetCode: string; warnings: string[] }>>(`/crm/work-orders/${id}/equipment`, { assetCode }),
  removeWorkOrderEquipment: (id: string, assetCode: string) => api.delete<ApiData<{ ok: boolean }>>(`/crm/work-orders/${id}/equipment/${encodeURIComponent(assetCode)}`),
  holdWorkOrder: (
    id: string,
    body: { reason: string; note?: string; expectedStatus?: string },
  ) =>
    api.post<
      ApiData<{
        ok: boolean;
        id: string;
        code: string;
        reason: string;
        note?: string | null;
        status?: string;
        message: string;
        banner: string;
        cancelled?: boolean;
      }>
    >(`/crm/work-orders/${id}/hold`, body),
  cancelWorkOrder: (
    id: string,
    body: {
      reason: string;
      timeHandling?: "KEEP_BILLABLE" | "KEEP_NON_BILLABLE";
      poActions?: Record<string, "KEEP" | "CANCEL">;
      notifyTechnicians?: boolean;
      note?: string;
    },
  ) =>
    api.post<
      ApiData<{
        ok: boolean;
        blocked?: boolean;
        id: string;
        code: string;
        reason?: string;
        cancelled?: boolean;
        technicianCount?: number;
        salesTicketId?: string | null;
        salesTicketCode?: string | null;
        message: string;
        banner: string;
      }>
    >(`/crm/work-orders/${id}/cancel`, body),
  getWorkOrderCancelPreview: (id: string) =>
    api.get<ApiData<WorkOrderCancelPreview>>(
      `/crm/work-orders/${id}/cancel-preview`,
    ),
  getWorkOrderPoStatus: (id: string) =>
    api.get<ApiData<WorkOrderPoStatus>>(`/crm/work-orders/${id}/po-status`),
  requestWorkOrderPo: (
    id: string,
    body: {
      to: string;
      cc?: string;
      subject: string;
      message?: string;
      neededBy?: string;
    },
  ) =>
    api.post<
      ApiData<{
        ok: boolean;
        id: string;
        /** False: the email did not go out; `message` says why. */
        emailed: boolean;
        code: string;
        to: string;
        cc: string | null;
        subject: string;
        neededBy: string | null;
        requestedLabel: string;
        reminderLabel: string | null;
        banner: string;
        message: string;
      }>
    >(`/crm/work-orders/${id}/request-po`, body),
  markWorkOrderPoReceived: (id: string) =>
    api.post<ApiData<WorkOrderPoStatus>>(
      `/crm/work-orders/${id}/mark-po-received`,
      {},
    ),
  attachWorkOrderPo: (
    id: string,
    body?: { poNumber?: string; fileName?: string; poDate?: string; fileUrl?: string },
  ) =>
    api.post<
      ApiData<WorkOrderPoStatus & { attached?: boolean; fileName?: string; message?: string }>
    >(`/crm/work-orders/${id}/attach-po`, body ?? {}),
  exportJobPacket: (
    id: string,
    body: { include?: string[]; watermark?: "NONE" | "DRAFT" | "FINAL" },
  ) =>
    api.post<ApiData<CrmJobPacketExport>>(
      `/crm/work-orders/${id}/export-packet`,
      body,
    ),
  requestWorkOrderDocument: (
    id: string,
    body: { documentName: string; description?: string },
  ) =>
    api.post<
      ApiData<{
        id: string;
        documentName: string;
        description: string;
        status: string;
        message: string;
      }>
    >(`/crm/work-orders/${id}/request-document`, body),

  // ── Dashboard extras ─────────────────────────────────────────────────────
  dashboardNotifications: () =>
    api.get<
      ApiData<{
        items: { id: string; title: string; href: string }[];
        count: number;
      }>
    >("/crm/dashboard/notifications"),

  // ── NetSuite ID of a customer ────────────────────────────────────────────
  // Nothing here talks to NetSuite: there is no connection. The ID is only kept in this app.
  /** `preview` only counts the matches, so the page can confirm the number before writing. */
  autoMatchNetSuiteCustomers: (preview = false) =>
    api.post<ApiData<{ matched: number; remaining: number }>>(
      `/crm/netsuite-customer-mapping/auto-match${preview ? "?preview=true" : ""}`,
    ),
  mapNetSuiteCustomer: (id: string, netsuiteId: string) =>
    api.patch<ApiData<{ id: string; netsuiteId: string | null }>>(
      `/crm/netsuite-customer-mapping/${id}/map`,
      { netsuiteId },
    ),
  unmapNetSuiteCustomer: (id: string) =>
    api.post<ApiData<{ id: string; netsuiteId: string | null }>>(
      `/crm/netsuite-customer-mapping/${id}/unmap`,
    ),

  // ── Price list ───────────────────────────────────────────────────────────
  listPriceList: (params?: CrmListParams) =>
    api.get<ApiData<ApiList<CrmPriceItem>["data"] & { figures: CrmPriceListFigures }>>(`/crm/price-list${q(params)}`),
  exportPriceList: (params?: CrmListParams) =>
    api.get<ApiData<{ csv?: string; pdf?: string; xlsx?: string; filename: string }>>(
      `/crm/price-list/export${q(params)}`,
    ),
  getPriceItem: (id: string) => api.get<ApiData<CrmPriceItemDetail>>(`/crm/price-list/${id}`),
  getPriceItemHistory: (id: string) => api.get<ApiList<CrmRecordEvent>>(`/history/PRICE_ITEM/${id}?pageSize=100`),
  createPriceItem: (body: CrmPriceItemBody) => api.post<ApiData<CrmPriceItemDetail>>("/crm/price-list", body),
  updatePriceItem: (id: string, body: CrmPriceItemBody) => api.patch<ApiData<CrmPriceItemDetail>>(`/crm/price-list/${id}`, body),
  archivePriceItem: (id: string) => api.post<ApiData<{ id: string }>>(`/crm/price-list/${id}/archive`),
  autoMatchPriceList: (preview = false) =>
    api.post<ApiData<{ matched: number; remaining: number }>>(`/crm/price-list/auto-match${preview ? "?preview=true" : ""}`),

  // ── Saved views ──────────────────────────────────────────────────────────
  listSavedViews: (scope: string) =>
    api.get<ApiData<CrmSavedView[]>>(
      `/crm/saved-views${q({ scope })}`,
    ),
  createSavedView: (body: {
    name: string;
    scope: string;
    payload: unknown;
    isDefault?: boolean;
  }) => api.post<ApiData<CrmSavedView>>("/crm/saved-views", body),
  deleteSavedView: (id: string) =>
    api.delete<ApiData<{ deleted: boolean }> | void>(`/crm/saved-views/${id}`),

  // ── Lookups ──────────────────────────────────────────────────────────────
  lookups: () => api.get<ApiData<CrmLookupMap>>("/crm/lookups"),
  lookupCustomers: (search?: string) =>
    api.get<ApiData<{ id: string; name: string; code: string }[]>>(
      `/crm/lookups/customers${q({ q: search })}`,
    ),
  lookupLocations: (search?: string, customerId?: string) =>
    api.get<
      ApiData<
        {
          id: string;
          name: string;
          code: string;
          customerId: string;
          county?: string | null;
          state?: string | null;
          siteType?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          geofenceRadius?: string | null;
        }[]
      >
    >(`/crm/lookups/locations${q({ q: search, customerId })}`),
  lookupRepNames: () => api.get<ApiData<string[]>>("/crm/lookups/rep-names"),
  lookupReps: () =>
    api.get<
      ApiData<{
        id: string;
        firstName: string | null;
        lastName: string | null;
        email: string | null;
        role: string;
      }[]>
    >("/crm/lookups/reps"),
};

export type CrmLookupOption = { value: string; label: string };
export type CrmLookupMap = Record<string, CrmLookupOption[]>;

export type CrmUserRef = {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
};

export type CrmCustomer = {
  id: string;
  code: string;
  name: string;
  status: string;
  industry?: string | null;
  phone?: string | null;
  email?: string | null;
  customerType?: string | null;
  source?: string | null;
  accountNotes?: string | null;
  logoUrl?: string | null;
  parentCompanyId?: string | null;
  openJobs?: number;
  msaExpiry?: string | null;
  lastActivityAt?: string | null;
  createdAt: string;
  assignedRep?: CrmUserRef | null;
  /** A rep with no login (handoff v8.7); assignedRep wins when set. */
  accountOwnerName?: string | null;
  parentCompany?: { id: string; name: string; code?: string } | null;
  _count?: { contacts?: number; locations?: number };
};

/** List endpoint includes slim nested previews for table columns. */
export type CrmCustomerListItem = CrmCustomer & {
  netsuiteId?: string | null;
  figures?: CrmCustomerFigures | null;
  contacts?: { id: string; fullName: string; isPrimary?: boolean }[];
  locations?: { id: string; name: string; code?: string }[];
  requirements?: {
    id: string;
    name: string;
    status: string;
    enforcementLevel?: string;
  }[];
  routeRules?: {
    id: string;
    gpsRequired?: boolean;
    geofenceRadius?: string | null;
    status?: string;
    routeLabel?: string | null;
  }[];
};

export type CrmCustomerDocument = {
  id: string;
  name: string;
  kind?: string | null;
  url?: string | null;
  expiresAt?: string | null;
};

export type CrmCustomerDetail = CrmCustomer & {
  legalEntityName?: string | null;
  website?: string | null;
  billingAddress?: string | null;
  mailingAddress?: string | null;
  paymentTerms?: string | null;
  creditLimit?: string | number | null;
  taxExempt?: boolean;
  taxId?: string | null;
  pricingTier?: string | null;
  netsuiteId?: string | null;
  /** What the last try to send this customer to NetSuite ran into. */
  netsuiteSyncError?: string | null;
  isnId?: string | null;
  veriforceId?: string | null;
  msaOnFile?: boolean;
  coiExpiry?: string | null;
  w9OnFile?: string | null;
  clockInRadius?: string | null;
  minBillableBlock?: string | null;
  autoFlagNoShow?: string | null;
  requiresPo?: boolean;
  defaultRequiredForms?: string | null;
  contacts?: CrmContact[];
  documents?: CrmCustomerDocument[];
};

/** What the client's NetSuite customer list says the customer owes. Below zero is a credit; the list has no date. */
export type CrmReceivable = {
  balance: number;
  overdue: number;
  daysOverdue: number;
  terms: string | null;
  creditLimit: number | null;
  creditHold: boolean;
  unbilledOrders: number;
  firstSale: string | null;
};

export type CrmBilledYear = {
  year: number;
  jobs: number;
  /** On sales tickets; `other` is on cash sales, field tickets and PO requests. */
  invoiced: number;
  other: number;
  billed: number;
  /** On app tickets not approved yet. */
  waiting: number;
};

/** The customer page's header and Overview; the other tabs load their own lists. */
export type CrmCustomerOverview = Omit<CrmCustomerDetail, "contacts"> & {
  /** From the client's files, not made in the app. */
  imported: boolean;
  counts: {
    jobs: number;
    /** JSAs and permits filed on this customer's jobs. */
    forms: number;
    openJobs: number;
    quotes: number;
    tickets: number;
    contacts: number;
    locations: number;
    equipment: number;
    activities: number;
    tasks: number;
    pricingRules: number;
    formRules: number;
    routeRules: number;
    requirements: number;
    expenses: number;
    history: number;
  };
  firstJobAt: string | null;
  lastJob: { id: string; code: string; serviceDate: string } | null;
  jobsOnHold: Array<{ id: string; code: string }>;
  overdueTasks: number;
  callContacts: CrmContact[];
  /** Last worked at first. */
  sites: Array<{ id: string; name: string; county: string | null; state: string | null; lastJobAt: string | null }>;
  billed: CrmBilledYear[];
  /** `heldBy`: another customer with the same NetSuite id carries the balance, so it is counted once. */
  receivable: { heldBy: { id: string; name: string } | null; figures: CrmReceivable | null } | null;
  /** Previous / next customer by name. */
  neighbors: { prevId: string | null; nextId: string | null; position: number; total: number };
};

/** One billed job: its tickets and other documents, each with its lines. */
export type CrmCustomerTicket = {
  id: string;
  jobDate: string;
  /** Null for a client ticket with no work order behind it. */
  job: { id: string; code: string } | null;
  site: { id: string; name: string } | null;
  documents: BillDocument[];
};

export type CrmCustomerRules = {
  pricingRules: CrmPricingRule[];
  formRules: CrmFormRule[];
  routeRules: CrmRouteRule[];
};

export type CrmContact = {
  id: string;
  code: string;
  fullName: string;
  roleTitle?: string | null;
  email?: string | null;
  mobile?: string | null;
  officePhone?: string | null;
  preferredMethod?: string | null;
  isPrimary?: boolean;
  notes?: string | null;
  linkedFromScan?: string | null;
  photoUrl?: string | null;
  linkedIn?: string | null;
  timeZone?: string | null;
  doNotContact?: boolean;
  howWeMet?: string | null;
  status: string;
  locationLabel?: string | null;
  lastActivityAt?: string | null;
  createdAt: string;
  primaryCustomerId?: string | null;
  primaryCustomer?: {
    id: string;
    name: string;
    code?: string;
    openJobs?: number;
  } | null;
  assignedRepId?: string | null;
  assignedRep?: CrmUserRef | null;
  customers?: {
    customerId?: string;
    isPrimary?: boolean;
    roleAtCustomer?: string | null;
    customer?: { id: string; name: string; code?: string; openJobs?: number };
  }[];
  /** Lists and the overview: from the client's files, not made in the app. */
  imported?: boolean;
};

/** The contact page's header and Overview; the other tabs load their own lists. */
export type CrmContactOverview = CrmContact & {
  counts: { jobs: number; quotes: number; activities: number; history: number };
  /** Of the jobs on the Work orders tab. */
  billed: { total: number; jobs: number };
  /** Of the quotes on the Quotes tab. */
  quoted: number;
  lastJob: { id: string; code: string; serviceDate: string } | null;
  nextJob: { id: string; code: string; serviceDate: string } | null;
  latestJobs: CrmWorkOrder[];
  latestActivities: CrmSalesActivity[];
  nextFollowUp: { id: string; type: string; subject: string | null; followUpAt: string } | null;
  /** Previous / next contact by name. */
  neighbors: { prevId: string | null; nextId: string | null; position: number; total: number };
};

/** `all`: the rows with every filter but the figures on top. */
export type CrmContactFilters = { all: number; choices: Record<"customerId" | "assignedRepId" | "isPrimary" | "hasPhone" | "hasEmail", CrmChoice[]> };
export type CrmLocationFilters = { all: number; choices: Record<"customerId" | "state" | "county" | "gps" | "workOrders", CrmChoice[]> };

export type CrmLocation = {
  id: string;
  code: string;
  name: string;
  wellPadNumber?: string | null;
  apiNumber?: string | null;
  county?: string | null;
  state?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  siteType?: string | null;
  status: string;
  accessNotes?: string | null;
  siteContact?: string | null;
  siteContactId?: string | null;
  geofenceRadius?: string | null;
  geofenceOverride?: boolean;
  gpsRequired?: boolean;
  nearestHospital?: string | null;
  hospitalPhone?: string | null;
  hospitalAddress?: string | null;
  hospitalDriveTime?: string | null;
  fireEmergency?: string | null;
  fireNonEmergency?: string | null;
  policeEmergency?: string | null;
  policeNonEmergency?: string | null;
  emsEmergency?: string | null;
  /** Per kind: where each imported number came from; label "verify" = unconfirmed. */
  emergencySource?: Record<
    string,
    { value?: string | null; source?: string | null; detail?: unknown; label?: string | null }
  > | null;
  ambulance?: string | null;
  musterPoint?: string | null;
  sitePhotos?: unknown;
  evacuationMapUrl?: string | null;
  /** Work orders at the site, on lists. */
  jobs?: number;
  imported?: boolean;
  city?: string | null;
  customerId: string;
  customer?: { id: string; name: string; code?: string; clockInRadius?: string | null } | null;
  createdAt: string;
  updatedAt?: string;
  lastVisitedAt?: string | null;
  /** The client's last job date at the site (YYYY-MM-DD, locations seed), shown when no work order visited it. */
  clientLastJobDate?: string | null;
};

/** The site page's header and Overview; the other tabs load their own lists. */
export type CrmLocationOverview = CrmLocation & {
  siteContactRef: { id: string; fullName: string; mobile: string | null; officePhone: string | null; email: string | null; archivedAt: string | null } | null;
  counts: {
    jobs: number;
    openJobs: number;
    /** JSAs and permits filed on this site's jobs. */
    forms: number;
    /** Quotes that became a job at this site; `customerQuotes`: all of its customer's. */
    quotes: number;
    customerQuotes: number;
    activities: number;
    /** Route rules of the site and its customer's for all sites. */
    rules: number;
    history: number;
  };
  billed: { total: number; jobs: number };
  nextJob: { id: string; code: string; serviceDate: string } | null;
  latestJobs: CrmWorkOrder[];
  latestActivities: CrmSalesActivity[];
  /** What applies when somebody clocks in here, as the phone reads it. */
  clockIn: {
    ft: number;
    source: "SITE_RULE" | "SITE" | "CUSTOMER_RULE" | "CUSTOMER" | "DEFAULT";
    /** The route rule of the site, else the one for all sites of its customer. */
    rule: { id: string; code: string; routeLabel: string | null; locationId: string | null; gpsRequired: boolean; clockInWindow: string | null; routeFrom: string | null; expectedTravelTime: string | null } | null;
  };
  /** Of the last 30 days. */
  gpsFlags: Array<{ id: string; flaggedAt: string; flagType: string }>;
  /** Previous / next site by customer, then name. */
  neighbors: { prevId: string | null; nextId: string | null; position: number; total: number };
};

export type CrmMapPin = {
  id: string;
  name: string;
  status: string;
  latitude: number | null;
  longitude: number | null;
  customer: { id: string; name: string } | null;
  jobs: number;
};

export type CrmPricingRule = {
  id: string;
  code: string;
  serviceItem: string;
  rateType?: string | null;
  rate: string | number;
  unit?: string | null;
  minimumCharge?: string | number | null;
  overtimeMultiplier?: string | null;
  overtimeThreshold?: string | null;
  halfDayRate?: string | number | null;
  minimumQuantity?: string | number | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  notes?: string | null;
  netsuiteItem?: string | null;
  appliesTo?: string | null;
  appliesToWells?: unknown;
  approvalStatus?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  status: string;
  customerId: string;
  customer?: { id: string; name: string } | null;
  ownerId?: string | null;
  owner?: CrmUserRef | null;
  createdAt: string;
  /** On the list only: the item on the price list, and its list price. */
  itemId?: string | null;
  listPrice?: string | number | null;
};

export type CrmRequirement = {
  id: string;
  code: string;
  name: string;
  requirementType?: string | null;
  source?: string | null;
  issuingBody?: string | null;
  minimumGrade?: string | null;
  appliesTo?: string | null;
  appliesToRoles?: string[] | null;
  enforcementLevel?: string;
  evidenceRequired?: boolean;
  evidenceType?: string | null;
  evidenceUrl?: string | null;
  verificationMethod?: string | null;
  overrideRoles?: string[] | null;
  requireOverrideReason?: boolean;
  rolloutMode?: string | null;
  effectiveFrom?: string | null;
  renewalLeadDays?: number | null;
  validityPeriod?: string | null;
  autoCheckable?: boolean;
  renewalPeriod?: string | null;
  notes?: string | null;
  dueDate?: string | null;
  reviewCycle?: string | null;
  docsRequired?: boolean;
  status: string;
  customerId: string;
  customer?: { id: string; name: string; email?: string | null } | null;
  owner?: CrmUserRef | null;
  createdAt: string;
};

/** A required-form rule. `customer` and `jobType` null: all of them. */
export type CrmFormRule = {
  id: string;
  code: string;
  customer: { id: string; name: string } | null;
  jobType: string | null;
  /** `live`: technicians can open it. */
  form: { id: string; title: string; live: boolean } | null;
  formName: string | null;
  stage: "BEFORE_WORK" | "BEFORE_CLOSEOUT";
  on: boolean;
  updatedAt: string;
};
export type CrmFormRuleBody = { customerId: string | null; jobType: string | null; formId: string; stage: CrmFormRule["stage"]; on: boolean };
/** A form a job needs. `submissionId` opens the filing; null when there is none in the app. */
export type CrmRequiredForm = {
  formId: string | null;
  name: string;
  stage: CrmFormRule["stage"];
  state: "NOT_FILED" | "FILED" | "RETURNED" | "APPROVED";
  submissionId: string | null;
};
export type CrmFormRuleTest = {
  job: { id: string; code: string; customer: string; jobType: string | null; /** The client's own job: no rule asks anything of it. */ imported: boolean } | null;
  forms: Array<CrmRequiredForm & { rules: Array<{ id: string; customer: string | null; jobType: string | null }> }>;
};
export type CrmFormRuleOptions = { forms: Array<{ id: string; title: string }>; jobTypes: string[] };

export type CrmRouteRule = {
  id: string;
  code: string;
  geofenceRadius?: string | null;
  geofenceIsOverride?: boolean;
  gpsRequired?: boolean;
  clockInWindow?: string | null;
  clockInBeforeMin?: number | null;
  clockInAfterMin?: number | null;
  routeFrom?: string | null;
  originType?: string | null;
  originLocationId?: string | null;
  preferredRoute?: string | null;
  expectedTravelTime?: string | null;
  travelTimeAuto?: boolean;
  mileageRateOverride?: string | null;
  mileageRateIsOverride?: boolean;
  gpsAccuracyMeters?: string | null;
  gpsAccuracyIsOverride?: boolean;
  gpsUnavailableBehavior?: string | null;
  routeLabel?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  status: string;
  customerId: string;
  locationId?: string | null;
  customer?: { id: string; name: string } | null;
  location?: {
    id: string;
    name: string;
    city?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    openJobs?: number;
  } | null;
  originLocation?: {
    id: string;
    name: string;
    latitude?: number | null;
    longitude?: number | null;
    city?: string | null;
  } | null;
  owner?: CrmUserRef | null;
  createdAt: string;
};

export type CrmEodReport = {
  id: string;
  reportCode: string;
  reportDate: string;
  submittedAt?: string | null;
  activitiesCount?: number;
  callsCount?: number;
  callsDetail?: string | null;
  visitsCount?: number;
  visitsDetail?: string | null;
  meetingsCount?: number;
  meetingsNote?: string | null;
  quotesNote?: string | null;
  pipelineNote?: string | null;
  notes?: string | null;
  status: string;
  pipelineValue?: string | number | null;
  quotesSent?: number;
  closedToday?: string | number | null;
  nextDayPlan?: string | null;
  rep?: CrmUserRef | null;
  /** Handoff rep name when no app user is linked. */
  repName?: string | null;
  /** customerName: as typed on the client's form; customerId when exactly one active customer has that name. */
  activityLines?: { id: string; summary: string; customerName?: string | null; customerId?: string | null }[];
  /** Detail only: the rest of the client's form (workday, miles, expenses, open WOs…), as label/value rows. */
  formDetails?: { label: string; value: string }[];
  createdAt: string;
};

export type CrmSalesActivity = {
  id: string;
  activityCode: string;
  type: string;
  subject?: string | null;
  outcome?: string | null;
  duration?: string | null;
  notes?: string | null;
  nextAction?: string | null;
  followUpAt?: string | null;
  createFollowUpTask?: boolean;
  logExpense?: boolean;
  attendees?: { id: string; label: string; kind?: string }[] | null;
  /** Written by the app (a quote became a job, a reminder was sent), not by a rep. */
  automatic?: boolean;
  status: string;
  activityAt: string;
  customer?: { id: string; name: string; code?: string } | null;
  contact?: { id: string; fullName: string; roleTitle?: string | null; email?: string | null; mobile?: string | null; officePhone?: string | null } | null;
  /** From the client's call logs, not made in the app. */
  clientRecord?: boolean;
  /** Imported activities: "TEXT", "LINKEDIN": more exact than the type. */
  sourceChannel?: string | null;
  /** Imported activities: the contact name typed on the form, when there is no contact record. */
  sourceContact?: string | null;
  /** Imported activities: the contact phone / email typed on the form, when there is no contact record. */
  sourcePhone?: string | null;
  sourceEmail?: string | null;
  /** Imported activities: the company / location typed on the form, when there is no linked record. */
  sourceCustomer?: string | null;
  sourceLocation?: string | null;
  location?: {
    id: string;
    name: string;
    code?: string;
    city?: string | null;
    state?: string | null;
  } | null;
  locationId?: string | null;
  rep?: CrmUserRef | null;
  repName?: string | null;
  linkedQuoteId?: string | null;
  linkedQuote?: {
    id: string;
    quoteNumber: string;
    amount?: number | string | null;
    status?: string | null;
    revision?: number | null;
    notes?: string | null;
    terms?: string | null;
  } | null;
  expenses?: {
    id: string;
    code: string;
    merchant: string;
    amount: number | string;
    status: string;
    expenseDate: string;
    category?: string | null;
  }[];
  tasks?: CrmTask[];
  customerId?: string | null;
  contactId?: string | null;
  repId?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type CrmTask = {
  id: string;
  code: string;
  title: string;
  taskType: string;
  priority: string;
  status: string;
  displayStatus?: string;
  dueAt?: string | null;
  reminder?: string | null;
  notes?: string | null;
  relatedLabel?: string | null;
  attachmentUrl?: string | null;
  attachmentFileName?: string | null;
  salesActivityId?: string | null;
  customerId?: string | null;
  quoteId?: string | null;
  assigneeId?: string | null;
  assignee?: CrmUserRef | null;
  createdBy?: CrmUserRef | null;
  customer?: { id: string; name: string; code?: string } | null;
  quote?: {
    id: string;
    quoteNumber: string;
    status?: string | null;
    revision?: number | null;
  } | null;
  salesActivity?: {
    id: string;
    activityCode: string;
    subject?: string | null;
    type?: string;
    activityAt?: string | null;
  } | null;
  createdAt?: string;
  updatedAt?: string;
};

/** Another activity, on the page of one: with the same company, or by the same rep that day. */
export type CrmActivityLine = {
  id: string;
  type: string;
  subject: string | null;
  outcome: string | null;
  notes: string | null;
  activityAt: string;
  company: string | null;
  contact: string | null;
  repName: string | null;
  channel: string | null;
};

export type CrmSalesActivityOverview = CrmSalesActivity & {
  /** The client's own call log; null for an activity made in the app. */
  callLog: {
    name: string | null;
    number: string | null;
    channel: string | null;
    potentialOf5: boolean;
    sheetNote: string | null;
    gps: { lat: number; lng: number } | null;
  } | null;
  /** `probable`: not linked on file, but the only customer with the name the rep typed. */
  account: {
    id: string;
    name: string;
    probable: boolean;
    jobs: number;
    lastJob: CrmJobRef | null;
    lastJobBefore: CrmJobRef | null;
    billed: number | null;
    receivable: CrmCustomerOverview["receivable"];
    quotesBefore: number;
    /** The customer's jobs from the day of the activity on, as the job list counts them. */
    jobsAfter: { total: number; until: string | null };
  } | null;
  /** The linked quote and the jobs made from it, then the customer's others from the day of the activity on, oldest first. */
  after: {
    linkedJobs: string[];
    quotes: { id: string; quoteNumber: string; amount: string | number; status: string; createdAt: string; subject: string | null }[];
    jobs: { total: number; first: CrmQuoteJob[] };
  };
  customersWithName: number;
  companyActivities: CrmActivityLine[];
  sameDay: CrmActivityLine[];
};

/** How the rep was in touch, and what a figure of the page opens; see sales-activity-list.ts in the API. */
export type CrmSalesWay = "VISIT" | "MEETING" | "CALL" | "EMAIL" | "LINKEDIN" | "TEXT" | "OTHER";
export type CrmSalesShow = "companies" | "potential" | "callBack" | "open";
type CrmWayCount = { way: CrmSalesWay; n: number };

export type CrmSalesFilters = {
  /** Activities with every filter but the figures on top. */
  all: number;
  ways: CrmWayCount[];
  shows: Record<CrmSalesShow, number>;
  choices: Record<"repId" | "nextAction", CrmChoice[]>;
  period: PeriodInfo;
};

export type CrmSalesActivitySummary = {
  total: number;
  ways: CrmWayCount[];
  byRep: { id: string; name: string; total: number; ways: CrmWayCount[]; companies: number; potential: number }[];
  /** What reps wrote as the next step, and how often nothing with that company is on file after it. */
  nextSteps: { next: string; total: number; open: number }[];
  callBack: {
    total: number;
    rows: {
      id: string;
      day: string;
      company: { name: string; customerId: string | null } | null;
      contact: string | null;
      rep: { name: string } | null;
      potential: number | null;
      next: string | null;
      notes: string | null;
    }[];
  };
  followUps: { id: string; activityCode: string; subject: string | null; customer: string | null; due: string; late: boolean }[];
  tasks: { id: string; title: string; customer: string | null; due: string | null; late: boolean }[];
};

/** `client`: from the client's card statements, never decided here. */
export type CrmExpenseState = "waiting" | "returned" | "approved" | "draft" | "client";

export type CrmExpense = {
  id: string;
  code: string;
  /** "2023-11-30": the day it was spent. */
  day: string;
  /** Empty when the client's statement names no vendor. */
  merchant: string;
  category: string | null;
  /** Without a card's last 4 digits, unless the reader is an admin. */
  paymentMethod: string | null;
  amount: number;
  state: CrmExpenseState;
  person: { id: string | null; name: string };
  clientRecord: boolean;
  /** The person signed in may change it. */
  canEdit: boolean;
  /** Who approved it or sent it back. `approvedAlone`: small, with a receipt. */
  decision: { action: "approved" | "approvedAlone" | "returned"; by: string; at: string; reason: string | null } | null;
  /** Client rows: the card statement form it came from. */
  statement: { pictures: number | null; from?: string | null; to?: string | null; form?: string | null } | null;
  /** `statement`: only as a picture on the client's statement form, which is not in the app. */
  receipt: "yes" | "statement" | "no";
  reimbursable: boolean;
  attendees: CrmExpenseAttendee[] | null;
  noReceipt: boolean;
  missingReceiptReason: string | null;
  receiptUrl: string | null;
  receiptFileName: string | null;
  receiptFileSizeBytes: number | null;
  receiptLat: number | null;
  receiptLng: number | null;
  receiptCapturedAt: string | null;
  notes: string | null;
  customer: { id: string; name: string; code: string } | null;
  location: { id: string; name: string } | null;
  workOrder: { id: string; code: string } | null;
  salesActivity: { id: string; activityCode: string; subject: string | null } | null;
  createdAt: string;
};
export type CrmExpenseAttendee = { id: string; label: string; kind?: string };

/** What a form sends. The server decides the status; `draft` keeps it from being handed in. */
export type CrmExpenseBody = {
  expenseDate: string;
  merchant: string;
  category: string;
  amount: number;
  draft: boolean;
  employeeId?: string;
  customerId?: string | null;
  locationId?: string | null;
  workOrderId?: string | null;
  salesActivityId?: string;
  paymentMethod?: string;
  reimbursable?: boolean;
  attendees?: CrmExpenseAttendee[];
  noReceipt?: boolean;
  missingReceiptReason?: string | null;
  receiptUrl?: string | null;
  receiptFileName?: string | null;
  receiptFileSizeBytes?: number | null;
  receiptCaptureMethod?: string;
  receiptCapturedAt?: string;
  receiptLat?: number;
  receiptLng?: number;
  notes?: string | null;
};

/** `value` is null for the rows that have none. */
export type CrmExpenseChoice = { value: string | null; label: string | null; n: number; amount: number };
export type CrmExpenseList = Paginated<CrmExpense> & {
  /** The money of every filtered row, not only this page. */
  totalAmount: number;
  period: PeriodInfo;
  choices: Record<"person" | "category" | "state" | "receipt", CrmExpenseChoice[]>;
  customer: { id: string; name: string } | null;
  job: { id: string; code: string } | null;
};

export type CrmPaymentCard = {
  id: string;
  brand: string;
  last4: string;
  label: string;
  isCompanyCard: boolean;
  active: boolean;
  ownerId?: string | null;
  owner?: CrmUserRef | null;
};

export type CrmCardReconException = {
  id: string;
  kind: string;
  source?: string;
  exceptionDate: string;
  merchant: string;
  amount: number;
  resolved: boolean;
  resolution: string;
  waiveReason?: string | null;
  receiptRequestedAt?: string | null;
  expenseId?: string | null;
  expense?: {
    id: string;
    code: string;
    merchant: string;
    amount: number;
    status: string;
    receiptUrl?: string | null;
    noReceipt?: boolean;
    missingReceiptReason?: string | null;
  } | null;
};

export type CrmCardReconciliation = {
  id: string | null;
  code?: string;
  cardLabel: string | null;
  statementLabel: string;
  periodStart?: string;
  periodEnd?: string;
  statementTotal: number;
  matchedTotal: number;
  unmatchedTotal: number;
  exceptionCount: number;
  unresolvedChargeCount: number;
  unresolvedCharges: CrmCardReconException[];
  bonusDeductionWarning: string | null;
  cardholderName: string | null;
  quarterLabel?: string;
  status: string;
  forceFinished?: boolean;
  finishedAt?: string | null;
  customerId: string;
  needsPaymentCard?: boolean;
  paymentCardId?: string | null;
  paymentCard?: CrmPaymentCard | null;
  customer?: { id: string; name: string; code?: string } | null;
  cardholder?: CrmUserRef | null;
  exceptions: CrmCardReconException[];
  allExceptions?: CrmCardReconException[];
};

/** What is on file after a quote, by the dates of the customer's jobs (api quotes/quote-list). */
export type CrmAfterQuote = "JOB" | "SAME_ITEMS" | "LATER" | "NONE";
export type CrmQuoteFilters = {
  /** Quotes with every filter but the figures on top. */
  all: number;
  allAmount: number;
  /** The value of the quotes shown. */
  shownAmount: number;
  choices: Record<"status" | "after" | "followUp" | "customerId" | "ownerId", CrmChoice[]>;
  /** The quotes behind "To follow up", so the list can mark them. */
  followUpIds: string[];
  period: PeriodInfo;
};

export type CrmQuote = {
  /** List only: what came after it; null for a draft. */
  after?: CrmAfterQuote | null;
  possibleJobs?: number;
  nextJobDay?: string | null;
  id: string;
  quoteNumber: string;
  amount: string | number;
  status: string;
  approvalStatus?: string;
  revision?: number;
  currentRevision?: number;
  hasPo?: boolean;
  poNumber?: string | null;
  expiresAt?: string | null;
  sentAt?: string | null;
  scheduledSendAt?: string | null;
  scheduledTo?: string | null;
  /** Why the scheduled send did not go out. */
  scheduledError?: string | null;
  terms?: string | null;
  notes?: string | null;
  customer?: {
    id: string;
    name: string;
    code?: string;
    email?: string | null;
    phone?: string | null;
    billingAddress?: string | null;
    paymentTerms?: string | null;
  } | null;
  contact?: {
    id: string;
    fullName: string;
    email?: string | null;
    roleTitle?: string | null;
    officePhone?: string | null;
    mobile?: string | null;
  } | null;
  owner?: CrmUserRef | null;
  /** A rep with no login (handoff v8.7); owner wins when set. */
  ownerName?: string | null;
  /** Handoff quotes: the contact typed on the quote form, when there is no contact record. */
  sourceContact?: { name: string | null; phone: string | null; email: string | null } | null;
  /** Detail only: the company's yard, its address on the quote. */
  companyYard?: { name: string; address: string | null; city: string | null; state: string | null } | null;
  lineItems?: {
    id: string;
    item: string;
    quantity: string | number;
    rate: string | number;
    amount: string | number;
    unit?: "HOUR" | "DAY" | "MILE" | null;
    /** Typed next to this line on the client's form. */
    note?: string | null;
    /** False when the client's form left it blank (stored as 1 and $0). */
    quantityTyped?: boolean;
    priceTyped?: boolean;
  }[];
  /** What it is for in one line: the form's job information, else its first items. */
  subject?: string | null;
  /** Detail only: the client's own quote form; null for a quote made in the app. */
  clientForm?: CrmQuoteForm | null;
  /** Detail only: the notes without the form's answers the import copied into them. */
  ownNotes?: string | null;
  versions?: {
    id: string;
    revision: number;
    status: string;
    createdAt: string;
    sentAt?: string | null;
  }[];
  convertedWorkOrder?: { id: string; code?: string | null; status?: string } | null;
  workOrders?: { id: string; code?: string | null; status?: string }[];
  createdAt: string;
  updatedAt?: string;
};

export type CrmQuoteForm = {
  answers: { label: string; value: string }[];
  contact: { typed: string | null; name: string | null; phone: string | null; email: string | null };
  salesperson: string | null;
  jobInformation: string | null;
  comments: string | null;
  lines: { item: string; quantity: string | null; price: string | null; total: string | null; information: string | null }[];
};

export type CrmQuoteJob = {
  id: string;
  code: string;
  status: string;
  /** The status as the job's own page words it (Scheduled and Waiting for review are worked out), and a client job's label. */
  shownStatus?: string | null;
  jobLabel?: JobLabel | null;
  serviceDate: string | null;
  jobType: string | null;
  location: { id: string; name: string } | null;
  /** Null when nothing was billed for it. */
  billed: number | null;
  /** Null: made from the quote. OFFICE: linked by hand. DATA: matched by an automatic step. */
  quoteLinkSource?: string | null;
};

export type CrmLinkSearch = { q?: string; date?: string };
/** A work order or a quote that can be linked. */
export type CrmLinkChoice = {
  id: string;
  name: string;
  day: string | null;
  detail: string | null;
  /** Billed on the job, or the total of the quote. */
  amount: number | null;
  /** Why it is suggested; null when it only fits the search. */
  match: Pick<CrmPossibleJob, "days" | "same"> | null;
  /** The other quote the job is on: it can't be linked before it is taken off there. */
  onQuote: string | null;
};
export type CrmLinkChoices = { total: number; items: CrmLinkChoice[] };

type CrmJobRef = { id: string; code: string; serviceDate: string | null };

export type CrmPossibleJob = CrmQuoteJob & {
  /** Days after the quote. */
  days: number;
  /** Items of the quote also charged on the job; everyday ones (mileage, technician time) say little. */
  same: { item: string; samePrice: boolean; everyday: boolean }[];
};

export type CrmQuoteOverview = Omit<CrmQuote, "workOrders"> & {
  /** When and by whom it was turned into a job, and why when a manager went past a check. */
  convertedAt?: string | null;
  convertedBy?: { firstName: string | null; lastName: string | null; email: string } | null;
  conversionOverrideReason?: string | null;
  workOrders: CrmQuoteJob[];
  /** Jobs made from it that were cancelled, newest first. */
  cancelledJobs: { id: string; code: string }[];
  possibleJobs: CrmPossibleJob[];
  /** Every job of the customer; `next` is the first one from the quote's day on. */
  customerJobs: { total: number; next: CrmJobRef | null; last: CrmJobRef | null };
  otherQuotes: {
    id: string;
    quoteNumber: string;
    amount: string | number;
    status: string;
    sentAt: string | null;
    createdAt: string;
    subject: string | null;
    workOrders: { id: string; code: string }[];
    possibleJobs: number;
  }[];
  contactMatches: {
    id: string;
    fullName: string;
    roleTitle: string | null;
    email: string | null;
    mobile: string | null;
    officePhone: string | null;
    by: ("email" | "phone")[];
  }[];
  activities: { id: string; type: string; subject: string | null; activityAt: string; followUpAt: string | null; repName: string | null; rep: { firstName: string | null; lastName: string | null } | null }[];
  tasks: { id: string; title: string; status: string; dueAt: string | null }[];
  attachments: { id: string; fileName: string; sizeBytes: number | null; createdAt: string }[];
};

export type CrmWorkOrder = {
  /** Shown instead of the status (lib/job-label). */
  jobLabel?: JobLabel | null;
  /** The status as the job's own page words it: also SCHEDULED and WAITING_REVIEW, which are never stored. */
  shownStatus?: string | null;
  /** List rows only: what the job was billed (null: not billed) and how many forms were filed on it. */
  billed?: number | null;
  formsFiled?: number;
  /** List rows only. No id: the client's own name text, matched to no employee. */
  technicians?: Array<{ id: string | null; name: string }>;
  jobType?: string | null;
  jobDateLabel?: string | null;
  /** Timesheet hours booked to this work order (list rows only). */
  hoursWorked?: number | null;
  /** Earliest timesheet clock-in / latest clock-out ("HH:MM", list rows only). */
  firstClockIn?: string | null;
  lastClockOut?: string | null;
  id: string;
  code?: string | null;
  workOrderNumber?: string | null;
  title?: string | null;
  status?: string | null;
  customerId?: string | null;
  locationId?: string | null;
  quoteId?: string | null;
  notes?: string | null;
  category?: string | null;
  serviceDate?: string | null;
  assignedRepId?: string | null;
  locationName?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  amount?: string | number | null;
  lineItemsSnapshot?: {
    item: string;
    quantity: number;
    rate: number;
    amount: number;
  }[] | null;
  crewAssignedAt?: string | null;
  equipmentAssignedAt?: string | null;
  formsCompletedAt?: string | null;
  eligibilityVerifiedAt?: string | null;
  stillRequiredBeforeDispatch?: string[];
  lineItemsSummary?: string;
  locationLabel?: string | null;
  createdAt?: string;
  archivedAt?: string | null;
  customer?: { id: string; name: string; code?: string; phone?: string | null } | null;
  location?: {
    id: string;
    name: string;
    code?: string;
    city?: string | null;
    state?: string | null;
  } | null;
  quote?: { id: string; quoteNumber?: string; amount?: string | number } | null;
  assignedRep?: CrmUserRef | null;
};

export type WorkOrderPoStatus = {
  id: string;
  code: string;
  customerName: string;
  required: boolean;
  missing: boolean;
  status: string;
  statusLabel: string;
  summaryLine: string;
  /** From the work order (app or client form), the quote, or null. */
  poNumber?: string | null;
  amount: number | null;
  amountLabel: string;
  compose: {
    to: string;
    cc: string;
    subject: string;
    message: string;
    neededBy: string;
  };
  requestedLabel?: string | null;
  reminderLabel?: string | null;
  /** YYYY-MM-DD. */
  poDate?: string | null;
  fileName?: string | null;
  fileUrl?: string | null;
  receivedAt?: string | null;
};

export type WorkOrderCancelPreview = {
  id: string;
  code: string;
  customerName: string;
  subtitle: string;
  blocked: boolean;
  salesTicketId?: string | null;
  salesTicketCode?: string | null;
  blockedMessage?: string | null;
  blockedBanner: string;
  reasonOptions: string[];
  hoursLogged: number;
  hoursLabel: string;
  /** Time entries the billable choice marks, their hours, and the hours it leaves as they are. */
  entriesOpen: number;
  hoursOpen: number;
  hoursFixed: number;
  purchaseOrders: Array<{
    code: string;
    vendor: string;
    amountLabel: string;
    /** Made in the app. The client's own can't be cancelled here. */
    canCancel: boolean;
  }>;
  technicianCount: number;
  /** The quote that can be used again once this job is cancelled. */
  quoteNumber: string | null;
  /** Null when no time is logged. */
  warningLabel: string | null;
  ruleLabel: string;
};

/** One choice of a filter and the number of jobs it gives, with the other filters that are on. */
/** One choice of a list filter, with the number of rows it gives. */
export type CrmChoice = { value: string; label: string; n: number };
export type CrmWorkOrderChoice = CrmChoice;
export type CrmWorkOrderFilters = {
  /** Jobs with every filter but the figures on top. */
  all: number;
  /** The money on the jobs shown. */
  billed: number;
  choices: Record<"status" | "billing" | "forms" | "days" | "customerId" | "locationId" | "jobType" | "tech" | "truck", CrmWorkOrderChoice[]>;
  period: PeriodInfo;
};

export type CrmOpsWorkOrderRow = {
  /** Shown instead of the status (lib/job-label). */
  jobLabel?: JobLabel | null;
  /** The step the job is at, in the API's words: also SCHEDULED and WAITING_REVIEW, which are never stored. */
  shownStatus?: string;
  /** Trucks given to its technicians, or the ones a client or older job names (list rows only). */
  trucks?: JobTruck[];
  /** Timesheet hours booked to this work order (list rows only). */
  hoursWorked?: number | null;
  id: string;
  code: string;
  title?: string | null;
  status: string;
  category?: string | null;
  customerId: string;
  customerName: string;
  locationName: string;
  /** False when locationName is the client's own text (not in the location list). */
  locationLinked?: boolean;
  jobType: string;
  jobDateLabel: string;
  jobDateMeta?: string | null;
  assignedTech: string;
  /** True when assignedTech is the client's name text that matched no employee. */
  techUnconfirmed?: boolean;
  /** Everyone on the job; no id for a name that matched no employee. */
  technicians?: Array<{ id: string | null; name: string }>;
  /** The job's total on its Billing tab; null when it was not billed. */
  billed?: number | null;
  /** NOT_BILLED: finished with paperwork on file and nothing billed. Null: open, only scheduled, or no paperwork. */
  billing?: "BILLED" | "WAITING" | "NOT_BILLED" | null;
  formsFiled?: number;
  /** The close-out's checklist, for a job closed in the app. */
  closeoutForms?: { done: number; total: number } | null;
  salesTicketId?: string | null;
  salesTicketCode?: string | null;
  /** The client's own sales ticket number(s). */
  salesTicketNumber?: string | null;
  /** What the ticket asks for, approved or not. */
  ticketValue?: number | null;
  crossesCycle: boolean;
  serviceDate?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  customer?: { id: string; name: string; code?: string } | null;
  location?: { id: string; name: string } | null;
  assignedRep?: CrmUserRef | null;
};

export type CrmHoursByPayCycle = {
  workOrderId: string;
  cycles: Array<{
    id: string;
    label: string;
    code: string;
    totalHours: number;
    days: Array<{ date: string; hours: number }>;
  }>;
  boundaryLabel: string;
};

export type CrmRecordEvent = {
  id: string;
  action: string;
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
  reason: string | null;
  userName: string;
  createdAt: string;
};

/** One line of a sales ticket or other billing document. */
export type BillLine = {
  item: string;
  quantity: number | null;
  /** Read from the item's name; null when the name states none. */
  unit: "HOUR" | "DAY" | "MILE" | null;
  unitPrice: number | null;
  total: number | null;
  /** Only on a line the office put on the ticket. */
  office?: { id: string; kind: "CORRECTION" | "DISCOUNT"; reason: string; by: string; at: string };
};

/** A sales ticket, or a cash sale / field ticket / PO request (OTHER), with its lines and totals. */
export type BillDocument = {
  kind: "TICKET" | "OTHER";
  name: string;
  number: string | null;
  date: string | null;
  ticketId: string | null;
  /** Tickets made in the app only. */
  status: string | null;
  lines: BillLine[];
  linesTotal: number | null;
  /** Before any discount. */
  ticketTotal: number | null;
  /** The headline figure: invoiced, else the ticket total, else its lines. */
  total: number | null;
  linesDiffer: boolean;
};

export type FiledForm = {
  /** Opens the form (formsApi.get); null for a draft. */
  id: string | null;
  kind: "JSA" | "PERMIT" | "AIR" | "SITE" | "ASSET" | "SUBMITTAL" | "CALIBRATION" | "AUDIT" | "OTHER";
  name: string;
  number: string | null;
  date: string | null;
  by: string | null;
  draft: boolean;
  /** Sent back by the office and not sent again yet: it does not count as filed. */
  returned?: boolean;
  /** Null when the app has no page for this form. */
  href: string | null;
  /** Asset inspections: one page per asset on the form. */
  assets?: Array<{ code: string; result: string; href: string }>;
  devices?: number;
};

export type CrmJobPacket = {
  /** Shown instead of the status (lib/job-label). */
  jobLabel?: JobLabel | null;
  id: string;
  code: string;
  /** First to last day of the job. */
  jobDays: { start: string; end: string; span: number } | null;
  rigNumber: string | null;
  /** The client's site text, for a job that matched no site in the list. */
  siteText: string | null;
  /** The job's contact: chosen when the job was made, or the client's contact name matched to one contact. */
  contactId: string | null;
  /** What is to be done, typed when the job was made. */
  scope?: string | null;
  /** The recurring series that made this job. */
  series?: { id: string; code: string } | null;
  /** Marked urgent by the office; the phone shows it on the job. */
  highPriority?: boolean;
  /** Forms this one job needs besides the rules' forms. */
  requiredForms?: string[];
  /**
   * The customer PO. `missing` is something to do; a client job that needed a PO and has no number is only `required`.
   * `date` is YYYY-MM-DD.
   */
  po: {
    number: string | null;
    required: boolean;
    notRequired: boolean;
    missing: boolean;
    received?: boolean;
    date?: string | null;
    fileName?: string | null;
    fileUrl?: string | null;
    requestedAt?: string | null;
  };
  /** Where the work order form was filled in. */
  formLocation: { lat: number; lng: number } | null;
  /** `id` is null for the client's own name text that matched no employee. */
  crew: Array<{
    id: string | null;
    name: string;
    dispatches: Array<{ date: string; start: string | null; end: string | null; status: string; truck?: string | null }>;
    hours: number | null;
  }>;
  timeEntries: Array<{
    id: string;
    employeeId: string;
    name: string;
    date: string;
    clockIn: string | null;
    clockOut: string | null;
    hours: number;
    billable: boolean;
  }>;
  /** Every form filed on the job, newest first. */
  forms: FiledForm[];
  /** Every form the job needs, by a rule or chosen for this job, and where it stands. */
  formsNeeded: CrmRequiredForm[];
  /** The phone can't start the job until its before-work forms are in, or a manager allows it. */
  startRefused: boolean;
  /** Required forms nobody sent yet, then what else the closeout lists as missing while nothing is filed. */
  missingForms: string[];
  charges: { documents: BillDocument[]; billed: number | null; waiting: number | null; quoted: number | null };
  vendorPos: Array<{ code: string; vendor: string | null; total: number | null; billedBack: string | null }>;
  /** The API would accept an approval now (forms are filed). */
  canApprove: boolean;
  /** What an unfinished job still needs. */
  openItems: Array<{ key: "crew" | "forms" | "closeout" | "ticket" | "po"; label: string; blocks: boolean; href: string | null }>;
  /** From the client's handoff, not made in the app. */
  imported?: boolean;
  title?: string | null;
  status: string;
  /** The step the job is at: the stored status, or SCHEDULED / WAITING_REVIEW worked out by the API. */
  shownStatus?: string;
  /** Who does what next; null when the job is finished, cancelled or the client's. */
  /** The dispatch calendar with the Assign Job dialog open for this job. */
  assignHref: string;
  nextStep?: { by: "OFFICE" | "TECHNICIAN"; text: string; href: string | null; /** What it still waits for before it completes by itself. */ completesOnce?: string[] } | null;
  category?: string | null;
  serviceDate?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  notes?: string | null;
  amount?: number | null;
  customer: { id: string; name: string; code?: string; phone?: string | null };
  location?: {
    id: string;
    name: string;
    city?: string | null;
    state?: string | null;
  } | null;
  locationLabel?: string | null;
  quote?: { id: string; quoteNumber?: string; amount?: number | string | null } | null;
  /** As on CrmQuoteJob. */
  quoteLinkSource?: string | null;
  assignedRep?: (CrmUserRef & { name?: string }) | null;
  lifecycle: string[];
  lifecycleIndex: number;
  /** Completed jobs: which steps have evidence (a legacy job with no dispatch skipped most). */
  lifecycleReached?: boolean[] | null;
  lifecycleCurrent: string;
  tags: string[];
  jobInfo: {
    jobType: string;
    subcategory: string;
    start?: string | null;
    end?: string | null;
    /** PO / AFE / cost code from the work order form, "NOT REQUIRED", or null */
    poAfe?: string | null;
    contact: string;
    phone?: string | null;
  };
  complianceForms: Array<{ id: string; name: string; status: string; href?: string | null }>;
  revenueSource?: string | null;
  fleetAssets?: string[];
  /** The job's trucks: the technicians' own, or the ones a client or older job names. */
  trucks?: JobTruck[];
  submissionNumber?: string | null;
  /** For admins only: null for everyone else. */
  payrollSummary?: {
    checks: number;
    regularHours: number;
    overtimeHours: number;
    ptoHours: number;
    otherHours: number;
    unclassifiedHours?: number;
    jobHours?: Array<{ type: string; hours: number }>;
    /** Null when it is not on file or the server cannot read it. */
    grossPay: number | null;
    viaAlias: boolean;
  } | null;
  timeCorrections?: Array<{ submission: string | null; date: string | null; clockIn: string | null; clockOut: string | null; reason: string | null }>;
  otherRevenue?: Array<{ submission: string | null; form: string | null; date: string | null; amount: number | null }>;
  photos: {
    count: number;
    label: string;
    items?: Array<{
      url: string;
      kind: string | null;
      formName: string | null;
      columnName: string | null;
      /** Known only for a photo taken in the phone app. */
      capturedAt?: string | null;
      lat?: number | null;
      lng?: number | null;
      takenBy?: string | null;
    }>;
  };
  signatures: { technician: string; customer: string; captured: boolean };
  gpsTrail: { entered: string; arrived: string; departed: string };
  timeSummary: {
    total: number;
    billable: number;
    nonBillable: number;
    technicians: string;
    rows: Array<Record<string, unknown>>;
  };
  salesTickets: Array<{
    id: string;
    code: string;
    status: string;
    serviceItem: string;
    hours: number;
    value: number;
    employee: string;
  }>;
  technicians: Array<{
    id: string;
    name: string;
    role: string;
    status: string;
    crew?: string | null;
  }>;
  billing: {
    totalHours: number;
    billedHours: number;
    exception: string | null;
  };
  hoursByPayCycle: CrmHoursByPayCycle;
  audit: Array<{ id: string; at: string; label: string }>;
  netsuiteStatus: string;
  closeRule: string;
  stillRequiredBeforeDispatch?: string[];
  approvedBy: string;
  generatedAt: string;
};

type JobNote = { text: string; formId: string; date: string | null };
type NearbyJob = { id: string; code: string; date: string | null; jobType: string | null };

/** One piece of equipment a rule asks for, and what was found of it. */
export type CrmJobRequirement = {
  id: string;
  equipment: string;
  needed: number;
  found: number;
  enforcement: string;
  condition: string | null;
  state: "READY" | "ATTENTION" | "BLOCKED" | "NOT_FOUND";
  label: string;
  substitute: string | null;
  assets: string[];
};
export type CrmJobEquipmentReadiness = {
  jobType: string | null;
  trucks: Array<{ name: string; id: string | null; readiness: number | null; status: { key: string; label: string; tone: string } | null }>;
  required: CrmJobRequirement[];
};

export type CrmJobOverview = {
  /** Job descriptions on the job's JSAs and permits, newest first, each text once. */
  work: JobNote[];
  /** Notes on the permits. */
  notes: JobNote[];
  closeoutNote: string | null;
  contact: { role: string | null; phone: string | null; email: string | null; customerPhone: string | null; customerEmail: string | null };
  site: { county: string | null; city: string | null; state: string | null; latitude: string | number | null; longitude: string | number | null; siteContact: string | null; accessNotes: string | null } | null;
  /** Job title by employee id. */
  roles: Record<string, string>;
  assets: Array<{ code: string; type: string | null; model: string | null }>;
  /** Live jobs at this site, this one included; 0 when the job has no site. */
  siteJobs: number;
  earlier: NearbyJob | null;
  later: NearbyJob | null;
  customerJobs: number;
  /** Null when the client's list has no balance for this customer. */
  balance: { owed: number; overdue: number; daysOverdue: number } | null;
};

export type CrmJobPacketExport = {
  workOrderId: string;
  code: string;
  watermark: string;
  include: string[];
  counts: { complianceForms: number; photos: number };
  preview: {
    brand: string;
    title: string;
    subtitle: string;
    workOrderLabel: string;
    workOrderCode: string;
    locationLine: string;
    sections: Array<{ key: string; title: string; body: string }>;
    footerLeft: string[];
    approvedBy: string;
  };
};

/** The job as "Edit work order" starts from it. Days are "YYYY-MM-DD", times "HH:mm", empty when there is none. */
export type CrmWorkOrderEdit = {
  id: string;
  code: string;
  updatedAt: string;
  customer: CrmWorkOrderPickerOption;
  location: CrmWorkOrderPickerOption | null;
  contact: CrmWorkOrderPickerOption | null;
  firstDay: string;
  startTime: string;
  lastDay: string;
  endTime: string;
  title: string;
  category: string;
  scope: string;
  poRequired: boolean;
  poNumber: string;
  poDate: string;
  forms: Array<{ formName: string; formId: string | null }>;
  highPriority: boolean;
  /** The quote it is on, whose prices it keeps. */
  quoteNumber: string | null;
  /** Why these can't be changed any more, or null. */
  customerFixed: string | null;
  dateFixed: string | null;
};

export type CrmWorkOrderEditCheck = {
  /** Why the edit would not be saved, whatever the reason written. */
  refused: string | null;
  /** What about the new customer needs a manager's reason. */
  stop: string | null;
  /** The checks of everybody who moves with the job. */
  people: Array<{ id: string; name: string; checks: DispatchCheck[] }>;
};

/** One match from workOrderFormSearch (customers, locations, contacts, quotes, technicians). */
export type CrmWorkOrderPickerOption = {
  value: string;
  label: string;
  /** Customers: what needs a manager's reason before a job is made for them (an expired MSA), and what is only worth knowing. */
  stop?: string | null;
  warning?: string | null;
  /** Customers: a new job for this customer needs a PO unless the form says otherwise. */
  requiresPo?: boolean;
  /** Customers: how many prices are agreed with them and in force today. */
  prices?: number;
  customerId?: string;
  meta?: string;
  status?: string;
  amount?: number | null;
  role?: string | null;
  /** Locations of one customer: the day of the last job there, "YYYY-MM-DD". */
  lastJob?: string | null;
  /** Quotes: who it was written for, and the customer's PO on it. */
  contactId?: string | null;
  poNumber?: string | null;
};

/** Customers, locations, quotes and technicians come from workOrderFormSearch, not this list. */
export type CrmWorkOrderFormOptions = {
  /** One entry per type; a job of several types has them as "HOT WORK; CONFINED SPACE". */
  jobTypes: Array<{ value: string; label: string }>;
  /** The published forms a technician can fill in on the phone. */
  requiredForms: Array<{ id: string; label: string }>;
};

export type CrmQuoteConvertEligibilityCheck = {
  key: "msa" | "customer" | "pricing" | "formRules";
  label: string;
  ok: boolean;
  /** Not ok, and it needs a manager's reason. Otherwise it is only a warning. */
  stops: boolean;
  detail: string;
};

export type CrmQuoteConvertEligibility = {
  quoteId: string;
  quoteNumber: string;
  amount: number;
  quoteStatus?: string;
  customer: { id: string; name: string; code?: string };
  alreadyConverted: boolean;
  canConvert: boolean;
  canOverride: boolean;
  checks: CrmQuoteConvertEligibilityCheck[];
  blockerMessage: string | null;
  /** The jobs made from it, for a quote that is already converted. */
  jobs: { id: string; code: string }[];
};

export type CrmQuoteAttachment = {
  id: string;
  quoteId: string;
  fileName: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
  storagePath?: string;
  createdAt?: string;
};

/** One item of the price list. */
export type CrmPriceItem = {
  id: string;
  name: string;
  /** Null: the client's files give none. */
  category: string | null;
  /** Saved with the price, else read from the item's name. */
  unit: string | null;
  /** Null: no list price. */
  listPrice: number | null;
  /** "2023 LIST PRICE": the client's list it came from. Null once it is changed in the app (see priceSince). */
  priceFrom: string | null;
  priceSince: string | null;
  netsuiteId: string | null;
  netsuitePrice: number | null;
  /** NetSuite's price minus the list price. */
  difference: number | null;
  compared: "SAME" | "DIFFERS" | "NO_PRICE" | null;
  /** Customers with a price of their own for it. */
  customerCount: number;
  itemCode: string | null;
  priceCode: string | null;
  /** From the client's files: its name stays and it can't be archived. */
  imported: boolean;
};

export type CrmPriceItemDetail = CrmPriceItem & {
  customerPrices: Array<
    Pick<CrmPricingRule, "id" | "code" | "rate" | "rateType" | "unit" | "minimumCharge" | "effectiveFrom" | "effectiveTo" | "status" | "approvalStatus" | "notes"> & {
      customer: { id: string; name: string };
    }
  >;
  sameNetsuiteItem: Array<{ id: string; name: string }>;
  duration: string | null;
  lastSentAt: string | null;
  lastResult: string | null;
  syncError: string | null;
  syncNotes: string | null;
  owner: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrmPriceItemBody = {
  name?: string;
  category?: string | null;
  listPrice?: number;
  unit?: string | null;
  netsuiteId?: string | null;
  useNetsuitePrice?: boolean;
};

/** How many items each filter gives. */
export type CrmPriceListFigures = {
  all: number;
  withPrice: number;
  noPrice: number;
  withNetsuite: number;
  noNetsuite: number;
  differs: number;
  same: number;
  noNetsuitePrice: number;
  categories: CrmChoice[];
};

export type CrmSavedView = {
  id: string;
  name: string;
  scope: string;
  payload: unknown;
  isDefault?: boolean;
};

/** GET /crm/dashboard/summary: everything the CRM dashboard shows. Null money is "not known", never $0. */
export type CrmDashboardSummary = {
  period: PeriodInfo;
  rep: { id: string; name: string; known: boolean } | null;
  reps: { id: string; name: string }[];
  tiles: {
    billed: { billed: number | null; before: number | null; jobs: number; customers: number };
    customers: { total: number; new: number; returning: number; newKnown: boolean; before: number | null };
    quoted: { quotes: number; amount: number; before: number | null };
    owed: { amount: number; customers: number } | null;
    overdue: { amount: number; customers: number; oldestDays: number } | null;
  };
  chart: {
    unit: "month" | "year";
    bars: { id: string; inPeriod: boolean; billed: number | null; jobs: number; quoted?: number }[];
  };
  attention: {
    quiet: {
      days: number;
      customers: number;
      billed: number;
      rows: { id: string; name: string; billed: number | null; jobs: number; lastJob: string | null }[];
    };
    overdue: { customers: number; amount: number; rows: { id: string; name: string; overdue: number; days: number }[] };
    quotes: { total: number; amount: number; rows: { id: string; number: string; amount: number; day: string; customer: string }[] };
  };
  top: {
    id: string;
    name: string;
    jobs: number;
    billed: number | null;
    before: number | null;
    isNew: boolean;
    lastJob: string | null;
    balance: number | null;
    overdue: number | null;
  }[];
  byRep: {
    id: string;
    name: string;
    billed: number | null;
    quotes: number;
    quoted: number;
    activities: number;
    calls: number;
    visits: number;
  }[];
  latest: {
    total: number;
    rows: {
      id: string;
      type: string;
      day: string;
      customer: string | null;
      contact: string | null;
      rep: string | null;
      /** The subject. */
      note: string | null;
      notes?: string | null;
      channel?: string | null;
    }[];
  };
  tasks: { id: string; title: string; due: string | null; customer: string | null }[];
};

/** What the customer list adds to each row while a work or balance filter is on. */
export type CrmCustomerFigures = {
  jobs: number | null;
  billed: number | null;
  lastJob: string | null;
  balance: number | null;
  overdue: number | null;
  daysOverdue: number | null;
};
export type CrmCustomerTotals = { jobs: number; billed: number; owed: number; overdue: number };

/** Every row of a paged list with the given filters (200 a page), for client-side CSV exports of the whole result. */
export async function fetchAllPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<ApiList<T>>,
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page += 1) {
    const { data } = await fetchPage(page, 200);
    all.push(...(data.items ?? []));
    if (!data.items?.length || all.length >= (data.total ?? 0)) return all;
  }
}

/** Trigger browser download for CSV export payloads. */
export function downloadCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Trigger browser download for base64 PDF payloads from CRM export APIs. */
export function downloadPdf(base64: string, filename: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Trigger browser download for base64 Excel (.xlsx) payloads. */
export function downloadXlsx(base64: string, filename: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

export type ReportStatus = "SUBMITTED" | "LATE" | "MISSING" | "UPCOMING";

export type AccountabilityAttention = {
  repId: string;
  rep: string;
  /** False for a rep known by name only (no login): nobody to remind. */
  hasLogin: boolean;
  kind: "EOD" | "WEEKLY" | "MONTHLY";
  label: string;
  status: "MISSING" | "LATE";
  /** "DUE 6:00 PM · 4 HRS LATE" or "SUBMITTED FRI 11:42PM" */
  detail: string;
  /** The weekly report or book club entry, when one was filed late. */
  reportId?: string;
};

export type AccountabilityOverview = {
  week: { days: string[]; label: string; previous: string; next: string; latestData?: boolean };
  month: string;
  reps: Array<{
    id: string;
    name: string;
    hasLogin: boolean;
    daily: Array<{ day: string; label: string; status: ReportStatus }>;
    weekly: ReportStatus;
    monthly: ReportStatus;
    score: number | null;
  }>;
  attention: AccountabilityAttention[];
};

export type WeeklyReportRow = {
  id: string;
  repId: string;
  rep: string;
  weekEnding: string;
  weekLabel: string;
  submittedLabel: string;
  status: ReportStatus;
  wins: string;
  issuesCount: number;
  nextFocus: string;
  pipelineCommentary: string | null;
  pipelineAreas: string | null;
  reviewed: boolean;
  reviewNote: string | null;
};

export type BookClubRow = {
  id: string;
  repId: string;
  rep: string;
  month: string;
  monthLabel: string;
  status: ReportStatus;
  book: string;
  rating: number;
  takeaway: string | null;
  /** "MAR 26, 2026 · 8:19 AM" (yard time). */
  submittedLabel: string;
  /** The form's long answers (imported entries). */
  answers: Array<{ question: string; answer: string }>;
  reviewed: boolean;
  reviewNote: string | null;
};
