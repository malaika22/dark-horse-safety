"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardFormGrid,
  DashboardSelectField,
  DashboardTextField,
  cn,
} from "@dark-horse-safety/ui";
import { CrmFormPageShell } from "@/features/crm/crm-form-page-shell";
import { ApiError } from "@dark-horse-safety/api-client";
import {
  crmApi,
  type CrmWorkOrderFormOptions,
  type CrmWorkOrderPickerOption,
} from "@/lib/crm-api";
import { operationsApi } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useDebouncedValue } from "@/lib/use-url-search";
import { addDaysYmd, formatYardDate } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { canOverride, isBlocked, notAboutJob } from "@/lib/dispatch-checks";
import { DispatchChecks, OverrideReason, readDispatchChecks, useDispatchChecks } from "./dispatch-checks";
import { TruckSelect, useTruckChoices } from "./truck-select";

type PickerKind = "customer" | "location" | "contact" | "quote" | "technician";

// The recurring-series API takes these frequencies.
const FREQUENCIES = [
  { value: "MONTHLY", label: "EVERY 1 MONTH" },
  { value: "FORTNIGHTLY", label: "EVERY 2 WEEKS" },
  { value: "WEEKLY", label: "EVERY 1 WEEK" },
] as const;
type Frequency = (typeof FREQUENCIES)[number]["value"];

/** The job start / end inputs are yard (Texas) wall-clock times: "SEP 25, 2026 06:00 CT". */
function formatRunLabel(local: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local)) return "—";
  return `${formatYardDate(local.slice(0, 10)).toUpperCase()} ${local.slice(11, 16)} CT`;
}

/** The next `count` run days after `startYmd` for a frequency, "YYYY-MM-DD". */
function nextRunDays(startYmd: string, frequency: Frequency, count: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd)) return [] as string[];
  const out: string[] = [];
  for (let i = 1; i <= count; i++) {
    if (frequency === "WEEKLY") out.push(addDaysYmd(startYmd, 7 * i));
    else if (frequency === "FORTNIGHTLY") out.push(addDaysYmd(startYmd, 14 * i));
    else {
      const [y, m, d] = startYmd.split("-").map(Number);
      // Same day next month, or the month's last day (Jan 31 -> Feb 28).
      const last = new Date(Date.UTC(y!, m! - 1 + i + 1, 0)).getUTCDate();
      out.push(new Date(Date.UTC(y!, m! - 1 + i, Math.min(d!, last))).toISOString().slice(0, 10));
    }
  }
  return out;
}

/** Server-searched options for one picker (no capped first page); the chosen value stays listed. */
function usePickerSearch(kind: PickerKind, query: string, customerId?: string, enabled = true) {
  const q = useDebouncedValue(query.trim());
  const [options, setOptions] = React.useState<CrmWorkOrderPickerOption[]>([]);
  const [loadedFor, setLoadedFor] = React.useState<string | null>(null);
  const key = `${kind}|${q}|${customerId ?? ""}`;
  React.useEffect(() => {
    if (!enabled) return;
    let alive = true;
    crmApi
      .workOrderFormSearch({ kind, q: q || undefined, customerId: customerId || undefined })
      .then((res) => {
        if (!alive) return;
        setOptions(res.data ?? []);
        setLoadedFor(key);
      })
      .catch((err) => alive && toastApiError(err));
    return () => {
      alive = false;
    };
  }, [kind, q, customerId, enabled, key]);
  return { options, loading: enabled && loadedFor !== key };
}

function withChosen(options: CrmWorkOrderPickerOption[], chosen: CrmWorkOrderPickerOption | null) {
  return chosen && !options.some((o) => o.value === chosen.value) ? [chosen, ...options] : options;
}

