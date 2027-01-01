import type { Paginated } from "@dark-horse-safety/types";
import { api } from "@/lib/api";
import type { CrmChoice } from "@/lib/crm-api";
import type { RecordPages } from "@/lib/record-pages";
import { whole } from "@/lib/whole-answer";

type ApiData<T> = { data: T };
type ApiList<T> = ApiData<Paginated<T>>;
/** A page of a list, with the number behind every filter value. */
type ListWithChoices<T, Key extends string> = Paginated<T> & { choices: Record<Key, CrmChoice[]> };

function q(params?: Record<string, string | number | boolean | undefined | null>) {
  if (!params) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

const assetPath = (code: string) => `/fleet/assets/${encodeURIComponent(code)}`;

export type EquipmentRuleOverride = {
  customerId: string;
  customerName: string;
  qty: number;
  standardQty: number;
};

export type EquipmentRule = {
  id: string;
  code: string;
  equipment: string;
  qty: number;
  per: string;
  perLabel: string;
  enforcement: string;
  enforcementLabel: string;
  enforcementTone: string;
  substitutes: string | null;
  appliesTo: string;
  condition: string | null;
  jobType: string;
  status: string;
  statusLabel: string;
  hasOverride: boolean;
  overrides: EquipmentRuleOverride[];
};

export type EquipmentRuleGroup = {
  jobType: string;
  count: number;
  rules: EquipmentRule[];
};

export type EquipmentRulesKpiCell = {
  title: string;
  value: string;
  meta: string;
};

export type EquipmentRulesInsights = {
  currentlyBlocking: {
    count: number;
    items: Array<{
      id: string;
      code: string;
      customerName: string;
      missing: string;
      dateLabel: string;
    }>;
    inventoryNote: string | null;
  };
  coverageGaps: {
    count: number;
    items: Array<{ jobType: string; message: string }>;
  };
  mostMissed: {
    title: string;
    items: Array<{
      truck: string;
      driver: string;
      items: Array<{ equipment: string; absences: number }>;
    }>;
  };
};

export type FleetDashboardStat = {
  title: string;
  value: string;
  meta: string;
  icon: string;
};

export type FleetDashboardOverview = {
  updatedAtLabel: string;
  stats: FleetDashboardStat[];
  openRepairs: Array<{
    id: string;
    code: string;
    assetLabel: string;
    truck: string;
    ageLabel: string;
    priority: string;
    priorityLabel: string;
    priorityTone: string;
  }>;
  calibrationExpiring: Array<{
    id: string;
    assetLabel: string;
    assetCode: string;
    status: string;
    statusLabel: string;
    statusTone: string;
  }>;
  /** Assets whose calibration is expired, failed or due within 30 days (calibrationExpiring lists the first 5). */
  calibrationDueCount?: number;
  failedInspections: Array<{
    id: string;
    code: string;
    assetLabel: string;
    truck: string;
    type: string;
    ageLabel: string;
    result: string;
    resultLabel: string;
    resultTone: string;
  }>;
  truckReadiness: Array<{
    truck: string;
    driver: string;
    percent: number;
    tone: "success" | "warning" | "error";
  }>;
  recentMovement: Array<{
    id: string;
    text: string;
    meta: string;
    when: string;
  }>;
  lowInventory: Array<{
    id: string;
    name: string;
    location: string;
    stockLabel: string;
    tone: string;
  }>;
  assetHealth: Array<{
    id: string;
    label: string;
    value: string;
    badge: string;
    tone: string;
  }>;
};

/** An asset as the Fleet dashboard names it; `truck` is the truck or location it is kept on. */
type NamedAsset = { code: string; name: string; truck: string | null };
type InspectionMonth = { id: string; n: number; failed: number; findings: number; noResult: number };

/** GET /fleet/dashboard/cockpit. Only the inspections and `noForm` of the trucks follow the month. */
export type FleetCockpit = {
  /** Null when there is no inspection at all. */
  month: (InspectionMonth & { from: string; to: string }) | null;
  latestMonth: { id: string; lastDay: string | null } | null;
  months: Array<{ id: string; n: number }>;
  chart: InspectionMonth[];
  didNotPass: Array<{ id: string; code: string; name: string | null; truck: string | null; day: string | null; inspector: string | null; failed: boolean }>;
  unusable: { total: number; counts: Record<"OUT_OF_SERVICE" | "FAILED_INSPECTION" | "CALIBRATION_FAILED", number>; rows: Array<NamedAsset & { problems: string[] }> };
  repairs: { total: number; rows: Array<NamedAsset & { id: string; number: string; issue: string | null; day: string }> };
  unplaced: { total: number; missing: number; rows: Array<NamedAsset & { id: string; missing: boolean; day: string }> };
  trucks: FleetPlaceCard[];
  calibration: {
    total: number;
    counts: Record<"OVERDUE" | "DUE_SOON" | "CURRENT" | "NO_INTERVAL" | "OUT_OF_SERVICE", number>;
    /** Every calibration with a due date is past it. */
    allPast: boolean;
    lastDone: string | null;
    overdue: Array<NamedAsset & { id: string; number: string; due: string }>;
  };
  equipment: { total: number; ready: number; types: Array<{ name: string; ready: number; total: number }> };
};

export const fleetApi = {
  dashboardOverview: () =>
    api.get<ApiData<FleetDashboardOverview>>(`/fleet/dashboard`),
  dashboardCockpit: (month?: string) =>
    api.get<ApiData<FleetCockpit>>(`/fleet/dashboard/cockpit${month ? `?month=${encodeURIComponent(month)}` : ""}`),

  listEquipmentRules: (params?: {
    page?: number;
    pageSize?: number;
    q?: string;
    jobType?: string;
    enforcement?: string;
    status?: string;
    sort?: string;
  }) =>
    api.get<
      ApiList<EquipmentRule> & {
        data: Paginated<EquipmentRule> & { groups: EquipmentRuleGroup[] };
      }
    >(`/fleet/equipment-rules${q(params)}`),

  equipmentRulesKpi: () =>
    api.get<ApiData<{ cells: EquipmentRulesKpiCell[] }>>(
      `/fleet/equipment-rules/kpi`,
    ),

  equipmentRulesInsights: () =>
    api.get<ApiData<EquipmentRulesInsights>>(`/fleet/equipment-rules/insights`),

  /** Job types from the work orders (";"-joined ones split), with work order counts. */
  equipmentRuleJobTypes: () =>
    api.get<ApiData<{ items: Array<{ jobType: string; workOrders: number }> }>>(`/fleet/equipment-rules/job-types`),

  getEquipmentRule: (id: string) =>
    api.get<ApiData<EquipmentRule>>(`/fleet/equipment-rules/${id}`),

  createEquipmentRule: (body: {
    equipment: string;
    jobType: string;
    qty?: number;
    per?: string;
    enforcement?: string;
    substitutes?: string;
    appliesTo?: string;
    condition?: string;
  }) => api.post<ApiData<EquipmentRule>>(`/fleet/equipment-rules`, body),

  updateEquipmentRule: (
    id: string,
    body: Partial<{
      equipment: string;
      jobType: string;
      qty: number;
      per: string;
      enforcement: string;
      substitutes: string;
      appliesTo: string;
      condition: string;
      status: string;
    }>,
  ) => api.patch<ApiData<EquipmentRule>>(`/fleet/equipment-rules/${id}`, body),

  deactivateEquipmentRule: (id: string) =>
    api.post<ApiData<EquipmentRule>>(
      `/fleet/equipment-rules/${id}/deactivate`,
      {},
    ),

  copyEquipmentRule: (id: string, jobType: string) =>
    api.post<ApiData<EquipmentRule>>(`/fleet/equipment-rules/${id}/copy`, {
      jobType,
    }),

  addCustomerOverride: (
    id: string,
    body: { customerId: string; qty: number },
  ) =>
    api.post<ApiData<EquipmentRule>>(
      `/fleet/equipment-rules/${id}/overrides`,
      body,
    ),

  affectedWorkOrders: (id: string) =>
    api.get<
      ApiData<{
        ruleId: string;
        equipment: string;
        jobType: string;
        total: number;
        items: Array<{
          id: string;
          code: string;
          customerName: string;
          title: string;
          status: string;
        }>;
      }>
    >(`/fleet/equipment-rules/${id}/affected-work-orders`),

  testEquipmentRule: (id: string, workOrderId: string) =>
    api.post<
      ApiData<{
        ok: boolean;
        applies: boolean;
        workOrderCode: string;
        customerName: string;
        equipment: string;
        enforcement: string;
        result: string;
      }>
    >(`/fleet/equipment-rules/${id}/test`, { workOrderId }),

  // ── Inspections ──────────────────────────────────────────────────────────
  listInspections: (params?: FleetListParams) =>
    api.get<ApiList<FleetInspection>>(`/fleet/inspections${q(params)}`),

  inspectionsKpi: () =>
    api.get<
      ApiData<{
        cells: FleetKpiCell[];
        emptyHints?: Record<string, FleetEmptyHint>;
        types?: string[];
      }>
    >(`/fleet/inspections/kpi`),

  getInspection: (id: string) =>
    api.get<ApiData<FleetInspectionDetail>>(`/fleet/inspections/${id}`),

  inspectionFormOptions: () =>
    api.get<
      ApiData<{
        inspectors: string[];
        types: string[];
        sources: string[];
        failedInspections: Array<{
          id: string;
          code: string;
          assetCode: string;
          assetLabel: string;
          serial: string | null;
          parentTruck: string | null;
          inspectorName: string | null;
          dateLabel: string | null;
          resultLabel: string;
          failedItems: string[];
        }>;
      }>
    >(`/fleet/inspections/form-options`),

  createInspectionRecord: (body: {
    assetCode: string;
    assetLabel?: string;
    serial?: string;
    parentTruck?: string;
    inspectorName: string;
    inspectedAt: string;
    type: string;
    source: string;
    checklistItems?: Array<{
      label: string;
      result: string;
      note?: string;
      tag?: string;
    }>;
    /** Overall result when the asset type has no checklist. */
    result?: "PASS" | "PASS_WITH_FINDINGS" | "FAILED";
    findingsSummary?: string;
    photoUrls?: string[];
    createRepair?: boolean;
    markOutOfService?: boolean;
    reinspectionRequired?: boolean;
    reinspectionDueAt?: string;
    parentInspectionId?: string;
    incidentReference?: string;
  }) =>
    api.post<
      ApiData<FleetInspection & { message: string; repair: { id: string; code: string } | null }>
    >(`/fleet/inspections/records`, body),

  markInspectionsReviewed: (ids: string[], reviewedBy?: string) =>
    api.post<ApiData<{ updated: number; items: FleetInspection[] }>>(
      `/fleet/inspections/bulk-review`,
      { ids, reviewedBy },
    ),

  /** Marks an inspection made in the app as reviewed. `version`: the one on the screen; refused when it was changed since. */
  approveInspection: (id: string, version: number) => api.post<ApiData<FleetInspection>>(`/fleet/inspections/${id}/approve`, { version }),

  createCorrectiveAction: (
    id: string,
    body: {
      rootCause: string;
      description: string;
      assignedTo: string;
      dueAt?: string;
      priority?: string;
      findings?: string[];
    },
  ) =>
    api.post<ApiData<{ message: string; code: string }>>(
      `/fleet/inspections/${id}/corrective-action`,
      body,
    ),

  reinspect: (
    id: string,
    body: {
      recheckLabels?: string[];
      includeAll?: boolean;
      inspectorName?: string;
      dueAt?: string;
      source?: string;
      notes?: string;
    },
  ) =>
    api.post<
      ApiData<
        FleetInspection & {
          message: string;
          basedOn: {
            id: string;
            code: string;
            result: string;
            dateLabel: string | null;
          };
          recheckLabels: string[];
        }
      >
    >(`/fleet/inspections/${id}/reinspect`, body),

  editInspection: (
    id: string,
    body: {
      reason: string;
      details: string;
      result?: string;
      findingsSummary?: string;
      checklistItems?: Array<{ label: string; result?: string; note?: string }>;
      editedBy?: string;
    },
  ) =>
    api.patch<ApiData<FleetInspection & { message: string }>>(
      `/fleet/inspections/${id}`,
      body,
    ),

  /** Append-only note; never changes the result. */
  addInspectionNote: (id: string, text: string) =>
    api.post<ApiData<FleetInspection & { message: string }>>(`/fleet/inspections/${id}/notes`, { text }),

  createRepairFromInspection: (
    id: string,
    body?: {
      issue?: string;
      priority?: string;
      vendorName?: string;
      assignedName?: string;
    },
  ) =>
    api.post<ApiData<{ id: string; code: string; message: string }>>(
      `/fleet/inspections/${id}/repair`,
      body ?? {},
    ),

  // ── Calibration ──────────────────────────────────────────────────────────
  listCalibrations: (params?: FleetListParams) =>
    api.get<ApiList<FleetCalibration>>(`/fleet/calibration${q(params)}`),

  calibrationsKpi: () =>
    api.get<
      ApiData<{
        cells: FleetKpiCell[];
        emptyHints?: Record<string, FleetEmptyHint>;
      }>
    >(`/fleet/calibration/kpi`),

  getCalibration: (id: string) =>
    api.get<ApiData<FleetCalibrationDetail>>(`/fleet/calibration/${id}`),

  createCalibration: (body: FleetCalibrationDraft) =>
    api.post<ApiData<FleetCalibrationDetail>>(`/fleet/calibration/records`, body),

  updateCalibration: (id: string, body: FleetCalibrationDraft & { reason: string }) =>
    api.patch<ApiData<FleetCalibrationDetail>>(`/fleet/calibration/${id}`, body),

  addCalibrationNote: (id: string, text: string) =>
    api.post<ApiData<FleetCalibrationDetail>>(`/fleet/calibration/${id}/notes`, { text }),

  markCalibrationOutOfService: (id: string) =>
    api.post<ApiData<FleetCalibration>>(
      `/fleet/calibration/${id}/out-of-service`,
      {},
    ),

  adjustCalibrationFrequency: (id: string, frequencyDays: number) =>
    api.post<ApiData<FleetCalibration>>(
      `/fleet/calibration/${id}/adjust-frequency`,
      { frequencyDays },
    ),

  // ── Repair requests ──────────────────────────────────────────────────────
  listRepairs: (params?: FleetListParams) =>
    api.get<ApiList<FleetRepair>>(`/fleet/repair-requests${q(params)}`),

  repairsKpi: () =>
    api.get<
      ApiData<{
        cells: FleetKpiCell[];
        emptyHints?: Record<string, FleetEmptyHint>;
      }>
    >(`/fleet/repair-requests/kpi`),

  repairsWorkflow: () =>
    api.get<
      ApiData<{
        columns: Array<{
          status: string;
          statusLabel: string;
          count: number;
          items: FleetRepair[];
        }>;
      }>
    >(`/fleet/repair-requests/workflow`),

  getRepair: (id: string) =>
    api.get<ApiData<FleetRepairDetail>>(`/fleet/repair-requests/${id}`),

  updateRepair: (
    id: string,
    body: Partial<{
      vendorName: string;
      assignedName: string;
      etaLabel: string;
      /** ETA yard day "YYYY-MM-DD"; "" clears it. */
      etaAt: string;
      purchaseOrder: string;
      status: string;
      priority: string;
      issue: string;
      location: string;
      notes: string;
      serial: string;
      category: string;
    }>,
  ) =>
    api.patch<ApiData<FleetRepairDetail>>(`/fleet/repair-requests/${id}`, body),

  cancelRepair: (id: string) =>
    api.post<ApiData<FleetRepair>>(`/fleet/repair-requests/${id}/cancel`, {}),

  resolveRepair: (id: string, body: FleetRepairResolve = {}) =>
    api.post<ApiData<FleetRepairDetail>>(`/fleet/repair-requests/${id}/resolve`, body),

  createRepair: (body: FleetRepairCreate) =>
    api.post<ApiData<FleetRepairDetail>>("/fleet/repair-requests/records", body),

  addRepairPart: (id: string, body: FleetRepairPartInput) =>
    api.post<ApiData<FleetRepairDetail>>(`/fleet/repair-requests/${id}/parts`, body),

  addRepairNote: (id: string, text: string) =>
    api.post<ApiData<FleetRepairDetail>>(`/fleet/repair-requests/${id}/notes`, { text }),

  // ── Customer-owned equipment ─────────────────────────────────────────────
  listCustomerOwned: (params?: FleetListParams) =>
    api.get<ApiData<ListWithChoices<FleetCustomerOwned, "status" | "customer" | "result" | "year" | "form">>>(
      `/fleet/customer-owned${q(params)}`,
    ),

  /** A new check is a record of its own; the older ones stay as they are. */
  addCustomerDeviceCheck: (id: string, body: { date: string; result: "PASS" | "FAIL"; nextDue?: string; location?: string; notes?: string }) =>
    api.post<ApiData<FleetCustomerOwned>>(`/fleet/customer-owned/${id}/checks`, body),

  markCustomerOwnedOutOfService: (id: string) =>
    api.post<ApiData<FleetCustomerOwned>>(`/fleet/customer-owned/${id}/out-of-service`, {}),

  getCustomerOwned: (id: string) =>
    api.get<ApiData<FleetCustomerOwned>>(`/fleet/customer-owned/${id}`),

  saveCustomerOwned: (
    body: {
      name: string;
      type?: string;
      customerName: string;
      customerId?: string;
      serial?: string;
      location?: string;
      operationalStatus?: string;
      nextDue?: string;
      lastInspected?: string;
      lastResult?: string;
      notes?: string;
      photoUrl?: string;
    },
    id?: string,
  ) =>
    id
      ? api.patch<ApiData<FleetCustomerOwned>>(`/fleet/customer-owned/${id}`, body)
      : api.post<ApiData<FleetCustomerOwned>>(`/fleet/customer-owned/records`, body),

  listStock: (params: Record<string, string | number | undefined>) =>
    api.get<
      ApiData<
        ListWithChoices<FleetInventoryLine, "truck" | "item" | "show" | "year"> & {
          places: Array<{ id: string; name: string; kind: string }>;
        }
      >
    >(`/fleet/trucks/stock${q(params)}`),

  trucksOverview: (noFormIn?: string) =>
    api.get<
      ApiData<{
        cells: FleetKpiCell[];
        cards: FleetPlaceCard[];
        employees: Array<{ id: string; name: string; assignedTruck: string | null }>;
      }>
    >(`/fleet/trucks${noFormIn ? `?noFormIn=${noFormIn}` : ""}`),

  assignTruck: (employeeId: string, truckName: string) =>
    api.post<ApiData<{ id: string; truck: string; message: string }>>(
      `/fleet/trucks/assign`,
      { employeeId, truckName },
    ),

  unassignTruck: (truckName: string) =>
    api.post<ApiData<{ updated: number; message: string }>>(`/fleet/trucks/unassign`, {
      truckName,
    }),

  truckChoices: () => api.get<ApiData<{ items: FleetTruckChoice[] }>>("/fleet/trucks/choices"),

  truckDetail: (id: string) =>
    api
      .get<ApiData<FleetTruckDetail>>(`/fleet/trucks/${id}`)
      .then(whole<FleetTruckDetail>({ card: {}, status: {}, children: [], trucks: [], equipmentRepairs: [], counts: {}, documents: [], inventory: [], audit: [], overrides: [], movements: [], employees: [] })),

  listTruckEquipmentJobs: (id: string, params: { q?: string; page: number; pageSize: number }) =>
    api.get<ApiList<FleetEquipmentJob>>(`/fleet/trucks/${id}/equipment-jobs${q(params)}`),

  addTruckDocument: (id: string, body: { name: string; url: string }) =>
    api.post<ApiData<{ id: string; name: string; url: string }>>(`/fleet/trucks/${id}/documents`, body),

  addTruckInventory: (
    id: string,
    body: { item: string; qty: number; minimum?: number | null; sku?: string; unit?: string; preferredVendor?: string },
  ) => api.post<ApiData<FleetInventoryItem>>(`/fleet/trucks/${id}/inventory`, body),

  updateTruckInventory: (
    id: string,
    itemId: string,
    body: {
      qty?: number;
      minimum?: number | null;
      sku?: string;
      preferredVendor?: string;
      tracked?: boolean;
    },
  ) => api.patch<ApiData<FleetInventoryItem>>(`/fleet/trucks/${id}/inventory/${itemId}`, body),

  moveTruckInventory: (id: string, itemId: string, body: { to: string; qty: number }) =>
    api.post<ApiData<{ from: string; to: string; item: string; qty: number }>>(
      `/fleet/trucks/${id}/inventory/${itemId}/move`,
      body,
    ),

  addTruckInventoryDocument: (
    id: string,
    itemId: string,
    body: { type?: string; name: string; url?: string },
  ) => api.post<ApiData<FleetInventoryItem>>(`/fleet/trucks/${id}/inventory/${itemId}/documents`, body),

  issueTruckInventory: (id: string, itemId: string, qty = 1) =>
    api.post<ApiData<{ id: string }>>(`/fleet/trucks/${id}/inventory/${itemId}/issue`, { qty }),

  moveTruckAsset: (id: string, body: { assetCode: string; to: string; why?: string; who?: string }) =>
    api.post<ApiData<{ message: string }>>(`/fleet/trucks/${id}/move`, body),

  markTruckAssetMissing: (
    id: string,
    body: { assetCode: string; assetLabel: string; value?: number; holder?: string },
  ) => api.post<ApiData<{ message: string }>>(`/fleet/trucks/${id}/missing`, body),

  listLocations: () =>
    api.get<ApiData<{ items: FleetLocationRecord[] }>>(`/fleet/trucks/locations`),

  getLocation: (id: string) =>
    api.get<ApiData<FleetLocationRecord>>(`/fleet/trucks/locations/${id}`),

  saveLocation: (body: FleetLocationInput, id?: string) =>
    id
      ? api.patch<ApiData<FleetLocationRecord>>(`/fleet/trucks/locations/${id}`, body)
      : api.post<ApiData<FleetLocationRecord>>(`/fleet/trucks/locations`, body),

  /** Every asset at once, for the forms that pick one. */
  listAssets: () =>
    api.get<ApiData<{ items: FleetAsset[] }>>(`/fleet/assets`),
  /** One page of the Assets list. */
  assetPage: (params: Record<string, string | number | undefined>) =>
    api.get<ApiData<ListWithChoices<FleetAsset, "status" | "issue" | "type" | "truck" | "condition"> & { all: number }>>(`/fleet/assets/list${q(params)}`),
  /** The types in use, for the forms. */
  assetTypes: () => api.get<ApiData<string[]>>(`/fleet/assets/types`),

  getAsset: (code: string) =>
    api.get<ApiData<FleetAssetDetail>>(`/fleet/assets/${encodeURIComponent(code)}`),

  // The asset page: header and Overview in one read, then one read per tab.
  getAssetOverview: (code: string) =>
    api.get<ApiData<FleetAssetOverview>>(`${assetPath(code)}/overview`).then(
      whole<FleetAssetOverview>({
        pictures: [], status: {}, use: { people: [] }, inspectionYears: [], reasons: [], checks: [], events: [], details: [], notRecorded: [], documents: [], notes: [],
        inspectionResults: {}, counts: {},
      }),
    ),
  getAssetNeighbors: (code: string) => api.get<ApiData<{ prev: string | null; next: string | null; position: number; total: number }>>(`${assetPath(code)}/neighbors`),
  listAssetInspections: (code: string, params: { result?: string; page: number; pageSize: number }) =>
    api.get<ApiList<FleetAssetInspection>>(`${assetPath(code)}/inspections${q(params)}`),
  listAssetCalibrations: (code: string, params: { page: number; pageSize: number }) =>
    api.get<ApiData<Paginated<FleetAssetCalibration> & { current: FleetAssetCurrentCalibration | null }>>(`${assetPath(code)}/calibrations${q(params)}`),
  getAssetRepairs: (code: string) => api.get<ApiData<{ repairs: FleetAssetRepair[]; maintenance: FleetAssetMaintenance[]; purchases: FleetAssetPurchase[] }>>(`${assetPath(code)}/repairs`),
  listAssetMoves: (code: string, params: { page: number; pageSize: number }) => api.get<ApiList<FleetAssetMove>>(`${assetPath(code)}/moves${q(params)}`),
  listAssetRentals: (code: string, params: { page: number; pageSize: number }) => api.get<ApiList<FleetAssetRental>>(`${assetPath(code)}/rentals${q(params)}`),
  listAssetJobs: (code: string, params: { q?: string; page: number; pageSize: number }) => api.get<ApiList<FleetAssetJob>>(`${assetPath(code)}/jobs${q(params)}`),
  listAssetPhotos: (code: string, params: { page: number; pageSize: number }) => api.get<ApiList<FleetAssetPhoto>>(`${assetPath(code)}/photos${q(params)}`),

  createAsset: (body: Partial<FleetAssetDraft> & { assetCode?: string }) =>
    api.post<ApiData<FleetAssetDetail>>(`/fleet/assets`, body),

  /** Only what is sent changes. */
  saveAsset: (code: string, body: Partial<FleetAssetDraft>) =>
    api.patch<ApiData<FleetAssetDetail>>(`/fleet/assets/${encodeURIComponent(code)}`, body),

  bulkAssets: (body: { codes: string[]; action: "MOVE" | "ASSIGN" | "OUT_OF_SERVICE"; to?: string; reason?: string }) =>
    api.post<ApiData<{ updated: number; message: string }>>(`/fleet/assets/bulk`, body),

  checkoutAsset: (
    code: string,
    body: { technician: string; due?: string; reference?: string },
  ) =>
    api.post<ApiData<FleetAssetDetail>>(`/fleet/assets/${encodeURIComponent(code)}/checkout`, body),

  checkInAsset: (code: string) =>
    api.post<ApiData<FleetAssetDetail>>(`/fleet/assets/${encodeURIComponent(code)}/check-in`, {}),

  rentalReports: (q?: string) =>
    api.get<ApiData<{ out: FleetRentalReport[]; returns: FleetRentalReport[]; returnsTotal: number }>>(
      `/fleet/assets/rental-reports${q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
    ),

  retireAsset: (code: string) =>
    api.post<ApiData<FleetAssetDetail>>(`/fleet/assets/${encodeURIComponent(code)}/retire`, {}),

  addAssetNote: (code: string, text: string) =>
    api.post<ApiData<FleetAssetDetail>>(`/fleet/assets/${encodeURIComponent(code)}/notes`, { text }),

  moveAsset: (
    code: string,
    body: { to: string; reason: string; newParentTruck?: string; checkedOutTo?: string; movedBy?: string; notes?: string },
  ) => api.post<ApiData<FleetAssetMoveResult>>(`/fleet/assets/${encodeURIComponent(code)}/move`, body),

  undoAssetMove: (code: string, body: { from: string; to: string }) =>
    api.post<ApiData<{ message: string }>>(`/fleet/assets/${encodeURIComponent(code)}/move/undo`, body),

  listUnaccounted: (params: Record<string, string | number | undefined>) =>
    api.get<ApiData<ListWithChoices<UnaccountedAsset, "status" | "truck" | "person">>>(`/fleet/unaccounted${q(params)}`),

  reportMissing: (body: {
    /** Taken from the client asset register when left out. */
    assetLabel?: string;
    assetCode: string;
    replacementValue?: number | null;
    lastTruck?: string;
    lastHolder?: string;
  }) => api.post<ApiData<UnaccountedAsset>>(`/fleet/unaccounted/report`, body),

  markRecovered: (id: string) =>
    api.post<ApiData<UnaccountedAsset>>(`/fleet/unaccounted/${id}/recover`, {}),

  writeOffUnaccounted: (id: string, reason: string) =>
    api.post<ApiData<UnaccountedAsset>>(`/fleet/unaccounted/${id}/write-off`, { reason }),
};

export type FleetListParams = {
  page?: number;
  pageSize?: number;
  q?: string;
  sort?: string;
  direction?: string;
  status?: string;
  result?: string;
  type?: string;
  asset?: string;
  parentTruck?: string;
  inspector?: string;
  from?: string;
  to?: string;
  hasLinkedRepair?: boolean;
  payrollBlocking?: boolean;
  overdueVsEta?: boolean;
  priority?: string;
  year?: string;
  form?: string;
  /** Customer-owned equipment: one customer's items. */
  customerId?: string;
  customerName?: string;
};

export type FleetKpiCell = {
  title: string;
  value: string;
  meta?: string;
  metaTone?: "muted" | "success";
  filterKey?: string;
};

export type FleetEmptyHint = {
  title: string;
  subtitle: string;
  actionLabel: string;
};

export type FleetChecklistItem = {
  label: string;
  detail: string;
  result: "PASS" | "FAIL" | string;
  note?: string;
};

export type FleetFinding = {
  label: string;
  detail?: string;
  failed?: boolean;
};

export type FleetInspection = {
  id: string;
  code: string;
  /** From the client's forms: read-only. */
  clientRecord?: boolean;
  assetCode: string;
  assetLabel: string;
  parentTruck: string | null;
  inspectorName: string;
  dateLabel: string | null;
  dueAt?: string | null;
  dueLabel: string | null;
  result: string;
  resultLabel: string;
  resultTone: string;
  status: string;
  statusLabel: string;
  statusTone: string;
  /** What came after a client's inspection that did not simply pass. */
  followUp?: "NO_NEWER_PASS" | "REPAIR_RAISED" | "PASSED_SINCE" | null;
  type: string | null;
  itemsFailed: number;
  itemsPassed?: number;
  checklistTotal?: number;
  findings: FleetFinding[];
  failedItems?: FleetFinding[];
  checklistItems?: FleetChecklistItem[];
  payrollBlocking: boolean;
  hasLinkedRepair: boolean;
  repairCode: string | null;
  workOrderCode: string | null;
  customerName: string | null;
  locationLabel: string | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  serial?: string | null;
  source?: string | null;
  sourceLabel?: string | null;
  findingsSummary?: string | null;
  photos?: Array<{
    caption?: string;
    takenAt?: string;
    gps?: string;
  }>;
  actionsTaken?: string[];
  version?: number;
  parentInspectionId?: string | null;
  reInspectionId?: string | null;
  reInspectionDueAt?: string | null;
  reInspectionDueLabel?: string | null;
  editReason?: string | null;
  editDetails?: string | null;
  editedBy?: string | null;
  editedAt?: string | null;
  /** The client's own result text on a handoff form (OUT OF SERVICE, FAIR, GOOD ...). */
  clientResult?: string | null;
  mileage?: number | null;
  notes?: Array<{ text: string; by: string; at: string }>;
  formName?: string | null;
  submissionNumber?: string | null;
  workOrderId?: string | null;
  /** Set when the stored serial looks like a phone number. */
  serialFlag?: string | null;
  inspectedAt?: string | null;
};

export type FleetInspectionDetail = FleetInspection & {
  correctiveActions: Array<{
    id: string;
    code: string;
    rootCause: string;
    description: string;
    assignedTo: string;
    dueAt: string | null;
    dueLabel: string | null;
    priority: string;
  }>;
  linkedRepair: {
    id: string;
    code: string;
    assetLabel: string;
    issue: string;
    status: string;
    statusLabel?: string;
    priority: string;
    vendorName?: string | null;
    etaLabel?: string | null;
  } | null;
  reInspection: {
    id: string;
    code: string;
    dueAt: string | null;
    dueLabel: string | null;
    status: string;
    inspectorName: string;
  } | null;
  correctiveActionRaised: boolean;
  /** What the filed form says about this one item; null when there is no form. */
  item: {
    /** FORM: the form is about this item only. ROW: one of its rows is this item's. null: the form does not say which. */
    match: "FORM" | "ROW" | null;
    /** How this item's own row names it. */
    description: string | null;
    photos: Array<{ url: string; caption: string }>;
    /** The comment of the whole form. */
    comment: string | null;
    formPhotoCount: number;
  } | null;
  /** The asset's newest inspection, when this one did not pass and that one is newer. */
  later: { id: string; inspectedAt: string; result: string } | null;
  /** The truck the form names; most of the client's forms name none. */
  truck: { name: string; href: string } | null;
  person: FleetNamedLink | null;
  customer: { id: string | null; name: string } | null;
  nextCode?: string;
  nav: {
    index: number;
    total: number;
    prevId: string | null;
    nextId: string | null;
    orderLabel: string;
  };
  lockedFields: string[];
  editReasons: string[];
};

export type FleetCalibration = {
  id: string;
  code: string;
  /** From the client's forms: read-only. */
  clientRecord?: boolean;
  assetCode: string;
  assetLabel: string;
  model: string;
  serial: string | null;
  parentTruck: string | null;
  lastCalAt: string | null;
  nextDueAt: string | null;
  dateLabel: string | null;
  dueLabel: string | null;
  result: string;
  resultLabel: string;
  resultTone: string;
  status: string;
  statusLabel: string;
  statusTone: string;
  /** null = interval not in the source data */
  frequencyDays: number | null;
};

export type FleetCalibrationReading = {
  gas: string;
  reading?: string;
  expected?: string;
  result?: string;
};

export type FleetCalibrationDetail = FleetCalibration & {
  /** The day the client's form gives, when another one was set in the app. */
  formDate?: string | null;
  person: FleetNamedLink | null;
  customerLink: FleetNamedLink | null;
  truckHref: string | null;
  daysLeft: number | null;
  frequencyLabel: string;
  method: string;
  technician: string;
  lot: string;
  lotExpiry: string;
  calType: string;
  notes: string;
  bumpGas: string;
  bumpResponse: string;
  bumpResult: string;
  certificateUrl: string;
  photoUrl: string;
  readings: FleetCalibrationReading[];
  edits: Array<{ at: string; reason: string; by?: string }>;
  sensors: Array<{ gas: string; range: string; alarmLow: string; alarmHigh: string }>;
  previous: { code: string; dateLabel: string | null; resultLabel: string } | null;
  /** A newer calibration of the same asset (this one is then only its history). */
  newer?: { code: string; dateLabel: string | null } | null;
  /** The client's calibration form: name, submission number, customer and work order. */
  sourceForm?: string;
  submissionNumber?: string;
  customer?: string;
  woNumber?: string;
  history?: Array<{ date: string; result: string; technician: string; customer: string }>;
  bump: { code: string; dateLabel: string | null; resultLabel: string } | null;
  linkedInspection: {
    code: string;
    dateLabel: string | null;
    resultLabel: string;
    afterCalibration: boolean;
  } | null;
  nav: { index: number; total: number; prevCode: string | null; nextCode: string | null };
};

export type FleetCalibrationDraft = {
  assetCode: string;
  assetLabel?: string;
  result?: string;
  lastCalAt?: string;
  frequencyDays?: number;
  method?: string;
  technician?: string;
  lot?: string;
  calType?: string;
  parentTruck?: string;
  serial?: string;
  model?: string;
  lotExpiry?: string;
  notes?: string;
  bumpGas?: string;
  bumpResponse?: string;
  bumpResult?: string;
  certificateUrl?: string;
  photoUrl?: string;
  overrideReason?: string;
  readings?: FleetCalibrationReading[];
  reason?: string;
};

export type FleetRepair = {
  id: string;
  code: string;
  /** From the client's repair requests: what they wrote is read-only. */
  clientRecord?: boolean;
  assetCode: string;
  assetLabel: string;
  issue: string;
  parentTruck: string | null;
  priority: string;
  priorityLabel: string;
  priorityTone: string;
  status: string;
  statusLabel: string;
  statusTone: string;
  vendorName: string | null;
  vendor: string | null;
  assignedName: string | null;
  etaLabel: string | null;
  dateLabel: string | null;
  overdueVsEta: boolean;
  purchaseOrder: string | null;
  contactPhone: string | null;
  inspectionCode: string | null;
  daysOpen?: number | null;
  reportedBy?: string | null;
  etaAt?: string | null;
  reportedAt?: string | null;
};

export type FleetRepairPart = {
  id: string;
  name: string;
  sku?: string;
  orderedAt?: string;
  vendor?: string;
  cost?: number | null;
  po?: string;
  expectedAt?: string;
  workOrder?: string;
  customer?: string;
  billable?: boolean;
  links?: RecordPages | null;
};

export type FleetRepairEvent = {
  id: string;
  label: string;
  at: string;
  by?: string;
};

export type FleetRepairDetail = FleetRepair & {
  links: RecordPages;
  serial: string | null;
  category: string | null;
  location: string | null;
  notes: string | null;
  photos: Array<{ id: string; url: string; name: string }>;
  parts: FleetRepairPart[];
  timeline: FleetRepairEvent[];
  /** The client's "Repairs made" text, kept as written. */
  resolution: string | null;
  /** The Resolve dialog's outcome pick. */
  outcome?: string | null;
  issueType?: string | null;
  serialFlag?: string | null;
  resolvedBy: string | null;
  actualCost: number | null;
  /** The cost is on the client's form: it can't be changed. */
  clientCost?: boolean;
  partsUsed: string | null;
  returnTo: string | null;
  requiresReinspection: boolean;
  closeFollowUp: boolean;
  inspectionId: string | null;
  peers: string[];
};

export type FleetRepairCreate = {
  assetCode: string;
  assetLabel?: string;
  serial?: string;
  parentTruck?: string;
  location?: string;
  issue: string;
  issueType?: string;
  priority?: string;
  category?: string;
  vendorName?: string;
  assignedName?: string;
  etaLabel?: string;
  /** ETA yard day "YYYY-MM-DD". */
  etaAt?: string;
  /** Reported yard day "YYYY-MM-DD". */
  reportedAt?: string;
  notes?: string;
  inspectionCode?: string;
  photoUrls?: string[];
  estimatedCost?: number;
  partsNeeded?: string;
  expectedDowntime?: string;
  reportedBy?: string;
};

export type FleetRepairPartInput = {
  name: string;
  sku?: string;
  vendor?: string;
  cost?: number;
  po?: string;
  expectedAt?: string;
  workOrder?: string;
  customer?: string;
  billable?: boolean;
};

export type FleetRepairResolve = {
  resolution?: string;
  resolvedBy?: string;
  actualCost?: number;
  partsUsed?: string;
  returnTo?: string;
  requiresReinspection?: boolean;
  closeFollowUp?: boolean;
};

export type FleetInventoryItem = {
  id: string;
  item: string;
  qty: number;
  /** null = no minimum (par level) set. */
  minimum?: number | null;
  /** "YYYY-MM-DD" the line was last counted. */
  countedAt?: string;
  /** The client's free-text count ("1/2 a roll"). */
  countNote?: string;
  /** What the technician's form said, once the office has written another number. */
  formCount?: { qty: number; note?: string; countedAt?: string };
  sku?: string;
  unit?: string;
  preferredVendor?: string;
  tracked?: boolean;
  documents?: Array<{ id: string; type: string; name: string; url?: string }>;
};

export type FleetAsset = {
  id: string;
  assetLabel: string;
  /** What the asset page calls it. */
  name?: string;
  assetCode: string;
  equipmentType: string;
  serial?: string;
  model?: string;
  status: string;
  statusLabel: string;
  statusTone: string;
  readiness: number | null;
  calibration: string;
  calibrationTone?: string;
  repair: string;
  repairTone?: string;
  parentTruck?: string | null;
  location?: string | null;
  exceptions?: string[];
  exception?: string | null;
  exceptionLabel?: string | null;
  exceptionTone?: string | null;
  valueLabel?: string | null;
  blockingDispatch?: boolean;
  /** Can it be checked out, in words: "Yes", "Yes, with a warning: ..." or "No: ...". */
  checkoutLabel?: string;
  /** The day its latest calibration runs out (YYYY-MM-DD). */
  calibrationDueOn?: string | null;
  lastInspectedOn?: string | null;
  condition?: string;
  inspectionId: string | null;
  calibrationId?: string | null;
  repairId?: string | null;
  lastCalibration?: string | null;
  nextDue?: string | null;
  dueDays?: number | null;
  holder?: string | null;
  checkoutDue?: string | null;
  checkedOutAt?: string | null;
  unaccountedId?: string | null;
  /** Not confirmed: the day it was last seen. Missing: the day it was reported. */
  markedOn?: string | null;
  lastSeenBy?: string | null;
  checkoutRef?: string | null;
  lastCheckInAt?: string | null;
  dailyRate?: number | null;
  rentalVendor?: string | null;
  replacementValue?: number | null;
};

/** A CHECKING OUT / CHECKING IN line from the client's rental check in/out forms. */
export type FleetRentalReport = {
  assetCode: string;
  date: string;
  direction: string;
  customer: string;
  workOrder: string | null;
  condition: string;
  submission: string;
};

export type FleetInventoryLine = {
  id: string;
  placeId: string;
  place: string;
  kind: string;
  item: string;
  sku: string;
  unit: string;
  qty: number;
  minimum: number | null;
  status: string;
  statusTone: string;
  vendor: string;
  docs: number;
  countedAt: string | null;
  countNote: string | null;
  tracked: boolean;
  countedBy: string | null;
  person: { name: string; id: string | null } | null;
  formNumber: string | null;
  formHref: string | null;
  formCount: { qty: number; note?: string; countedAt?: string } | null;
};

export type FleetAssetKind = "ASSET" | "RENTAL" | "CONSUMABLE" | "EXTINGUISHER";

export type FleetAssetClock = {
  test: string;
  lastDone: string;
  interval: string;
  nextDue: string;
  result: string;
};

export type FleetAssetDocument = {
  id: string;
  type: string;
  name: string;
  url: string;
  expiry: string;
  status: string;
};

export type FleetAssetDraft = {
  kind: FleetAssetKind;
  name: string;
  category: string;
  serial: string;
  manufacturer: string;
  model: string;
  home: string;
  technician: string;
  status: string;
  replacementValue: number | null;
  purchaseDate: string;
  purchaseOrder: string;
  vendor: string;
  warrantyExpires: string;
  rentalAgreement: string;
  rentalVendor: string;
  dailyRate: number | null;
  rentalStart: string;
  contractedReturn: string;
  quantity: number | null;
  minimum: number | null;
  unit: string;
  unitCost: number | null;
  preferredVendor: string;
  lastPurchaseOrder: string;
  condition: string;
  sizeClass: string;
  agent: string;
  clocks: FleetAssetClock[];
  photoUrl: string | null;
  documents: FleetAssetDocument[];
  notes: string;
  calibrationRequired: string;
  calibrationDate: string;
  calibrationInterval: string;
  nextCalibrationDue: string;
  bumpTestDate: string;
  bumpResult: string;
  sensors: Array<{ gas: string; range: string; alarmLow: string; alarmHigh: string }>;
  cylinderSize: string;
  cylinderMaterial: string;
};

export type FleetAssetPlace = {
  id: string;
  name: string;
  kind: string;
  unit: string;
  driver: string | null;
  assets: number;
  readiness: number | null;
};

export type FleetAssetDetail = {
  asset: FleetAssetDraft & {
    assetCode: string;
    calibration: string;
    repairCode: string | null;
    repairId: string | null;
    holder: string | null;
    equipmentType: string;
    checkedOutTo: string;
    readiness: number | null;
    exists: boolean;
    noteLog: Array<{ id: string; text: string; at: string }>;
  };
  from: FleetAssetPlace | null;
  places: FleetAssetPlace[];
  employees: Array<{ id: string; name: string }>;
};

/** A name from the client's forms; the id is there when it is one known record. */
export type FleetNamedLink = { name: string; id: string | null };
type FleetPlaceLink = { name: string; href: string };
export type FleetCheckState = "pass" | "warn" | "fail" | "none";

export type FleetAssetReason = {
  key: string;
  title: string;
  found: string | null;
  date: string | null;
  person: FleetNamedLink | null;
  source: string;
  href: string | null;
  effect: "block" | "warn";
};

export type FleetAssetCheck = {
  key: string;
  label: string;
  state: FleetCheckState;
  answer: string;
  detail: string | null;
  date: string | null;
  person: FleetNamedLink | null;
  source: string;
  href: string | null;
  tab?: string;
};

export type FleetAssetEvent = {
  id: string;
  kind: "REPAIR" | "MOVE" | "CHECKOUT" | "CALIBRATION" | "INSPECTION" | "JOB";
  title: string;
  detail: string | null;
  date: string;
  person: FleetNamedLink | null;
  result: { label: string; state: FleetCheckState } | null;
  href: string | null;
};

export type FleetAssetOverview = {
  code: string;
  name: string;
  category: string;
  serial: string | null;
  model: string;
  photoUrl: string | null;
  /** Pictures that show this asset alone, newest first. */
  pictures: Array<{ url: string; form: string; date: string; number: string }>;
  imported: boolean;
  status: { key: string; label: string; tone: string };
  home: FleetPlaceLink | null;
  /** Set for a vehicle: its own truck page. */
  truckPage: string | null;
  driver: { id: string; name: string } | null;
  checkedOut: { person: FleetNamedLink | null; since: string; due: string; reference: string } | null;
  /** Why check-out would be refused; null when it is open. */
  checkoutOff: string | null;
  openRepairId: string | null;
  /** The open Unaccounted Equipment case, reported missing or not confirmed. */
  caseId: string | null;
  replacementValue: number | null;
  lastInspection: { id: string; date: string | null; answer: string; state: FleetCheckState } | null;
  /** Null when the asset is not something that gets calibrated. */
  calibrationDue: { date: string | null; overdue: boolean; basis: string } | null;
  /** Where it is: the truck it is listed on, and the one the last form saw it on. Null for a vehicle, or when nothing names a truck. */
  where: {
    listed: FleetPlaceLink | null;
    seenOn: FleetPlaceLink | null;
    since: string | null;
    /** Forms in a row that saw it there. */
    times: number;
    differs: boolean;
    last: { date: string; form: string; href: string | null } | null;
  } | null;
  use: {
    lastYear: number;
    lastJob: { code: string; href: string; date: string | null; customer: string | null } | null;
    /** The last people who inspected it. */
    people: Array<{ person: FleetNamedLink | null; date: string | null; count: number }>;
  };
  inspectionYears: Array<{ year: string; passed: number; failed: number; other: number }>;
  reasons: FleetAssetReason[];
  checks: FleetAssetCheck[];
  events: FleetAssetEvent[];
  details: Array<{ label: string; value: string; href: string | null }>;
  notRecorded: string[];
  documents: FleetAssetDocument[];
  notes: Array<{ id: string; text: string; at: string }>;
  inspectionResults: Record<string, number>;
  counts: {
    inspections: number;
    calibrations: number;
    repairs: number;
    maintenance: number;
    purchases: number;
    moves: number;
    rentals: number;
    jobs: number;
    /** Pictures of this asset alone, as many as `pictures`. */
    photos: number;
    /** The other pictures on the forms that name it. */
    otherPhotos: number;
    notes: number;
  };
};

export type FleetAssetInspection = {
  id: string;
  number: string;
  form: string;
  date: string | null;
  answer: string;
  state: FleetCheckState;
  /** The client's own word for the result. */
  marked: string | null;
  finding: string | null;
  person: FleetNamedLink | null;
  truck: FleetPlaceLink | null;
  job: { code: string; href: string | null; customer: string | null; customerHref: string | null } | null;
};

export type FleetAssetCalibration = {
  id: string;
  /** Null for an older line that has no calibration page of its own. */
  code: string | null;
  date: string;
  result: string;
  person: FleetNamedLink | null;
  customer: FleetNamedLink | null;
  form: string | null;
  number: string | null;
  job: { code: string; href: string } | null;
};

export type FleetAssetCurrentCalibration = {
  code: string;
  last: string | null;
  due: string | null;
  result: string;
  frequencyDays: number | null;
  status: string;
  overdue: boolean;
  basis: string;
};

export type FleetAssetRepair = {
  id: string;
  code: string;
  issue: string;
  status: string;
  date: string;
  vendor: string | null;
  done: string | null;
  cost: number | null;
};

/** A repair of something on a truck. */
export type FleetEquipmentRepair = FleetAssetRepair & { asset: string; assetName: string };

export type FleetAssetMaintenance = {
  date: string;
  description: string;
  cost: number | null;
  mileage: number | null;
  person: FleetNamedLink | null;
  number: string;
};

export type FleetAssetPurchase = {
  id: string;
  number: string | null;
  date: string | null;
  vendor: string | null;
  item: string | null;
  total: number | null;
};

export type FleetAssetMove = {
  id: string;
  source: "app" | "client";
  from: FleetPlaceLink | null;
  to: FleetPlaceLink | null;
  date: string;
  person: FleetNamedLink | null;
  why: string | null;
  number: string | null;
  href: string | null;
};

export type FleetAssetRental = {
  id: string;
  title: string;
  date: string;
  condition: string;
  number: string;
  job: { code: string; href: string | null } | null;
  customer: FleetNamedLink | null;
};

/** A job that names equipment kept on a truck; `assets` are the pieces it names. */
export type FleetEquipmentJob = FleetAssetJob & { assets: string[] };

export type FleetAssetJob = {
  id: string;
  code: string;
  status: string;
  /** The status as the job's own page words it, and a client job's label (lib/job-label). */
  shownStatus?: string | null;
  jobLabel?: "NO_PAPERWORK" | "SCHEDULED" | null;
  date: string | null;
  customer: { id: string; name: string } | null;
  location: { id: string; name: string } | null;
};

export type FleetAssetPhoto = { url: string; formName: string | null; columnName: string | null };

export type FleetAssetMoveResult = {
  message: string;
  assetCode: string;
  assetLabel: string;
  from: string;
  fromId: string | null;
  to: string;
  toId: string;
  readinessBefore: number | null;
  readinessAfter: number | null;
  repairCode: string | null;
};

/** A piece of equipment on a truck: its row in the Assets list, with its latest forms. */
export type FleetTruckAsset = FleetAsset & {
  /** What the asset page calls it. */
  name: string;
  exceptions: string[];
  lastInspection: { id: string; form: string; result: string; date: string | null; by: FleetNamedLink | null } | null;
  registerStatus: string | null;
  reviewNote: string | null;
};

export type FleetTruckMove = { id: string; asset: string; from: string; to: string; person: FleetNamedLink | null; when: string; why: string; source: "app" | "client" };

/** A current truck a job can be given, with what needs attention on it. */
export type FleetTruckChoice = {
  name: string;
  model: string | null;
  driver: string | null;
  status: { key: string; label: string; tone: string };
  problems: Record<string, number>;
  shortStock: number;
};

export type FleetTruckDetail = {
  card: FleetPlaceCard;
  status: { key: string; label: string; tone: string };
  children: FleetTruckAsset[];
  trucks: Array<{ id: string; name: string; unit: string }>;
  prevId: string | null;
  nextId: string | null;
  index: number;
  total: number;
  technician: string | null;
  driver: { id: string; name: string } | null;
  baseLocation: string | null;
  photoUrl?: string | null;
  model: string | null;
  vin: string | null;
  plate: string | null;
  recalls: string | null;
  inService: string | null;
  equipmentRepairs: FleetEquipmentRepair[];
  /** `jobs`: the truck itself was on them; `equipmentJobs`: only equipment kept on it was. */
  counts: { jobs: number; equipmentJobs: number };
  documents: Array<{ id: string; name: string; url: string; at: string }>;
  inventory: FleetInventoryItem[];
  audit: Array<{ id: string; field: string; from: string; to: string; who: string; when: string }>;
  /** Dispatch checks of this truck that a manager let past. */
  overrides: Array<{ id: string; passed: string; job: { id: string; code: string }; day: string; reason: string | null; who: string; when: string }>;
  movements: FleetTruckMove[];
  employees: Array<{ id: string; name: string; assignedTruck: string | null }>;
  location: FleetLocationRecord | null;
  /** The client's truck register and the latest vehicle inspection form. */
  register: {
    vehicleInspection: string | null;
    vehicleInspectionId: string | null;
    inspectedByLink: FleetNamedLink | null;
    vehicleMileage: string | null;
    lastOilChange: string | null;
    /** The day of the earlier inspection that says so. */
    lastOilChangeFrom: string | null;
    /** The latest form gives a day after the form itself. */
    lastOilChangeTyped: string | null;
    registrationCurrent: string | null;
    maintenanceDone: string | null;
    serviceRecalls: string | null;
    lastInventory: string | null;
    lastInventoryId: string | null;
    submittedByLink: FleetNamedLink | null;
    mileage: number | null;
    assetsConfirmed: number | null;
    assetsUnconfirmed: number | null;
    inventoriesThisYear: number | null;
    assetsIdentified: number | null;
    linesOnLastInventory: number | null;
    linesWithoutAsset: number | null;
    extraEquipment: string | null;
    missingEquipment: string | null;
    outOfService: number | null;
    openRepair: string | null;
  } | null;
};

export type FleetLocationRecord = {
  id: string;
  slug?: string;
  name: string;
  type: string;
  address: string | null;
  city: string | null;
  state: string | null;
  latitude: number | null;
  longitude: number | null;
  responsibleName: string | null;
  accessHours: string | null;
  maxCapacity: number | null;
  bayCount: number | null;
  emergencyContact: string | null;
  status: string;
  notes: string | null;
  assets?: number;
  repairs?: number;
  lastAudit?: string | null;
  cardStatus?: string;
};

export type FleetLocationInput = {
  name: string;
  type: string;
  address?: string;
  city?: string;
  state?: string;
  latitude?: number;
  longitude?: number;
  responsibleName?: string;
  accessHours?: string;
  maxCapacity?: number;
  bayCount?: number;
  emergencyContact?: string;
  status?: string;
  notes?: string;
};

export type FleetPlaceCard = {
  id: string;
  kind: "TRUCK" | "LOCATION";
  name: string;
  unit: string;
  driver: string | null;
  site: string | null;
  readiness: number | null;
  assets: number;
  repairs: number;
  calibExpired: number;
  inspFailed: number;
  lastAudit: string | null;
  status: string;
  statusLabel: string;
  /** A truck number only old forms use: not counted, but its page still opens. */
  old: boolean;
  /** Trucks list: the status the truck page shows, and the problems of the equipment on it with how many pieces have each. */
  truck?: {
    key: string;
    label: string;
    tone: string;
    ready: number;
    total: number;
    problems: Record<string, number>;
    shortStock: number;
    /** The latest inventory or inspection of the truck itself. */
    lastForm: { id: string; day: string } | null;
    /** No truck form in the month asked for. */
    noForm: boolean;
  } | null;
  /** Latest front picture from the client's truck inspections. */
  photoUrl?: string | null;
};

export type UnaccountedAsset = {
  id: string;
  assetLabel: string;
  assetCode: string;
  /** Null when nobody has given one; valueLabel is then "—". */
  replacementValue: number | null;
  valueLabel: string;
  lastTruck: string | null;
  lastHolder: string | null;
  /** Who last recorded it (client register "Last Inspected By"). */
  lastSeenBy: string | null;
  markedOn: string | null;
  /** YYYY-MM-DD */
  markedDay: string;
  truckHref: string | null;
  personHref: string | null;
  /** Only the client's register raised it: not on its truck's last inventory. Nobody reported it missing. */
  unconfirmed: boolean;
  locateDays: number;
  daysLeft: number;
  locateLabel: string;
  status: string;
  statusLabel: string;
  statusTone: string;
  chargeMethod: string | null;
  chargeReason: string | null;
  notifyTechnician: boolean;
  chargedAmount: number | null;
  history: Array<{ at: string; entry: string }>;
  message?: string;
};

export type CustomerDeviceCheck = {
  id: string;
  code: string;
  lastInspectionAt: string | null;
  lastInspectionResult: string | null;
  nextDueAt: string | null;
  checkedBy: string | null;
  notes: string;
  formHref: string | null;
  submissionNumber: string | null;
};

export type FleetCustomerOwned = {
  id: string;
  code: string;
  description: string;
  customerId: string | null;
  customerName: string;
  wellSite: string;
  /** List rows only: the customer's site that wellSite names, when there is exactly one. */
  locationId?: string | null;
  county: string | null;
  lastInspectionResult: string | null;
  dateLabel: string | null;
  dueLabel: string | null;
  status: string;
  statusLabel: string;
  statusTone: string;
  type: string | null;
  model: string | null;
  serial: string | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  formName?: string;
  /** The filed form's page. */
  formHref?: string | null;
  checkedBy?: string | null;
  /** From the client's own forms: what they say stays as it is. */
  clientRecord?: boolean;
  /** The record page only: every check of this device, newest first. */
  checks?: CustomerDeviceCheck[];
  /** The owner as typed on the client's form (customerName is the linked CRM customer). */
  formCustomerName?: string;
  submissionNumber?: string | null;
  deviceCount?: number | null;
  notes?: string;
  photoUrl?: string;
  operationalStatus?: string;
  lastInspectionAt?: string | null;
  nextDueAt?: string | null;
};
