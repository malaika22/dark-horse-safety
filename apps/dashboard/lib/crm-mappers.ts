import type { DashboardBadgeVariant } from "@dark-horse-safety/ui";
import type {
  CrmContact,
  CrmCustomerListItem,
  CrmEodReport,
  CrmFormRule,
  CrmLocation,
  CrmPricingRule,
  CrmQuote,
  CrmRequirement,
  CrmRouteRule,
  CrmSalesActivity,
  CrmUserRef,
} from "@/lib/crm-api";
import type {
  ContactRow,
  CustomerRow,
  EodReportRow,
  FormRuleRow,
  LocationCard,
  PricingRuleRow,
  RequirementRow,
  RouteLocationCard,
  RouteRuleRow,
  SalesActivityRow,
  StatusBadge,
} from "@/features/crm/crm-types";
import { formatPhone } from "@/lib/crm-ui";
import { activityKind, activityPurpose, activityResult } from "@/lib/sales-activity-words";
import { formatYardDate, formatYardTime } from "@/lib/yard-time";
import { addDaysYmd, yardTodayYmd, yardYmd } from "@/lib/yard-time";

function titleCaseStatus(status: string) {
  return status
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function statusBadge(status: string): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  const label = titleCaseStatus(status);
  const s = status.toUpperCase();
  if (["ACTIVE", "COMPLETE", "SUBMITTED", "WON", "SENT", "MET"].includes(s)) {
    return { label, variant: "success" };
  }
  if (["LATE", "PENDING", "NEEDS_REVIEW", "DRAFT", "OPEN"].includes(s)) {
    return { label: s === "LATE" ? "Late" : label, variant: "warning" };
  }
  if (["IN_PROGRESS"].includes(s)) {
    return { label, variant: "offline" };
  }
  if (["INACTIVE", "ARCHIVED", "EXPIRED", "LOST", "ON_HOLD"].includes(s)) {
    return { label, variant: s === "ON_HOLD" ? "billing" : "error" };
  }
  return { label, variant: "neutral" };
}

function userName(user?: CrmUserRef | null) {
  if (!user) return "—";
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name || user.email || "—";
}

// Yard (Texas) day; formatYardDate already keeps a date-only value's UTC day, so `_timeZone` is no longer needed.
function fmtDate(value?: string | null, _timeZone?: string) {
  return formatYardDate(value, { month: "short", day: "2-digit", year: "numeric" });
}

/** Imported sales activities carry a date only, stored as UTC midnight: there is no time, and the day is the UTC day. */
export function isDateOnlyActivity(iso?: string | null) {
  return Boolean(iso?.endsWith("T00:00:00.000Z"));
}

function money(value?: string | number | null) {
  if (value == null || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(n)) return String(value);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    // Cents only when there are any: $120, $1.20.
    minimumFractionDigits: n % 1 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(n);
}

export function mapCustomerRow(c: CrmCustomerListItem): CustomerRow {
  const primaryContact =
    c.contacts?.find((x) => x.isPrimary)?.fullName ?? "—";
  const locationWell = c.locations?.[0]?.name ?? "—";
  const requirements = (c.requirements ?? []).map((r) => ({
    label: r.name.toUpperCase(),
    variant:
      r.enforcementLevel === "HARD_GATE"
        ? ("error" as const)
        : statusBadge(r.status).variant,
  }));
  const routeGps = (c.routeRules ?? []).map((r) => {
    if (r.gpsRequired) {
      return {
        label: (r.routeLabel?.trim() || "GPS REQUIRED").toUpperCase(),
        variant: "success" as const,
      };
    }
    if (r.geofenceRadius) {
      return {
        label: `GEOFENCE ${r.geofenceRadius}`.toUpperCase(),
        variant: "offline" as const,
      };
    }
    return {
      label: (r.routeLabel?.trim() || statusBadge(r.status ?? "ACTIVE").label).toUpperCase(),
      variant: statusBadge(r.status ?? "ACTIVE").variant,
    };
  });

  return {
    id: c.id,
    name: c.name,
    // The client knows customers by their NetSuite ID; customers not in NetSuite keep our code.
    code: c.netsuiteId || c.code,
    accountOwner: c.assignedRep ? userName(c.assignedRep) : c.accountOwnerName || "—",
    status: statusBadge(c.status),
    primaryContact,
    openJobs: c.openJobs ?? 0,
    locations: c._count?.locations ?? c.locations?.length ?? 0,
    locationWell,
    requirements,
    routeGps,
    createdAt: fmtDate(c.createdAt),
    lastActivity: fmtDate(c.lastActivityAt),
    msaExpiry: fmtDate(c.msaExpiry),
    figures: c.figures ?? null,
  };
}

