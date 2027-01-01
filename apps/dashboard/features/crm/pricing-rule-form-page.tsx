"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardFormGrid,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToolbarButton,
  type DashboardSelectOption,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmPricingRule } from "@/lib/crm-api";
import { clearEmptied, parseMoney } from "@/lib/crm-ui";
import { CrmDetailStateGate } from "./crm-states";
import { toastApiError, toastSuccess, toastValidationError } from "@/lib/toast";
import {
  sessionDisplayName,
  sessionRoleLabel,
  useSession,
} from "@/features/app-shell/session-context";
import { useCanEditPrice } from "@/features/app-shell/managers-only";
import { useDebouncedValue, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate, yardYmd } from "@/lib/yard-time";
import { FormSkeleton } from "@/features/loading/skeletons";
import { CrmFormPageShell } from "./crm-form-page-shell";
import { useCustomerOptions } from "./use-customer-options";

type FieldErrors = Record<string, string | undefined>;

/** A blank amount is no amount: parseMoney reads "" as 0. */
const optionalMoney = (raw: string) => (raw.trim() ? parseMoney(raw) : undefined);

function formatRateInput(raw: string): string {
  const n = parseMoney(raw);
  if (n == null) return raw.replace(/^\$/, "").trim();
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function rateTypeKey(v: string) {
  return v.trim().toUpperCase().replace(/\s+/g, "_");
}

/** Figma-style unit abbrev: HOURLY → HR, DAILY → DAY, etc. */
function rateTypeAbbrev(rateType?: string | null) {
  const key = rateTypeKey(rateType ?? "");
  if (!key) return "HR";
  if (key.includes("HOUR") || key === "HR" || key === "H") return "HR";
  if (key.includes("DAY") || key === "D") return "DAY";
  if (key.includes("WEEK")) return "WK";
  if (key.includes("MONTH")) return "MO";
  if (key.includes("FLAT") || key.includes("EACH") || key === "EA") return "EA";
  if (key.includes("JOB")) return "JOB";
  return key.replace(/_/g, " ").slice(0, 6);
}

const normKey = (v: string) => v.trim().toUpperCase().replace(/[\s_-]+/g, "");

/**
 * The option a stored value means: imported rules hold "PER UNIT", "DAY" and "ALL" where the options are
 * "Per Unit", "Day" and "ALL_SITES". A value no option matches is kept (and listed) so it is never dropped.
 */
export function matchOption(value: string, options: DashboardSelectOption[], aliases: Record<string, string> = {}) {
  if (!value) return { value, options };
  const key = aliases[normKey(value)] ?? normKey(value);
  const hit = options.find((o) => normKey(o.value) === key || normKey(String(o.label)) === key);
  return hit ? { value: hit.value, options } : { value, options: [...options, { value, label: value }] };
}

const CUSTOMER_PRICES_HREF = "/crm/price-list?tab=customer-prices";

/**
 * Shared Add / Edit customer price screen — Figma layout + live API data.
 */
export function PricingRuleFormPage({
  mode = "create",
  ruleId,
}: {
  mode?: "create" | "edit";
  ruleId?: string;
}) {
  const router = useRouter();
  const isEdit = mode === "edit";
  const { user } = useSession();
  const canEditPrice = useCanEditPrice();
  const { options: customers, loading: customersLoading } = useCustomerOptions();

  const [submitting, setSubmitting] = React.useState(false);
  const [ready, setReady] = React.useState(!isEdit);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [conflictAck, setConflictAck] = React.useState(false);
  const [conflict, setConflict] = React.useState<CrmPricingRule | null>(null);

  const [customerId, setCustomerId] = React.useState("");
  const [customerFromUrl] = useUrlSearch("customerId");
  const [service, setService] = React.useState("");
  const [serviceFromUrl] = useUrlSearch("serviceItem");
  const [rateType, setRateType] = React.useState("");
  const [rate, setRate] = React.useState("");
  const [unit, setUnit] = React.useState("");
  const [minimumCharge, setMinimumCharge] = React.useState("");
  const [overtimeMultiplier, setOvertimeMultiplier] = React.useState("");
  const [overtimeThreshold, setOvertimeThreshold] = React.useState("");
  const [halfDayRate, setHalfDayRate] = React.useState("");
  const [minimumQuantity, setMinimumQuantity] = React.useState("");
  // "YYYY-MM-DD" yard days.
  const [effectiveFromCycle, setEffectiveFromCycle] = React.useState("");
  const [effectiveToCycle, setEffectiveToCycle] = React.useState("");
  const [hadEffectiveFrom, setHadEffectiveFrom] = React.useState(false);
  const [notes, setNotes] = React.useState("");
  const [netsuiteItem, setNetsuiteItem] = React.useState("");
  const [appliesTo, setAppliesTo] = React.useState("");
  const [wells, setWells] = React.useState<string[]>([]);
  const [wellOptions, setWellOptions] = React.useState<DashboardSelectOption[]>(
    [],
  );
  const [wellQuery, setWellQuery] = React.useState("");
  const debouncedWellQuery = useDebouncedValue(wellQuery);
  // Names of every well seen, so chips keep their label when a search no longer lists them.
  const [wellNames, setWellNames] = React.useState<Map<string, string>>(new Map());
  const [addingWell, setAddingWell] = React.useState(false);
  const [serviceOptions, setServiceOptions] = React.useState<
    DashboardSelectOption[]
  >([]);
  const [rateTypeOptions, setRateTypeOptions] = React.useState<
    DashboardSelectOption[]
  >([]);
  const [unitOptions, setUnitOptions] = React.useState<DashboardSelectOption[]>(
    [],
  );
  const [netsuiteOptions, setNetsuiteOptions] = React.useState<
    DashboardSelectOption[]
  >([]);
  const [appliesToOptions, setAppliesToOptions] = React.useState<
    DashboardSelectOption[]
  >([
    { value: "ALL_SITES", label: "All Sites" },
    { value: "SPECIFIC_WELLS", label: "Specific Wells" },
  ]);
  const [impactCount, setImpactCount] = React.useState(0);
  const [impactCycleLabel, setImpactCycleLabel] = React.useState<string | null>(
    null,
  );
  const [approvalStatus, setApprovalStatus] = React.useState("");
  const [ownerId, setOwnerId] = React.useState<string | null>(null);
  const [approvedBy, setApprovedBy] = React.useState("");
  const [approvedAt, setApprovedAt] = React.useState<string | null>(null);

  const rateTypeMatch = matchOption(rateType, rateTypeOptions);
  const unitMatch = matchOption(unit, unitOptions);
  // A price of an item that is no longer on the list keeps its item.
  const serviceMatch = matchOption(service, serviceOptions);
  const appliesToMatch = matchOption(appliesTo, appliesToOptions, { ALL: "ALLSITES" });
  const rt = rateTypeKey(rateType);
  const showHourFields =
    rt.includes("HOUR") || rt === "PER_HR" || rt === "HR";
  const showDayFields = rt.includes("DAY") && !rt.includes("HALF");
  const showUnitFields = rt.includes("UNIT");
  // The session role is lower case ("admin").
  const role = user?.role?.toUpperCase();
  const isApprover = role === "ADMIN" || role === "SUPERVISOR";

  const sessionApproverLabel = React.useMemo(() => {
    const name = sessionDisplayName(user);
    const role = sessionRoleLabel(user?.role);
    return role ? `${name} (${role})` : name;
  }, [user]);

  function clearError(key: string) {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const lookups = await crmApi.lookups();
        if (cancelled) return;
        const d = lookups.data;
        if (d.serviceItems?.length) {
          setServiceOptions(
            d.serviceItems
              .map((o) => ({ value: o.value || o.label, label: o.label }))
              .sort((a, b) => a.label.localeCompare(b.label)),
          );
        }
        if (d.rateTypes?.length) {
          setRateTypeOptions(
            d.rateTypes.map((o) => ({
              value: o.value || o.label,
              label: o.label,
            })),
          );
        }
        if (d.units?.length) {
          setUnitOptions(
            d.units.map((o) => ({
              value: o.value || o.label,
              label: o.label,
            })),
          );
        }
        if (d.netsuiteItems?.length) {
          setNetsuiteOptions(
            d.netsuiteItems.map((o) => ({ value: o.value, label: o.label })),
          );
        }
        if (d.pricingAppliesTo?.length) {
          setAppliesToOptions(
            d.pricingAppliesTo.map((o) => ({ value: o.value, label: o.label })),
          );
        }
      } catch {
        /* empty until retry */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!isEdit && customerFromUrl) setCustomerId(customerFromUrl);
    if (!isEdit && serviceFromUrl) setService(serviceFromUrl);
  }, [isEdit, customerFromUrl, serviceFromUrl]);

  React.useEffect(() => {
    if (!customerId) {
      setWellOptions([]);
      setImpactCount(0);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // Searched on the server: a customer can have hundreds of wells (Permian has 952).
        const locs = await crmApi.listLocations({
          customerId,
          q: debouncedWellQuery.trim() || undefined,
          pageSize: 100,
          sort: "name",
          direction: "asc",
        });
        if (cancelled) return;
        const opts = (locs.data.items ?? []).map((l) => ({ value: l.id, label: l.name }));
        setWellOptions(opts);
        setWellNames((prev) => new Map([...prev, ...opts.map((o) => [o.value, o.label] as const)]));
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId, debouncedWellQuery]);

  React.useEffect(() => {
    if (!customerId || !service) {
      setImpactCount(0);
      setImpactCycleLabel(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.pricingRuleImpact({
          customerId,
          serviceItem: service,
          effectiveFrom: effectiveFromCycle || undefined,
        });
        if (!cancelled) {
          setImpactCount(res.data.openQuotes ?? 0);
          setImpactCycleLabel(res.data.effectiveCycleLabel ?? null);
        }
      } catch {
        if (!cancelled) {
          setImpactCount(0);
          setImpactCycleLabel(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId, service, effectiveFromCycle]);

  // Migrate legacy well names → location IDs when options load
  React.useEffect(() => {
    if (!wellOptions.length || !wells.length) return;
    setWells((prev) =>
      prev.map((w) => {
        if (wellOptions.some((o) => o.value === w)) return w;
        const byName = wellOptions.find(
          (o) => o.label.toLowerCase() === w.toLowerCase(),
        );
        return byName?.value ?? w;
      }),
    );
  }, [wellOptions]);

  React.useEffect(() => {
    if (!customerId || !service) {
      setConflict(null);
      setConflictAck(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.pricingRuleConflict({
          customerId,
          serviceItem: service,
          excludeId: ruleId,
        });
        if (cancelled) return;
        setConflict(res.data ?? null);
        setConflictAck(false);
      } catch {
        if (!cancelled) setConflict(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId, service, ruleId]);

  React.useEffect(() => {
    if (!isEdit || !ruleId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.getPricingRule(ruleId);
        if (cancelled) return;
        const r = res.data;
        setCustomerId(r.customerId);
        setService(r.serviceItem ?? "");
        setRateType(r.rateType ?? "");
        setHadEffectiveFrom(Boolean(r.effectiveFrom));
        setRate(r.rate != null ? formatRateInput(String(r.rate)) : "");
        setUnit(r.unit ?? "");
        setMinimumCharge(
          r.minimumCharge != null ? String(r.minimumCharge) : "",
        );
        setOvertimeMultiplier(r.overtimeMultiplier ?? "");
        setOvertimeThreshold(r.overtimeThreshold ?? "");
        setHalfDayRate(r.halfDayRate != null ? String(r.halfDayRate) : "");
        setMinimumQuantity(
          r.minimumQuantity != null ? String(r.minimumQuantity) : "",
        );
        setEffectiveFromCycle(yardYmd(r.effectiveFrom));
        setEffectiveToCycle(yardYmd(r.effectiveTo));
        setNotes(r.notes ?? "");
        setNetsuiteItem(r.netsuiteItem ?? "");
        setAppliesTo(r.appliesTo ?? "");
        const wellsRaw = r.appliesToWells;
        setWells(
          Array.isArray(wellsRaw) ? wellsRaw.map((w) => String(w)) : [],
        );
        setApprovalStatus(r.approvalStatus ?? "PENDING");
        setOwnerId(r.ownerId ?? null);
        setApprovedBy(r.approvedBy ?? "");
        setApprovedAt(r.approvedAt ?? null);
        setReady(true);
      } catch (err) {
        // An empty form would overwrite the saved price: show the error with a retry instead.
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "The price could not be loaded.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEdit, ruleId, attempt]);

  function validateClient(): FieldErrors {
    const next: FieldErrors = {};
    if (!customerId.trim()) next.customerId = "Select a customer.";
    if (!service.trim()) next.service = "Select an item.";
    if (!rateType.trim()) next.rateType = "Select a rate type.";
    const rateNum = parseMoney(rate);
    if (!rate.trim() || rateNum == null || rateNum < 0) {
      next.rate = "Enter a rate.";
    }
    // Imported rules have no dates (the client gave none); editing one must not force a made-up start date.
    if (!effectiveFromCycle.trim() && (!isEdit || hadEffectiveFrom)) {
      next.effectiveFrom = "Enter effective from.";
    }
    if (effectiveFromCycle && effectiveToCycle && effectiveToCycle < effectiveFromCycle) {
      next.effectiveTo = "Effective to is before effective from.";
    }
    if (!notes.trim()) next.notes = "Enter notes / justification.";
    else if (notes.trim().length > 500) next.notes = "Max 500 characters.";
    if (conflict && !conflictAck && !isEdit) {
      next.conflict = "Acknowledge the existing rate conflict to continue.";
    }
    if (appliesToMatch.value === "SPECIFIC_WELLS" && wells.length === 0) {
      next.wells = "Add at least one well, or set Applies To to All Sites.";
    }
    return next;
  }

  function applyApiDetails(details?: Record<string, string[]>) {
    if (!details) return;
    const mapped: FieldErrors = {};
    for (const [key, messages] of Object.entries(details)) {
      const msg = messages[0];
      if (!msg) continue;
      if (key === "serviceItem") mapped.service = msg;
      else if (key === "effectiveFrom") mapped.effectiveFrom = msg;
      else if (key === "appliesToWells") mapped.wells = msg;
      else mapped[key] = msg;
    }
    setErrors((prev) => ({ ...prev, ...mapped }));
  }

  function scrollToFirstError() {
    requestAnimationFrame(() => {
      const firstInvalid = document.querySelector<HTMLElement>(
        "[aria-invalid='true']",
      );
      if (firstInvalid) {
        firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
        firstInvalid.focus();
        return;
      }
      const conflictEl = document.querySelector<HTMLElement>(
        "[data-pricing-conflict-error]",
      );
      conflictEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  async function handleSave(addAnother = false) {
    const clientErrors = validateClient();
    if (Object.keys(clientErrors).length) {
      setErrors(clientErrors);
      toastValidationError();
      scrollToFirstError();
      return;
    }

    setSubmitting(true);
    setSaveError(null);
    setErrors({});
    try {
      const body = {
        customerId,
        serviceItem: service.trim(),
        rateType: rateTypeMatch.value.trim(),
        rate: parseMoney(rate)!,
        // Only the fields on screen are sent, so an edit never clears one the user can't see.
        ...(showUnitFields
          ? {
              unit: unitMatch.value || undefined,
              minimumQuantity: optionalMoney(minimumQuantity),
            }
          : {}),
        ...(showHourFields || showDayFields
          ? { minimumCharge: optionalMoney(minimumCharge) }
          : {}),
        ...(showHourFields
          ? {
              overtimeMultiplier: overtimeMultiplier.trim() || undefined,
              overtimeThreshold: overtimeThreshold.trim() || undefined,
            }
          : {}),
        ...(showDayFields ? { halfDayRate: optionalMoney(halfDayRate) } : {}),
        effectiveFrom: effectiveFromCycle || undefined,
        effectiveTo: effectiveToCycle || (isEdit ? null : undefined),
        notes: notes.trim(),
        netsuiteItem: netsuiteItem || undefined,
        appliesTo: appliesToMatch.value || undefined,
        appliesToWells:
          appliesToMatch.value === "SPECIFIC_WELLS" ? wells : [],
        status: "ACTIVE",
      };

      if (isEdit && ruleId) {
        await crmApi.updatePricingRule(ruleId, clearEmptied(body));
        toastSuccess("Price saved");
        router.push(CUSTOMER_PRICES_HREF);
      } else {
        await crmApi.createPricingRule(body);
        toastSuccess("Price added");
        if (addAnother) {
          setCustomerId("");
          setService("");
          setRateType("");
          setRate("");
          setUnit("");
          setMinimumCharge("");
          setOvertimeMultiplier("");
          setOvertimeThreshold("");
          setHalfDayRate("");
          setMinimumQuantity("");
          setNotes("");
          setNetsuiteItem("");
          setAppliesTo("");
          setWells([]);
          setAddingWell(false);
          setEffectiveFromCycle("");
          setEffectiveToCycle("");
          setConflict(null);
          setConflictAck(false);
          setImpactCount(0);
          setImpactCycleLabel(null);
          setApprovalStatus(isApprover ? "APPROVED" : "PENDING");
          setApprovedBy("");
          setApprovedAt(null);
          setErrors({});
        } else {
          router.push(CUSTOMER_PRICES_HREF);
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        applyApiDetails(err.details);
        setSaveError(err.message);
        toastApiError(err);
        scrollToFirstError();
      } else {
        toastApiError(err);
        setSaveError(err instanceof Error ? err.message : "Save failed");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <CrmDetailStateGate
        error={loadError}
        onRetry={() => {
          setLoadError(null);
          setAttempt((n) => n + 1);
        }}
      >
        {null}
      </CrmDetailStateGate>
    );
  }

  if (!ready) {
    return <FormSkeleton what="the price" divided sections={[10]} />;
  }

  if (isEdit && !canEditPrice({ approvalStatus, ownerId })) {
    return (
      <div className="bg-shell p-6 font-sans text-sm text-[#A1A1AA]">
        You can edit your own price while it waits for approval. An admin or supervisor can change this one.
      </div>
    );
  }

  const customerLabel =
    customers.find((c) => c.value === customerId)?.label ?? "Customer";
  const fromCycleShort = effectiveFromCycle
    ? impactCycleLabel ?? formatYardDate(`${effectiveFromCycle}T00:00:00.000Z`)
    : "its effective date";
  const labels = wellNames;
  const previewApprovalStatus = isEdit
    ? approvalStatus
    : isApprover
      ? "APPROVED"
      : "PENDING";
  const approvedLabel = (() => {
    if (previewApprovalStatus === "PENDING") {
      return "Pending admin approval";
    }
    // A new rule is approved by whoever saves it; a saved one shows what is stored.
    if (!isEdit) return `${sessionApproverLabel} · on save`;
    // Rules from the client's price list were loaded approved, with no approver.
    const who = approvedBy || (approvedAt ? "—" : "Imported (client price list)");
    return approvedAt ? `${who} · ${formatYardDate(approvedAt)}` : who;
  })();
  const approvalBadge =
    previewApprovalStatus.replace(/_/g, " ").toLowerCase() === "approved"
      ? "Approved"
      : previewApprovalStatus.replace(/_/g, " ");
  const approvalBadgeClass =
    previewApprovalStatus === "APPROVED"
      ? "bg-[#166534] text-[#05DF72]"
      : "bg-[#713F12] text-[#FCD34D]";

  return (
    <CrmFormPageShell
      cancelHref={!isEdit && customerFromUrl ? `/crm/accounts/${customerFromUrl}` : CUSTOMER_PRICES_HREF}
      submitLabel="Save"
      submitting={submitting}
      saveError={saveError}
      showTopCancel={false}
      onDiscardSave={() => setSaveError(null)}
      onRetrySave={() => void handleSave(false)}
      onSave={() => void handleSave(false)}
      onSaveAndAddAnother={isEdit ? undefined : () => void handleSave(true)}
      preFooter={
        <div className="rounded-lg border-[0.5px] border-[#1E3A5F] bg-[#0F1A2E] px-4 py-4">
          <p className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
            Impact Preview
          </p>
          <p className="mt-2 font-sans text-[13px] uppercase text-[#E4E4E7]">
            {impactCount} open quote{impactCount === 1 ? "" : "s"} use the
            current rate.
          </p>
          <p className="mt-1 font-sans text-[12px] uppercase text-[#60A5FA]">
            This change applies to work orders from {fromCycleShort} onward and
            does not alter existing quotes.
          </p>
        </div>
      }
      sections={[
        {
          title: "Price details",
          content: (
            <div className="space-y-5">
              <DashboardSelectField
                label="Customer *"
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  clearError("customerId");
                }}
                options={customers}
                loading={customersLoading}
                placeholder="Select customer"
                error={errors.customerId}
              />
              <DashboardSelectField
                label="Item *"
                value={serviceMatch.value}
                onChange={(e) => {
                  setService(e.target.value);
                  clearError("service");
                }}
                options={serviceMatch.options}
                placeholder="Select item"
                error={errors.service}
              />

              {conflict && !conflictAck ? (
                <div className="flex flex-col gap-3 rounded-lg border-[0.5px] border-[#8B7355] bg-[#3A2E1C] px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden
                      className="mt-0.5 shrink-0 text-[#E8B84A]"
                    >
                      <path
                        d="M8 1.5 14.5 13.5h-13L8 1.5Z"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M8 6v3.5M8 11.5h.01"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                      />
                    </svg>
                    <p className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                      {customerLabel} already has a rate for{" "}
                      {conflict.serviceItem} — $
                      {Number(conflict.rate).toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                      /{rateTypeAbbrev(conflict.rateType)}
                      {conflict.effectiveTo
                        ? `, effective to ${formatYardDate(conflict.effectiveTo)}`
                        : ""}
                      . Saving will supersede it from {fromCycleShort}.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <DashboardToolbarButton
                      onClick={() =>
                        router.push(`/crm/pricing-rules/${conflict.id}/edit`)
                      }
                    >
                      View existing price
                    </DashboardToolbarButton>
                    <DashboardToolbarButton
                      onClick={() => {
                        setConflictAck(true);
                        clearError("conflict");
                      }}
                    >
                      Continue
                    </DashboardToolbarButton>
                  </div>
                </div>
              ) : null}
              {errors.conflict ? (
                <span
                  data-pricing-conflict-error
                  className="font-sans text-[12px] uppercase text-[#E5484D]"
                >
                  {errors.conflict}
                </span>
              ) : null}

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <DashboardSelectField
                  label="Rate Type *"
                  value={rateTypeMatch.value}
                  onChange={(e) => {
                    setRateType(e.target.value);
                    clearError("rateType");
                  }}
                  options={rateTypeMatch.options}
                  placeholder="Select rate type"
                  error={errors.rateType}
                />
                <div className="space-y-1.5">
                  <span className="font-sans text-[12px] font-normal uppercase leading-none text-[#A1A1AA] md:text-[13px]">
                    Rate <span className="text-[#E5484D]">*</span>
                  </span>
                  <div
                    className={`flex h-10 items-center rounded-lg border-[0.5px] bg-[#18181B] px-3 ${
                      errors.rate
                        ? "border-[#E5484D] bg-[#2A1515]"
                        : "border-[#27272A] focus-within:border-[#3F3F46]"
                    }`}
                  >
                    <span className="mr-1 font-sans text-[13px] text-[#A1A1AA] md:text-[13px]">
                      $
                    </span>
                    <input
                      value={rate.replace(/^\$/, "")}
                      onChange={(e) => {
                        setRate(e.target.value);
                        clearError("rate");
                      }}
                      onBlur={() => {
                        if (parseMoney(rate) != null) {
                          setRate(formatRateInput(rate));
                        }
                      }}
                      placeholder="0.00"
                      aria-invalid={Boolean(errors.rate)}
                      className="min-w-0 flex-1 bg-transparent font-sans text-[13px] uppercase text-[#E4E4E7] outline-none md:text-[13px]"
                    />
                  </div>
                  {errors.rate ? (
                    <span className="font-sans text-[12px] uppercase text-[#E5484D]">
                      {errors.rate}
                    </span>
                  ) : null}
                  <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                    Numeric entry only. Symbol and thousands separators applied
                    automatically.
                  </p>
                </div>
              </DashboardFormGrid>

              <div className="rounded-lg border-[0.5px] border-[#27272A] bg-transparent px-3 py-3">
                <p className="mb-2 font-sans text-[12px] font-normal uppercase text-[#A1A1AA]">
                  Fields below depend on rate type
                </p>
                <ul className="space-y-1 font-sans text-[12px] uppercase leading-relaxed text-[#A1A1AA]">
                  <li>
                    · Per Hour — shows minimum charge (hrs), OT multiplier, OT
                    threshold.
                  </li>
                  <li>
                    · Per Day — shows minimum charge (days), half-day rate.
                  </li>
                  <li>
                    · Per Job — shows none of these (a fixed price doesn&apos;t
                    accrue hours or units).
                  </li>
                  <li>
                    · Per Unit — shows unit of measurement, minimum quantity.
                  </li>
                </ul>
              </div>

              {showHourFields || showDayFields || showUnitFields ? (
                <DashboardFormGrid className="gap-x-4 gap-y-5">
                  {(showHourFields || showDayFields) && (
                    <DashboardTextField
                      label={
                        showHourFields
                          ? "Minimum Charge (Hrs)"
                          : "Minimum Charge (Days)"
                      }
                      value={minimumCharge}
                      onChange={(e) => setMinimumCharge(e.target.value)}
                      placeholder="$0.00"
                    />
                  )}
                  {showHourFields ? (
                    <>
                      <DashboardTextField
                        label="OT Multiplier"
                        value={overtimeMultiplier}
                        onChange={(e) => setOvertimeMultiplier(e.target.value)}
                        placeholder="1.5X"
                      />
                      <DashboardTextField
                        label="OT Threshold"
                        value={overtimeThreshold}
                        onChange={(e) => setOvertimeThreshold(e.target.value)}
                        placeholder="8 HRS"
                      />
                    </>
                  ) : null}
                  {showDayFields ? (
                    <DashboardTextField
                      label="Half-Day Rate"
                      value={halfDayRate}
                      onChange={(e) => setHalfDayRate(e.target.value)}
                      placeholder="$0.00"
                    />
                  ) : null}
                  {showUnitFields ? (
                    <>
                      <DashboardSelectField
                        label="Unit of Measurement"
                        value={unitMatch.value}
                        onChange={(e) => setUnit(e.target.value)}
                        options={unitMatch.options}
                        placeholder="Select unit"
                      />
                      <DashboardTextField
                        label="Minimum Quantity"
                        value={minimumQuantity}
                        onChange={(e) => setMinimumQuantity(e.target.value)}
                        placeholder="1"
                      />
                    </>
                  ) : null}
                </DashboardFormGrid>
              ) : null}

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <div className="space-y-1.5">
                  <DashboardTextField
                    label={isEdit && !hadEffectiveFrom ? "Effective From" : "Effective From *"}
                    required={!isEdit || hadEffectiveFrom}
                    type="date"
                    value={effectiveFromCycle}
                    onChange={(e) => {
                      setEffectiveFromCycle(e.target.value);
                      clearError("effectiveFrom");
                    }}
                    error={errors.effectiveFrom}
                  />
                  <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                    Rate changes should start on the first day of a pay cycle.
                  </p>
                </div>
                <DashboardTextField
                  label="Effective To (blank = open-ended)"
                  type="date"
                  value={effectiveToCycle}
                  min={effectiveFromCycle || undefined}
                  onChange={(e) => {
                    setEffectiveToCycle(e.target.value);
                    clearError("effectiveTo");
                  }}
                  error={errors.effectiveTo}
                />
              </DashboardFormGrid>

              <div className="space-y-1.5">
                <DashboardTextAreaField
                  label="Notes/Justification *"
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value.slice(0, 500));
                    clearError("notes");
                  }}
                  error={errors.notes}
                  placeholder="Why this rate?"
                  rows={4}
                />
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  {notes.length} / 500
                </p>
              </div>

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <DashboardSelectField
                  label="Linked NetSuite Item"
                  value={netsuiteItem}
                  onChange={(e) => setNetsuiteItem(e.target.value)}
                  options={netsuiteOptions}
                  placeholder="Select item"
                />
                <DashboardSelectField
                  label="Applies To"
                  value={appliesToMatch.value}
                  onChange={(e) => {
                    setAppliesTo(e.target.value);
                    if (e.target.value !== "SPECIFIC_WELLS") {
                      setWells([]);
                      setAddingWell(false);
                    }
                  }}
                  options={appliesToMatch.options}
                />
              </DashboardFormGrid>

              {appliesToMatch.value === "SPECIFIC_WELLS" ? (
                <div className="space-y-2">
                  <span className="font-sans text-[12px] uppercase text-[#A1A1AA] md:text-[13px]">
                    Wells This Rate Applies To
                  </span>
                  <div className="flex min-h-10 flex-wrap items-center gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-2">
                    {wells.map((w) => (
                      <span
                        key={w}
                        className="inline-flex items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-1 font-sans text-[12px] uppercase text-[#E4E4E7]"
                      >
                        {labels.get(w) ?? w}
                        <button
                          type="button"
                          onClick={() =>
                            setWells((prev) => prev.filter((x) => x !== w))
                          }
                          className="text-[#A1A1AA] hover:text-[#E4E4E7]"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAddingWell((v) => !v)}
                      className="inline-flex items-center rounded-md border-[0.5px] border-dashed border-[#27272A] px-2.5 py-1 font-sans text-[12px] uppercase text-[#A1A1AA] hover:border-[#3F3F46] hover:text-[#E4E4E7]"
                    >
                      + Add Well
                    </button>
                  </div>
                  {addingWell ? (
                    <div className="flex flex-wrap gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-2">
                      <input
                        value={wellQuery}
                        onChange={(e) => setWellQuery(e.target.value)}
                        placeholder="Search wells…"
                        aria-label="Search wells"
                        className="h-8 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#09090B] px-2.5 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
                      />
                      {wellOptions
                        .filter((o) => !wells.includes(o.value))
                        .map((o) => (
                          <button
                            key={o.value}
                            type="button"
                            onClick={() => {
                              setWells((prev) => [...prev, o.value]);
                              setAddingWell(false);
                              clearError("wells");
                            }}
                            className="rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]"
                          >
                            {o.label}
                          </button>
                        ))}
                      {!wellOptions.length ? (
                        <span className="px-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
                          {wellQuery.trim() ? "No wells match" : "No wells for this customer"}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {errors.wells ? (
                    <span className="font-sans text-[12px] uppercase text-[#E5484D]">
                      {errors.wells}
                    </span>
                  ) : null}
                  <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                    Leave empty and set &apos;Applies To&apos; to All Sites to
                    use this rate everywhere for this customer.
                  </p>
                </div>
              ) : null}

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <div className="space-y-2">
                  <span className="font-sans text-[12px] uppercase text-[#A1A1AA] md:text-[13px]">
                    Approval Status
                  </span>
                  <div className="flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3">
                    <span
                      className={`rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase ${approvalBadgeClass}`}
                    >
                      {approvalBadge}
                    </span>
                  </div>
                </div>
                <DashboardTextField
                  label="Approved By"
                  value={approvedLabel}
                  disabled
                />
              </DashboardFormGrid>
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                {isApprover
                  ? "Rules created by delegated users require admin approval before taking effect. Rules created by an admin apply immediately."
                  : "An admin or supervisor must approve this price before it is used."}
              </p>
            </div>
          ),
        },
      ]}
    />
  );
}