export function WorkOrderFormPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useSession();
  // Creating work orders is for admins and supervisors (the API refuses others).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const customerIdParam = searchParams.get("customerId") ?? "";
  const quoteIdParam = searchParams.get("quoteId") ?? "";
  const locationIdParam = searchParams.get("locationId") ?? "";

  const [options, setOptions] = React.useState<CrmWorkOrderFormOptions | null>(null);
  const [customer, setCustomer] = React.useState<CrmWorkOrderPickerOption | null>(null);
  const [customerQ, setCustomerQ] = React.useState("");
  const [location, setLocation] = React.useState<CrmWorkOrderPickerOption | null>(null);
  const [locationQ, setLocationQ] = React.useState("");
  const [quote, setQuote] = React.useState<CrmWorkOrderPickerOption | null>(null);
  const [techs, setTechs] = React.useState<CrmWorkOrderPickerOption[]>([]);
  const [techQ, setTechQ] = React.useState("");
  const [poAfe, setPoAfe] = React.useState("");
  const [countyState, setCountyState] = React.useState("");
  const [contact, setContact] = React.useState<CrmWorkOrderPickerOption | null>(null);
  /** Null until the office says otherwise: the customer's own setting is the default. */
  const [poRequired, setPoRequired] = React.useState<boolean | null>(null);
  const [pricingRule, setPricingRule] = React.useState("");
  const [jobType, setJobType] = React.useState("");
  const [subcategory, setSubcategory] = React.useState("");
  const [jobStart, setJobStart] = React.useState("");
  const [estimatedEnd, setEstimatedEnd] = React.useState("");
  /** The truck of each chosen technician, by technician. */
  const [truckOf, setTruckOf] = React.useState<Record<string, string>>({});
  const truckChoices = useTruckChoices();
  const [forms, setForms] = React.useState<Record<string, boolean>>({});
  const [scope, setScope] = React.useState("");
  const [recurring, setRecurring] = React.useState(false);
  const [frequency, setFrequency] = React.useState<Frequency>("MONTHLY");
  const [endsAfter, setEndsAfter] = React.useState("12");
  const [submitting, setSubmitting] = React.useState(false);

  // The forms the rules already ask of this customer and job type (CRM → Required Forms).
  const [ruleForms, setRuleForms] = React.useState<string[]>([]);
  const customerId = customer?.value;
  React.useEffect(() => {
    let alive = true;
    const rules = customerId ? crmApi.listFormRules({ customerId, jobType: jobType || undefined, on: "yes", pageSize: 200 }).then((res) => res.data.items) : Promise.resolve([]);
    rules
      // Without a job type yet, only the rules for all types are sure to apply.
      .then((items) => alive && setRuleForms(items.filter((rule) => jobType || !rule.jobType).flatMap((rule) => rule.form?.id ?? [])))
      .catch((err) => alive && toastApiError(err));
    return () => {
      alive = false;
    };
  }, [customerId, jobType]);

  const customerSearch = usePickerSearch("customer", customerQ);
  const locationSearch = usePickerSearch("location", locationQ, customer?.value);
  const contactSearch = usePickerSearch("contact", "", customer?.value, Boolean(customer));
  const quoteSearch = usePickerSearch("quote", "", customer?.value, Boolean(customer));
  const techSearch = usePickerSearch("technician", techQ);

  React.useEffect(() => {
    let cancelled = false;
    crmApi
      .workOrderFormOptions()
      .then((res) => !cancelled && setOptions(res.data))
      .catch(toastApiError);
    return () => {
      cancelled = true;
    };
  }, []);

  // Links from a customer, location or quote page pre-select that record (and a location's customer).
  React.useEffect(() => {
    let cancelled = false;
    const one = async (kind: PickerKind, id: string) =>
      id ? ((await crmApi.workOrderFormSearch({ kind, id })).data?.[0] ?? null) : null;
    void (async () => {
      try {
        const [loc, q] = await Promise.all([one("location", locationIdParam), one("quote", quoteIdParam)]);
        const cust = await one("customer", customerIdParam || loc?.customerId || q?.customerId || "");
        if (cancelled) return;
        if (cust) setCustomer(cust);
        if (loc && (!cust || loc.customerId === cust.value)) {
          setLocation(loc);
          if (loc.meta) setCountyState(loc.meta.toUpperCase());
        }
        if (q) setQuote(q);
      } catch (err) {
        toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerIdParam, locationIdParam, quoteIdParam]);

  const startDay = jobStart.slice(0, 10);
  const nextRuns = React.useMemo(() => nextRunDays(startDay, frequency, Math.max(0, Number(endsAfter) - 1)), [startDay, frequency, endsAfter]);

  // First the job on its own, then each chosen person with their truck, in the order they are listed.
  const [overrideReason, setOverrideReason] = React.useState("");
  const asked = customer
    ? [{ employeeId: undefined, truck: undefined }, ...techs.map((t) => ({ employeeId: t.value, truck: truckOf[t.value] || undefined }))].map((one) => ({
        ...one,
        customerId: customer.value,
        poRequired: poRequired === null ? undefined : poRequired ? ("true" as const) : ("false" as const),
        poNumber: poAfe.trim() || undefined,
        date: startDay || undefined,
        endDate: estimatedEnd.slice(0, 10) || undefined,
        startTime: jobStart.slice(11, 16) || undefined,
        endTime: estimatedEnd.slice(11, 16) || undefined,
      }))
    : [];
  const checked = useDispatchChecks(asked);
  const blocked = checked.results.some(isBlocked);

  function toggleTech(option: CrmWorkOrderPickerOption) {
    setTechs((prev) =>
      prev.some((t) => t.value === option.value) ? prev.filter((t) => t.value !== option.value) : [...prev, option],
    );
  }

  async function handleSave() {
    if (!canManage) {
      toastApiError(new Error("Only admins and supervisors can create work orders"));
      return;
    }
    if (!customer) {
      toastApiError(new Error("Customer is required"));
      return;
    }
    if (estimatedEnd && jobStart && estimatedEnd < jobStart) {
      toastApiError(new Error("The estimated end is before the job start"));
      return;
    }
    if (techs.length && !jobStart) {
      toastApiError(new Error("Pick the job start to put technicians on the dispatch board"));
      return;
    }
    if (recurring && (!jobType || !startDay)) {
      toastApiError(new Error("A recurring series needs a job type and a job start"));
      return;
    }
    setSubmitting(true);
    try {
      // A quote becomes a job before its people go on it, so they are checked before anything is saved.
      const stopped = techs.length > 0 && (await readDispatchChecks(asked)).some(isBlocked);
      if (stopped && !overrideReason.trim()) {
        toastApiError(new Error("Someone on this job is blocked. Choose somebody else, or write a reason to go ahead anyway."));
        return;
      }
      const serviceDate = startDay || undefined;
      const requiredForms = (options?.requiredForms ?? []).filter((f) => (forms[f.id] ?? false) && !ruleForms.includes(f.id)).map((f) => f.id);
      // Fields with no column of their own are kept as text on the work order.
      const notesParts = [
        countyState ? `County/State: ${countyState}` : null,
        pricingRule ? `Pricing: ${pricingRule}` : null,
      ].filter(Boolean);
      const trucks = techs.flatMap(({ value: technicianId }) => (truckOf[technicianId] ? [{ technicianId, truck: truckOf[technicianId] }] : []));
      const crew = {
        poNumber: poAfe.trim() || undefined,
        technicianIds: techs.length ? techs.map((t) => t.value) : undefined,
        trucks: trucks.length ? trucks : undefined,
        overrideReason: stopped ? overrideReason.trim() : undefined,
      };
      // Contact, scope, extra forms and the PO answer are the job's own fields.
      const details = {
        contactId: contact?.value,
        scope: scope.trim() || undefined,
        requiredForms: requiredForms.length ? requiredForms : undefined,
        poRequired: poRequired ?? undefined,
      };
      const hasDetails = Object.values(details).some((value) => value !== undefined);

      let woId: string | undefined;
      if (quote && jobType && location && serviceDate) {
        try {
          const converted = await crmApi.convertQuoteToWorkOrder(quote.value, {
            jobType,
            locationId: location.value,
            serviceDate,
          });
          woId = converted.data?.id;
          // The convert call takes only the job basics; the rest goes on right after.
          if (woId && (crew.poNumber || crew.technicianIds || notesParts.length || hasDetails)) {
            await crmApi.updateWorkOrder(woId, { ...crew, ...details, ...(notesParts.length ? { notes: notesParts.join("\n") } : {}) });
          }
        } catch (err) {
          if (err instanceof ApiError && err.code === "CONVERT_BLOCKED") {
            toastApiError(err);
            return;
          }
          if (woId) throw err;
        }
      }

      if (!woId) {
        const created = await crmApi.createWorkOrder({
          customerId: customer.value,
          locationId: location?.value,
          category: jobType || undefined,
          title: subcategory || undefined,
          serviceDate,
          serviceEndDate: estimatedEnd ? estimatedEnd.slice(0, 10) : undefined,
          status: "OPEN",
          scheduledStart: jobStart || undefined,
          scheduledEnd: estimatedEnd || undefined,
          notes: notesParts.join("\n") || undefined,
          quoteId: quote?.value,
          ...crew,
          ...details,
        });
        woId = created.data?.id;
      }

      let seriesMade = false;
      if (recurring && woId && serviceDate) {
        try {
          await operationsApi.createRecurringSeries({
            customerId: customer.value,
            jobType,
            frequency,
            nextOccurrence: serviceDate,
            firstWorkOrderId: woId,
            endsAfterOccurrences: Number(endsAfter),
          });
          seriesMade = true;
        } catch (err) {
          // The work order exists; say plainly that the series does not.
          toastApiError(err);
        }
      }

      toastSuccess(
        recurring
          ? seriesMade
            ? "Work order and recurring series created"
            : "Work order created · recurring series NOT created"
          : "Work order created",
      );
      router.push(woId ? `/operations/work-orders/${woId}` : "/operations/work-orders");
    } catch (err) {
      toastApiError(err);
    } finally {
      setSubmitting(false);
    }
  }

  const customerOptions = withChosen(customerSearch.options, customer);
  const locationOptions = withChosen(locationSearch.options, location);
  const quoteOptions = withChosen(quoteSearch.options, quote);
  const contactOptions = withChosen(contactSearch.options, contact);

  return (
    <CrmFormPageShell
      cancelHref="/operations/work-orders"
      submitLabel="Create Work Order"
      submitting={submitting}
      onSave={handleSave}
      sections={[
        {
          title: "Customer & Job",
          content: (
            <DashboardFormGrid className="gap-x-4 gap-y-5">
              {!canManage ? (
                <p className="font-sans text-[12px] uppercase text-[#E86A6A] md:col-span-2">
                  Only admins and supervisors can create work orders.
                </p>
              ) : null}
              <DashboardTextField
                label="Find Customer"
                value={customerQ}
                onChange={(e) => setCustomerQ(e.target.value)}
                placeholder="Customer name or code"
              />
              <DashboardSelectField
                label="Customer"
                value={customer?.value ?? ""}
                onChange={(e) => {
                  setCustomer(customerOptions.find((c) => c.value === e.target.value) ?? null);
                  // Site, contact and quote belong to one customer.
                  setLocation(null);
                  setContact(null);
                  setQuote(null);
                  setPoRequired(null);
                }}
                options={customerOptions.map((c) => ({ value: c.value, label: c.label }))}
                placeholder="Select customer…"
                loading={customerSearch.loading}
                emptyMessage="No customer matches"
              />
              <DashboardTextField
                label="Find Location / Well"
                value={locationQ}
                onChange={(e) => setLocationQ(e.target.value)}
                placeholder="Site name, county or city"
              />
              <DashboardSelectField
                label="Location / Well"
                value={location?.value ?? ""}
                onChange={(e) => {
                  const loc = locationOptions.find((l) => l.value === e.target.value) ?? null;
                  setLocation(loc);
                  if (loc?.meta) setCountyState(loc.meta.toUpperCase());
                  // A site picked first brings its customer: the API refuses a site of another customer.
                  if (loc?.customerId && !customer) {
                    crmApi
                      .workOrderFormSearch({ kind: "customer", id: loc.customerId })
                      .then((res) => setCustomer((chosen) => chosen ?? res.data?.[0] ?? null))
                      .catch(toastApiError);
                  }
                }}
                options={locationOptions.map((l) => ({ value: l.value, label: l.meta ? `${l.label} · ${l.meta}` : l.label }))}
                placeholder={customer ? "Select location…" : "Select location (any customer)…"}
                loading={locationSearch.loading}
                emptyMessage="No location matches"
              />
              <DashboardTextField
                label="PO / AFE Number"
                value={poAfe}
                onChange={(e) => setPoAfe(e.target.value)}
                placeholder="Customer PO, AFE or cost code"
              />
              <DashboardTextField
                label="County / State"
                value={countyState}
                onChange={(e) => setCountyState(e.target.value)}
                placeholder="County, state"
              />
              <DashboardSelectField
                label="Customer PO Required"
                value={(poRequired ?? customer?.requiresPo ?? false) ? "yes" : "no"}
                onChange={(e) => setPoRequired(e.target.value === "yes")}
                options={[
                  { value: "no", label: "No" },
                  { value: "yes", label: "Yes" },
                ]}
              />
              <DashboardSelectField
                label="Contact"
                value={contact?.value ?? ""}
                onChange={(e) => setContact(contactOptions.find((c) => c.value === e.target.value) ?? null)}
                options={[
                  { value: "", label: customer ? "No contact" : "Select a customer first" },
                  ...contactOptions.map((c) => ({ value: c.value, label: c.role ? `${c.label} · ${c.role}` : c.label })),
                ]}
                loading={contactSearch.loading}
              />
              <DashboardSelectField
                label="Pricing Rule"
                value={pricingRule}
                onChange={(e) => setPricingRule(e.target.value)}
                options={[
                  { value: "", label: "—" },
                  ...(options?.pricingRules ?? []).filter((p) => !p.customerId || p.customerId === customer?.value),
                ]}
              />
              <DashboardSelectField
                label="Job Type"
                value={jobType}
                onChange={(e) => setJobType(e.target.value)}
                options={[{ value: "", label: "—" }, ...(options?.jobTypes ?? [])]}
              />
              {options?.subcategories?.length ? (
                <DashboardSelectField
                  label="Subcategory"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  options={[{ value: "", label: "—" }, ...options.subcategories]}
                />
              ) : null}
              <DashboardTextField
                label="Job Start (CT)"
                type="datetime-local"
                value={jobStart}
                onChange={(e) => setJobStart(e.target.value)}
              />
              <DashboardTextField
                label="Estimated End (CT)"
                type="datetime-local"
                value={estimatedEnd}
                onChange={(e) => setEstimatedEnd(e.target.value)}
              />
              <DashboardSelectField
                label="Source Quote"
                value={quote?.value ?? ""}
                onChange={(e) => setQuote(quoteOptions.find((q) => q.value === e.target.value) ?? null)}
                options={[
                  { value: "", label: customer ? "No quote" : "Select a customer first" },
                  ...quoteOptions.map((q) => ({ value: q.value, label: `${q.label} · ${q.status ?? ""}` })),
                ]}
                loading={quoteSearch.loading}
              />
              <DashboardTextField label="Quote Status" value={quote?.status ?? "—"} readOnly />
            </DashboardFormGrid>
          ),
        },
        {
          title: "Recurring Schedule",
          content: (
            <div className="space-y-4">
              <div className="flex items-center justify-end">
                <label className="flex items-center gap-3">
                  <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">Repeat</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={recurring}
                    aria-label="Repeat this work order"
                    onClick={() => setRecurring((v) => !v)}
                    className={cn(
                      "relative h-6 w-11 rounded-full transition-colors",
                      recurring ? "bg-[#3D8B6E]" : "bg-[#27272A]",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform",
                        recurring ? "left-5" : "left-0.5",
                      )}
                    />
                  </button>
                </label>
              </div>

              {recurring ? (
                <>
                  <DashboardFormGrid className="gap-x-4 gap-y-5">
                    <DashboardSelectField
                      label="Repeat"
                      value={frequency}
                      onChange={(e) => setFrequency(e.target.value as Frequency)}
                      options={FREQUENCIES.map((f) => ({ value: f.value, label: f.label }))}
                    />
                    <DashboardTextField label="First Run" value={formatRunLabel(jobStart)} readOnly />
                    <DashboardSelectField
                      label="End"
                      value={endsAfter}
                      onChange={(e) => setEndsAfter(e.target.value)}
                      options={[
                        { value: "6", label: "AFTER 6 WORK ORDERS" },
                        { value: "12", label: "AFTER 12 WORK ORDERS" },
                        { value: "24", label: "AFTER 24 WORK ORDERS" },
                      ]}
                    />
                  </DashboardFormGrid>

                  <div>
                    <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">Next Runs</p>
                    {nextRuns.length ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {nextRuns.slice(0, 3).map((ymd) => (
                          <span
                            key={ymd}
                            className="rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]"
                          >
                            {formatYardDate(ymd)}
                          </span>
                        ))}
                        {nextRuns.length > 3 ? (
                          <span className="font-sans text-[12px] uppercase text-[#71717B]">+ {nextRuns.length - 3} more</span>
                        ) : null}
                      </div>
                    ) : (
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">Pick the job start to see the runs.</p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-4 pt-1">
                    <Link
                      href="/operations/recurring-series"
                      className="font-sans text-[12px] uppercase text-[#A1A1AA] hover:text-[#E4E4E7]"
                    >
                      Open Series List
                    </Link>
                  </div>
                </>
              ) : (
                <p className="font-sans text-[12px] uppercase text-[#71717B]">
                  Turn on Repeat to make a recurring series that starts with this work order.
                </p>
              )}
            </div>
          ),
        },
        {
          title: "Crew & Required Documents",
          content: (
            <div className="space-y-5">
              <div>
                <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
                  Assign Technicians · added to the dispatch board to dispatch
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {techs.length === 0 ? (
                    <span className="font-sans text-[12px] uppercase text-[#71717B]">None chosen</span>
                  ) : null}
                  {techs.map((t, index) => (
                    <div key={t.value} className="grid w-full items-start gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-3 md:grid-cols-2">
                      <span className="inline-flex items-center gap-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
                        {t.label}
                        <button
                          type="button"
                          aria-label={`Remove ${t.label}`}
                          className="text-[#71717B] hover:text-[#E4E4E7]"
                          onClick={() => {
                            toggleTech(t);
                            setTruckOf((prev) => ({ ...prev, [t.value]: "" }));
                          }}
                        >
                          ×
                        </button>
                      </span>
                      <TruckSelect
                        label={`Truck for ${t.label}`}
                        value={truckOf[t.value] ?? ""}
                        onChange={(truck) => setTruckOf((prev) => ({ ...prev, [t.value]: truck }))}
                        trucks={truckChoices}
                      />
                      <div className="md:col-span-2">
                        <DispatchChecks checks={notAboutJob(checked.results[index + 1] ?? [])} ready={!customer || checked.ready} />
                      </div>
                    </div>
                  ))}
                </div>
                {customer ? (
                  <div className="mt-3 space-y-3">
                    <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">Checks of the job</p>
                    <DispatchChecks checks={checked.results[0]} ready={checked.ready} />
                    {canOverride(checked.results.flat()) ? <OverrideReason value={overrideReason} onChange={setOverrideReason} /> : null}
                  </div>
                ) : null}
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <DashboardTextField
                    label="Find Technician"
                    value={techQ}
                    onChange={(e) => setTechQ(e.target.value)}
                    placeholder="First or last name"
                  />
                  <DashboardSelectField
                    label="Add Technician"
                    value=""
                    onChange={(e) => {
                      const t = techSearch.options.find((o) => o.value === e.target.value);
                      if (t && !techs.some((x) => x.value === t.value)) toggleTech(t);
                    }}
                    options={techSearch.options
                      .filter((o) => !techs.some((t) => t.value === o.value))
                      .map((o) => ({ value: o.value, label: o.role ? `${o.label} · ${o.role}` : o.label }))}
                    placeholder="Select technician…"
                    loading={techSearch.loading}
                    emptyMessage="No technician matches"
                  />
                </div>
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">Required Forms</p>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">The job completes once these are filed</p>
                </div>
                <ul className="space-y-2">
                  {(options?.requiredForms ?? []).map((f) => (
                    <li
                      key={f.id}
                      className="flex items-center justify-between gap-2 rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] px-3 py-2.5"
                    >
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[#E4E4E7]"
                          disabled={ruleForms.includes(f.id)}
                          checked={ruleForms.includes(f.id) || (forms[f.id] ?? false)}
                          onChange={(e) => setForms((prev) => ({ ...prev, [f.id]: e.target.checked }))}
                        />
                        <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{f.label}</span>
                      </label>
                      {ruleForms.includes(f.id) ? <span className="font-sans text-[12px] text-[#A1A1AA]">Needed by a rule</span> : null}
                    </li>
                  ))}
                </ul>
                {options && !options.requiredForms.length ? (
                  <p className="font-sans text-[13px] text-[#A1A1AA]">No form is published yet. Publish one in Safety → Form templates to require it here.</p>
                ) : null}
              </div>

              <div>
                <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">Job Details / Scope</p>
                <textarea
                  className="min-h-[110px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#71717B]"
                  value={scope}
                  onChange={(e) => setScope(e.target.value)}
                  placeholder="DESCRIBE THE SCOPE, HAZARDS, CLIENT PTW REQUIREMENTS…"
                />
              </div>
            </div>
          ),
        },
      ]}
    />
  );
}