export function mapContactRow(c: CrmContact): ContactRow {
  return {
    id: c.id,
    name: c.fullName,
    code: c.code,
    customer: c.primaryCustomer?.name ?? "—",
    primaryCustomerId: c.primaryCustomerId ?? c.primaryCustomer?.id ?? undefined,
    role: c.roleTitle ?? "—",
    email: c.email ?? "—",
    phone: formatPhone(c.mobile ?? c.officePhone) || "—",
    location: c.locationLabel ?? "—",
    primary: c.isPrimary ? "Primary" : "Secondary",
    status: statusBadge(c.status),
    lastActivity: fmtDate(c.lastActivityAt),
    assignedRep: userName(c.assignedRep),
    hasEmail: Boolean(c.email),
    hasPhone: Boolean(c.mobile || c.officePhone),
    photoUrl: c.photoUrl ?? null,
  };
}

export function mapLocationCard(l: CrmLocation): LocationCard {
  const hasCoords = l.latitude != null && l.longitude != null;
  const gpsMissing =
    !hasCoords ||
    /missing|not set|unset|offline/i.test(l.gpsStatus ?? "");
  const gpsSet = !gpsMissing;
  const hasGeo = Boolean(l.geofenceRadius?.trim());
  const hasApi = Boolean(l.apiNumber?.trim());
  const score = [gpsSet, hasGeo, hasApi].filter(Boolean).length;
  const reqMet =
    score === 3 ? "MET" : score === 0 ? "MISSING" : ("PARTIAL" as const);
  const lastVisited = l.lastVisitedAt ?? null;
  const route = l.routeRules?.[0];

  return {
    id: l.id,
    name: l.name,
    customer: l.customer?.name ?? "—",
    customerId: l.customerId ?? l.customer?.id,
    city: l.city ?? ([l.county, l.state].filter(Boolean).join(", ") || "—"),
    openJobs: l.openJobs ?? 0,
    gpsStatus: gpsMissing ? "GPS Missing" : "GPS Set",
    gpsSet: !gpsMissing,
    geofenceRadius: l.geofenceRadius ?? undefined,
    latitude: l.latitude,
    longitude: l.longitude,
    lastVisited,
    clientLastJob: l.clientLastJobDate ?? null,
    reqMet,
    apiNumber: l.apiNumber,
    siteContact: l.siteContact,
    notes: l.accessNotes,
    county: l.county,
    state: l.state,
    routeLabel: route?.routeLabel ?? route?.code ?? null,
    status: statusBadge(l.status),
  };
}

function shortUserName(user?: CrmUserRef | null) {
  if (!user) return "—";
  const first = user.firstName?.trim();
  const last = user.lastName?.trim();
  if (first && last) return `${first.charAt(0)}. ${last}`.toUpperCase();
  return (first || last || user.email || "—").toUpperCase();
}

function fmtIsoDate(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toISOString().slice(0, 10);
}

function pricingStatusBadge(
  status: string,
  approvalStatus?: string | null,
): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  if ((approvalStatus ?? "").toUpperCase() === "PENDING") {
    return { label: "Pending approval", variant: "warning" };
  }
  const label = titleCaseStatus(status);
  const s = status.toUpperCase();
  if (s === "ACTIVE") return { label, variant: "success" };
  if (s === "EXPIRED") return { label, variant: "employee" };
  if (s === "PENDING" || s === "DRAFT" || s === "NEEDS_REVIEW") {
    return { label, variant: "offline" };
  }
  return statusBadge(status);
}

export function mapPricingRuleRow(r: CrmPricingRule): PricingRuleRow {
  return {
    id: r.id,
    customer: r.customer?.name ?? "—",
    customerId: r.customerId ?? r.customer?.id,
    code: r.code,
    service: r.serviceItem,
    status: pricingStatusBadge(r.status, r.approvalStatus),
    rate: money(r.rate),
    unit: r.unit ?? "—",
    effective: fmtIsoDate(r.effectiveFrom),
    expires: fmtIsoDate(r.effectiveTo),
    owner: shortUserName(r.owner),
    ownerId: r.ownerId ?? null,
    approvalStatus: r.approvalStatus ?? null,
  };
}

export function mapRequirementRow(r: CrmRequirement): RequirementRow {
  return {
    id: r.id,
    customer: r.customer?.name ?? "—",
    customerId: r.customerId ?? r.customer?.id,
    code: r.code,
    requirement: r.name,
    status: requirementStatusBadge(r),
    type: (r.requirementType ?? "—").toUpperCase(),
    enforcement: requirementEnforcementBadge(r.enforcementLevel),
    owner: shortUserName(r.owner),
    due: fmtIsoDate(r.dueDate),
    evidence: requirementEvidenceBadge(r),
  };
}

function requirementStatusBadge(r: CrmRequirement): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  const s = (r.status ?? "").toUpperCase();
  // Compare yard days, the same window as the API's Expiring KPI.
  const due = yardYmd(r.dueDate);
  const today = yardTodayYmd();
  const docsNeeded = Boolean(r.docsRequired || r.evidenceRequired);

  if (s === "EXPIRED" || (due && due >= today && due <= addDaysYmd(today, 30))) {
    return { label: "EXPIRING", variant: "warning" };
  }
  if (docsNeeded && s !== "COMPLETE") {
    return { label: "MISSING", variant: "error" };
  }
  if (s === "NEEDS_REVIEW") {
    return { label: "NEEDS REVIEW", variant: "warning" };
  }
  if (s === "COMPLETE" || s === "ACTIVE") {
    return { label: "MET", variant: "success" };
  }
  return { label: "NOT MET", variant: "error" };
}

function requirementEvidenceBadge(r: CrmRequirement): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  const s = (r.status ?? "").toUpperCase();
  // Overdue from the day after the due day (yard time), not from UTC midnight.
  const due = yardYmd(r.dueDate);
  const docsNeeded = Boolean(r.docsRequired || r.evidenceRequired);

  if (due && due < yardTodayYmd() && s !== "COMPLETE") {
    return { label: "OVERDUE", variant: "error" };
  }
  if (!docsNeeded || s === "COMPLETE" || Boolean(r.evidenceUrl?.trim())) {
    return { label: "ON FILE", variant: "success" };
  }
  if (s === "PENDING" || s === "NEEDS_REVIEW" || s === "IN_PROGRESS") {
    return { label: "PENDING", variant: "warning" };
  }
  return { label: "MISSING", variant: "error" };
}

function requirementEnforcementBadge(level?: string | null): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  const s = (level ?? "").toUpperCase();
  if (s === "HARD_GATE") return { label: "HARD GATE", variant: "error" };
  if (s === "SOFT_GATE") return { label: "WARNING", variant: "warning" };
  return { label: "INFORMATIONAL", variant: "neutral" };
}

export function mapFormRuleRow(r: CrmFormRule): FormRuleRow {
  return {
    id: r.id,
    customer: r.customer?.name ?? "—",
    customerId: r.customerId,
    code: r.code,
    formTemplate: (r.formTemplate ?? "—").toUpperCase(),
    jobType: r.jobType ?? r.appliesTo ?? "—",
    status: formRuleStatusBadge(r.status),
    // Trigger / scope / due are stored as codes (ON_DISPATCH); show them as words.
    trigger: (r.trigger ?? "—").replace(/_/g, " ").toUpperCase(),
    enforcement: formRuleEnforcementBadge(r.hardGate, r.blocksToggle),
    appliesTo: (r.appliesTo ?? r.jobType ?? "—").replace(/_/g, " ").toUpperCase(),
    version: formatFormRuleVersion(r.version),
    owner: shortUserName(r.owner),
    dueBy: (r.due ?? "—").replace(/_/g, " ").toUpperCase(),
    blocksPayroll: formRuleBlocksPayrollBadge(r.blocksToggle),
  };
}

function formRuleStatusBadge(status: string): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  const s = (status ?? "").toUpperCase();
  if (s === "ACTIVE") return { label: "ACTIVE", variant: "success" };
  if (s === "INACTIVE") return { label: "INACTIVE", variant: "employee" };
  if (s === "DRAFT") return { label: "DRAFT", variant: "offline" };
  return statusBadge(status);
}

function formRuleEnforcementBadge(
  hardGate?: boolean,
  blocksToggle?: boolean,
): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  if (hardGate) return { label: "HARD GATE", variant: "billing" };
  if (blocksToggle) return { label: "WARNING", variant: "warning" };
  return { label: "INFORMATIONAL", variant: "neutral" };
}

function formRuleBlocksPayrollBadge(blocks?: boolean): {
  label: string;
  variant: DashboardBadgeVariant;
} {
  if (blocks) return { label: "YES", variant: "gold" };
  return { label: "NO", variant: "neutral" };
}

function formatFormRuleVersion(version?: string | null) {
  if (!version?.trim()) return "—";
  const v = version.trim().toUpperCase();
  return v.startsWith("V") ? v : `V${v}`;
}

export function mapRouteRuleRow(r: CrmRouteRule): RouteRuleRow {
  return {
    id: r.id,
    customer: r.customer?.name ?? "—",
    customerId: r.customerId,
    code: r.code,
    location: r.location?.name ?? "—",
    status: statusBadge(r.status),
    route: r.routeLabel ?? r.routeFrom ?? "—",
    geofence: r.geofenceRadius ? "Enabled" : "—",
    radius: r.geofenceRadius ?? "—",
    gpsRequired: r.gpsRequired ? "Yes" : "No",
    owner: userName(r.owner),
  };
}

export function mapRouteLocationCard(r: CrmRouteRule): RouteLocationCard {
  return {
    id: r.id,
    name: r.location?.name ?? r.routeLabel ?? r.code,
    customer: r.customer?.name ?? "—",
    customerId: r.customerId,
    locationId: r.locationId ?? r.location?.id ?? undefined,
    geofenceRadius: r.geofenceRadius ?? undefined,
    city: r.location?.city?.trim() || "—",
    openJobs: r.location?.openJobs ?? 0,
    gpsStatus: r.gpsRequired ? "GPS Set" : "Not set",
    status: statusBadge(r.status),
  };
}

// EOD reports are due at 6 PM yard (Texas) time, as on the accountability page; their times show in yard time.
const YARD_TZ = "America/Chicago";
const yardDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: YARD_TZ });

/** "6:58 PM" in yard time, or "" for no / bad value. */
export function yardTime(iso?: string | null) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { timeZone: YARD_TZ, hour: "numeric", minute: "2-digit" });
}

/** Submitted after 6 PM yard time on the report's day, or on a later day. */
export function eodSubmittedLate(submittedAt?: string | null, reportDate?: string | null) {
  const s = submittedAt ? new Date(submittedAt) : null;
  if (!s || Number.isNaN(s.getTime())) return false;
  const day = yardDay(s);
  const hour = Number(s.toLocaleString("en-US", { timeZone: YARD_TZ, hour: "numeric", hourCycle: "h23" })) % 24;
  const r = reportDate ? new Date(reportDate) : null;
  if (!r || Number.isNaN(r.getTime())) return hour >= 18;
  // Date-only report dates are stored at UTC midnight.
  const due = r.getUTCHours() === 0 && r.getUTCMinutes() === 0 ? r.toISOString().slice(0, 10) : yardDay(r);
  return day > due || (day === due && hour >= 18);
}

/** A rep with no login, known by the name on the report: "C. RUIZ", as for reps with a login. */
export function eodRepLabel(name?: string | null) {
  const parts = name?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (!parts.length) return "—";
  return (parts.length > 1 ? `${parts[0]![0]}. ${parts[parts.length - 1]}` : parts[0]!).toUpperCase();
}

export function mapEodReportRow(r: CrmEodReport): EodReportRow {
  const time = yardTime(r.submittedAt);
  const submittedLate = eodSubmittedLate(r.submittedAt, r.reportDate);
  const rawStatus = (r.status || "").toUpperCase();
  const displayStatus =
    rawStatus === "PENDING" || rawStatus === "IN_PROGRESS"
      ? "PENDING"
      : submittedLate && (rawStatus === "SUBMITTED" || rawStatus === "COMPLETE")
        ? "LATE"
        : rawStatus;

  const quotesSent = r.quotesSent ?? 0;
  const quotesLabel =
    r.quotesNote?.trim() ||
    (quotesSent > 0 ? `${quotesSent} Sent` : "—");

  const pipelineVal =
    r.pipelineValue != null && r.pipelineValue !== ""
      ? Number(r.pipelineValue)
      : NaN;
  const pipelineLabel =
    r.pipelineNote?.trim() ||
    (Number.isFinite(pipelineVal) && pipelineVal > 0
      ? pipelineVal >= 1000
        ? `$${Math.round(pipelineVal / 1000)}K`
        : money(pipelineVal)
      : "—");

  const meetingsMissing =
    Boolean(r.meetingsNote?.trim()) ||
    ((r.meetingsCount ?? 0) === 0 &&
      (rawStatus === "PENDING" || rawStatus === "NEEDS_REVIEW"));

  const reviewMatch = r.notes?.match(/\[REVIEWED\]\s*(.+)/i);
  const ackMatch = r.notes?.match(/---ACK---\s*(\{[\s\S]*?\})\s*$/m);
  let ackBy: string | null = null;
  if (ackMatch?.[1]) {
    try {
      const parsed = JSON.parse(ackMatch[1]) as { by?: string };
      ackBy = parsed.by?.trim() || null;
    } catch {
      ackBy = null;
    }
  }
  // Reviewed is a manager's mark ([REVIEWED], an acknowledgement or approval), never the rep's own notes.
  let reviewed: EodReportRow["reviewed"] = {
    state: "awaiting",
    detail: "Awaiting",
  };
  if (reviewMatch || ackMatch || rawStatus === "COMPLETE") {
    reviewed = {
      state: "reviewed",
      // The acknowledger as "C. RUIZ", like the Rep column.
      detail: (reviewMatch?.[1]?.trim() || (ackBy && eodRepLabel(ackBy)) || "Acknowledged").toUpperCase(),
    };
  }

  return {
    id: r.id,
    reportId: r.reportCode,
    submittedTime: time ? `Submitted ${time}` : "",
    date: formatYardDate(r.reportDate).toUpperCase(),
    rep: r.rep ? shortUserName(r.rep) : eodRepLabel(r.repName),
    // The API's rep filters take a user id, or the name of a rep with no login.
    repId: r.rep?.id ?? (r.repName?.trim() || null),
    reportDay: yardYmd(r.reportDate),
    activities: r.activitiesCount ?? 0,
    calls: String(r.callsCount ?? 0),
    callsDetail: r.callsDetail ?? "",
    visits: String(r.visitsCount ?? 0),
    visitsDetail: (r.visitsDetail ?? "").toUpperCase(),
    meetings: meetingsMissing ? "Missing" : String(r.meetingsCount ?? 0),
    meetingsMissing,
    quotesLabel: quotesLabel.toUpperCase(),
    pipelineLabel: pipelineLabel.toUpperCase(),
    status:
      displayStatus === "LATE"
        ? { label: "Late", variant: "warning" }
        : displayStatus === "PENDING" || displayStatus === "IN_PROGRESS"
          ? { label: "Missing", variant: "error" }
          : statusBadge(displayStatus),
    reviewed,
    rawStatus,
    submittedAt: r.submittedAt ?? null,
  };
}

export function mapSalesActivityRow(a: CrmSalesActivity): SalesActivityRow {
  return {
    id: a.id,
    activityId: a.activityCode,
    time: formatYardTime(a.activityAt),
    date: formatYardDate(a.activityAt, { month: "short", day: "2-digit", year: "numeric" }),
    kind: activityKind(a),
    purpose: activityPurpose(a.subject),
    notes: a.notes?.trim() || null,
    clientRecord: Boolean(a.clientRecord),
    customer: a.customer?.name ?? a.sourceCustomer ?? a.location?.name ?? a.sourceLocation ?? null,
    customerId: a.customerId ?? a.customer?.id ?? null,
    contact: a.contact?.fullName ?? a.sourceContact ?? null,
    rep: (a.rep ? userName(a.rep) : a.repName) || null,
    repId: a.rep?.id ?? null,
    result: activityResult(a.outcome),
    followUp: salesFollowUpStatus(a.followUpAt, a.status),
    linkedQuoteId: a.linkedQuoteId ?? a.linkedQuote?.id ?? null,
    linkedQuoteNumber: a.linkedQuote?.quoteNumber ?? null,
  };
}

function salesFollowUpStatus(
  followUpAt?: string | null,
  status?: string | null,
): StatusBadge | null {
  if (!followUpAt) return null;
  const due = new Date(followUpAt);
  const dateLabel = Number.isNaN(due.getTime())
    ? ""
    : formatYardDate(followUpAt, { month: "short", day: "numeric" });
  const complete = (status ?? "").toUpperCase() === "COMPLETE";
  if (complete) {
    return {
      label: dateLabel ? `${dateLabel} - Done` : "Done",
      variant: "success",
    };
  }
  if (!Number.isNaN(due.getTime()) && yardYmd(followUpAt) < yardTodayYmd()) {
    return {
      label: dateLabel ? `${dateLabel} - Overdue` : "Overdue",
      variant: "error",
    };
  }
  return {
    label: dateLabel ? `${dateLabel} - Open` : "Open",
    variant: "neutral",
  };
}
