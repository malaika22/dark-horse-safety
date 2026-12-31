"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import {
  DashboardChoiceChips,
  DashboardFormGrid,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToolbarButton,
  cn,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { CrmFormPageShell } from "@/features/crm/crm-form-page-shell";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { crmApi, type CrmWorkOrderEditCheck, type CrmWorkOrderPickerOption } from "@/lib/crm-api";
import { editBody, endError, formName, newBody, withFirstDay, type JobFields } from "@/lib/edit-job";
import { operationsApi, type RecurringSeriesFrequency } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useDebouncedValue } from "@/lib/use-url-search";
import { addDaysYmd, formatYardDate } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { canOverride, isBlocked, notAboutJob } from "@/lib/dispatch-checks";
import { FormSkeleton } from "@/features/loading/skeletons";
import { DispatchChecks, OverrideReason, useDispatchChecks } from "./dispatch-checks";
import { onlySite, startJobForm, type JobFormStart } from "./job-form-start";
import { TruckSelect } from "./truck-select";

type PickerKind = "customer" | "location" | "contact" | "quote" | "technician";

const NOTE = "font-sans text-[13px] leading-5 text-[#A1A1AA]";
const BOX = "rounded-lg border-[0.5px] px-3 py-2.5 font-sans text-[13px]";
const RED = cn(BOX, "border-[#7F1D1D] bg-[#3B2020] text-[#E8A0A0]");
const AMBER = cn(BOX, "border-[#CAC897]/40 bg-[#2A2618] text-[#CAC897]");
const PLAIN = cn(BOX, "border-[#27272A] bg-[#18181B] text-[#A1A1AA]");
const LINK = "text-[#E4E4E7] underline underline-offset-2";
/** Refusals that a manager's written reason gets past. */
const REASON_HELPS = ["DISPATCH_BLOCKED", "CUSTOMER_BLOCKED", "CONVERT_BLOCKED"];

/** How often a recurring series repeats; `months` or else `days` between two planned days. */
export const FREQUENCIES: Array<{ value: RecurringSeriesFrequency; label: string; days?: number; months?: number }> = [
  { value: "WEEKLY", label: "Every week", days: 7 },
  { value: "FORTNIGHTLY", label: "Every 2 weeks", days: 14 },
  { value: "MONTHLY", label: "Every month", months: 1 },
  { value: "QUARTERLY", label: "Every 3 months", months: 3 },
  { value: "ANNUALLY", label: "Every year", months: 12 },
];

/** The next `count` run days after `startYmd` for a frequency, "YYYY-MM-DD". */
function nextRunDays(startYmd: string, frequency: RecurringSeriesFrequency, count: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd)) return [] as string[];
  const out: string[] = [];
  const { days, months = 1 } = FREQUENCIES.find((one) => one.value === frequency)!;
  for (let i = 1; i <= count; i++) {
    if (days) out.push(addDaysYmd(startYmd, days * i));
    else {
      const [y, m, d] = startYmd.split("-").map(Number);
      const month = m! - 1 + months * i;
      // Same day of the month, or the month's last day (Jan 31 -> Feb 28).
      const last = new Date(Date.UTC(y!, month + 1, 0)).getUTCDate();
      out.push(new Date(Date.UTC(y!, month, Math.min(d!, last))).toISOString().slice(0, 10));
    }
  }
  return out;
}

/** Server-searched options for one picker (no capped first page). */
export function usePickerSearch(kind: PickerKind, query: string, customerId?: string, enabled = true) {
  const typed = query.trim();
  const q = useDebouncedValue(typed);
  const { data, error, busy, reload } = useRecordData<CrmWorkOrderPickerOption[]>(enabled ? `${kind}|${q}|${customerId ?? ""}` : "", () =>
    enabled ? crmApi.workOrderFormSearch({ kind, q: q || undefined, customerId: customerId || undefined }) : Promise.resolve({ data: [] }),
  );
  // Also while the typing pause runs: the options still answer what was typed before.
  return { options: data ?? [], error, loading: enabled && (busy || q !== typed), reload };
}

export function withChosen(options: CrmWorkOrderPickerOption[], chosen: CrmWorkOrderPickerOption | null) {
  return chosen && !options.some((o) => o.value === chosen.value) ? [chosen, ...options] : options;
}

/** What saving the edit would say, asked again once the typing stops. Null while there is nothing to ask. */
function useEditCheck(id: string | undefined, body: Record<string, unknown> | null) {
  const key = id && body ? JSON.stringify(body) : "";
  const wanted = useDebouncedValue(key);
  const { data, error, busy, reload } = useRecordData<CrmWorkOrderEditCheck | null>(wanted, () =>
    id && wanted ? crmApi.checkWorkOrderEdit(id, JSON.parse(wanted) as Record<string, unknown>) : Promise.resolve({ data: null }),
  );
  const ready = !busy && wanted === key;
  return { answer: ready ? data : null, error, ready, reload };
}

/** One form for a new work order (empty, from a quote, or like another job) and for one that is edited. */
export function WorkOrderFormPage({ workOrderId }: { workOrderId?: string }) {
  const params = useSearchParams();
  const asked = {
    editId: workOrderId,
    /** The work order this one is made like ("Create another like this" on its page). */
    copyId: params.get("from") ?? undefined,
    quoteId: params.get("quoteId") ?? undefined,
    customerId: params.get("customerId") ?? undefined,
    locationId: params.get("locationId") ?? undefined,
  };
  const key = JSON.stringify(asked);
  const { data, error, busy, reload } = useRecordData(key, () => startJobForm(asked));
  if (busy || (!data && !error)) return <FormSkeleton what="the form" look="records" back={false} sections={[4, 4, 4]} />;
  if (!data) {
    return (
      <div data-readable className="bg-shell p-5">
        {error && !workOrderId ? (
          <RecordEmpty
            kind="failed"
            title="The form could not be filled in"
            why={error}
            action={{ label: "Try again", onClick: reload }}
            link={key === "{}" ? null : { label: "Start an empty work order", href: "/operations/work-orders/new" }}
          />
        ) : (
          <RecordLoad what="the form" error={error} onRetry={reload} />
        )}
      </div>
    );
  }
  return <WorkOrderForm key={key} start={data} another={params.get("another") === "1"} repeat={params.get("repeat") === "1"} backHref={workOrderId || asked.copyId ? `/operations/work-orders/${encodeURIComponent(workOrderId ?? asked.copyId!)}` : asked.quoteId ? `/crm/quotes/${encodeURIComponent(asked.quoteId)}` : params.get("repeat") === "1" ? "/operations/recurring-series" : "/operations/work-orders"} />;
}

function WorkOrderForm({ start, another: wantsAnother, repeat, backHref }: { start: JobFormStart; another: boolean; repeat: boolean; backHref: string }) {
  const router = useRouter();
  // Work orders are made and changed by admins and supervisors (the API refuses others).
  const canManage = useCanManage();
  const { job, options, trucks } = start;

  const [typed, setTyped] = React.useState(start.fields);
  const [customer, setCustomer] = React.useState(start.customer);
  const [customerQ, setCustomerQ] = React.useState("");
  const [location, setLocation] = React.useState(start.location);
  const [locationQ, setLocationQ] = React.useState("");
  const [contact, setContact] = React.useState(start.contact);
  const [contactQ, setContactQ] = React.useState("");
  const [quote, setQuote] = React.useState(start.quote);
  const [quoteQ, setQuoteQ] = React.useState("");
  /** A quote that became a job already makes another one only when the person says so. */
  const [another, setAnother] = React.useState(wantsAnother);
  const [techs, setTechs] = React.useState(start.crew);
  const [techQ, setTechQ] = React.useState("");
  const [truckOf, setTruckOf] = React.useState(start.truckOf);
  const [recurring, setRecurring] = React.useState(repeat);
  const [frequency, setFrequency] = React.useState<RecurringSeriesFrequency>("MONTHLY");
  const [endsAfter, setEndsAfter] = React.useState("12");
  const [overrideReason, setOverrideReason] = React.useState("");
  /** What the server stopped at the last try, until something is changed. */
  const [refused, setRefused] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  // The state above is only seen on the next render: this stops a second submit in the same moment.
  const saving = React.useRef(false);
  const page = React.useRef<HTMLDivElement>(null);
  /** Missing fields are marked from the first try on. */
  const [tried, setTried] = React.useState(false);

  const customerId = customer?.value;
  const now: JobFields = { ...typed, customerId: customerId ?? "", locationId: location?.value ?? "", contactId: contact?.value ?? "" };
  const set = (change: Partial<JobFields>) => {
    setTyped((before) => ({ ...before, ...change }));
    setRefused(null);
  };

  const wantedSite = React.useRef(customerId ?? "");
  const fillOnlySite = async (of: string) => {
    wantedSite.current = of;
    try {
      const only = await onlySite(of);
      if (only && wantedSite.current === of) setLocation((chosen) => chosen ?? only);
    } catch (err) {
      toastApiError(err);
    }
  };
  const chooseCustomer = (chosen: CrmWorkOrderPickerOption | null) => {
    setCustomer(chosen);
    // Site, contact and quote belong to one customer.
    setLocation(null);
    setContact(null);
    setQuote(null);
    set({ poRequired: Boolean(chosen?.requiresPo) });
    wantedSite.current = "";
    if (chosen) void fillOnlySite(chosen.value);
  };

  const customerSearch = usePickerSearch("customer", customerQ, undefined, !job?.customerFixed);
  const locationSearch = usePickerSearch("location", locationQ, customerId);
  const contactSearch = usePickerSearch("contact", contactQ, customerId, Boolean(customer));
  const quoteSearch = usePickerSearch("quote", quoteQ, customerId, Boolean(customer) && !job);
  const techSearch = usePickerSearch("technician", techQ, undefined, !job);
  const lists = [
    ["customers", customerSearch],
    ["locations", locationSearch],
    ["contacts", contactSearch],
    ["quotes", quoteSearch],
    ["technicians", techSearch],
  ] as const;
  const failedLists = lists.filter(([, search]) => search.error);

  const noSites = Boolean(customer) && !location && !locationQ && !locationSearch.loading && !locationSearch.error && !locationSearch.options.length;
  // The location is added in another tab, so what is typed here stays; coming back finds it.
  const lookAgain = React.useEffectEvent(() => {
    locationSearch.reload();
    if (customerId) void fillOnlySite(customerId);
  });
  React.useEffect(() => {
    if (!noSites) return;
    const back = () => lookAgain();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [noSites]);

  // The forms the rules already ask of this customer and job type (CRM → Required Forms).
  const jobType = now.jobTypes.join("; ");
  const rules = useRecordData(customerId ? `${customerId}|${jobType}` : "", () =>
    customerId ? crmApi.listFormRules({ customerId, jobType: jobType || undefined, on: "yes", pageSize: 200 }).then((res) => ({ data: res.data.items })) : Promise.resolve({ data: [] }),
  );
  // Without a job type yet, only the rules for all types are sure to apply.
  const ruleFormIds = new Set((rules.busy ? [] : (rules.data ?? [])).filter((rule) => jobType || !rule.jobType).flatMap((rule) => rule.form?.id ?? []));
  const ruleForms = options.requiredForms.filter((form) => ruleFormIds.has(form.id)).map((form) => formName(form.label));
  // A form or a job type of an older job that is on no list any more stays until it is taken off.
  const formNames = [...new Set([...start.fields.forms, ...options.requiredForms.map((form) => formName(form.label))])];
  const types = [...new Set([...options.jobTypes.map((type) => type.value), ...start.fields.jobTypes])];

  const quoteId = quote?.value;
  const eligibility = useRecordData(quoteId ?? "", () => (quoteId ? crmApi.quoteConvertEligibility(quoteId) : Promise.resolve({ data: null })));
  const quoteAnswer = quoteId && eligibility.data?.quoteId === quoteId ? eligibility.data : null;
  const quoteStop = quoteAnswer?.blockerMessage;
  // Its prices are no question: the job takes the quote's own.
  const quoteWarnings = quoteAnswer?.checks.filter((check) => !check.ok && !check.stops && check.key !== "pricing") ?? [];

  const change = job ? editBody(start.fields, now) : {};
  const changed = Object.keys(change).length > 0;
  const datesTouched = !job || "serviceDate" in change;
  const missing = {
    customer: customer ? "" : "Choose the customer",
    start: datesTouched && !now.firstDay ? "Say when the job starts" : "",
    end: (datesTouched && endError(now)) || "",
    jobType: recurring && !jobType ? "A repeated job needs a job type" : "",
    another: quote && quoteAnswer?.alreadyConverted && !another ? "Say that this is another job, or take the quote off" : "",
  };

  // While a job is edited the server says what saving would; for a new one, what it would say of each chosen person.
  const askable = changed && !missing.start && !missing.end && customer;
  const edit = useEditCheck(job?.id, askable ? { ...change, expectedUpdatedAt: job!.updatedAt } : null);
  const asked =
    customer && !job
      ? techs.map((tech) => ({
          employeeId: tech.value,
          truck: truckOf[tech.value] || undefined,
          customerId: customer.value,
          poRequired: now.poRequired ? ("true" as const) : ("false" as const),
          poNumber: now.poNumber.trim() || undefined,
          date: now.firstDay || undefined,
          endDate: now.lastDay || undefined,
          startTime: now.startTime || undefined,
          endTime: now.endTime || undefined,
        }))
      : [];
  const checked = useDispatchChecks(asked);
  const checks = job ? (edit.answer?.people.flatMap((person) => person.checks) ?? []) : checked.results.flat();
  // With a quote, its own check says the same about the customer.
  const customerStop = job ? edit.answer?.stop : quote ? null : customer?.stop;
  const reasonHelps = canOverride(checks) || (!isBlocked(checks) && Boolean(customerStop || quoteStop || refused));

  async function handleSave(status: "OPEN" | "DRAFT") {
    if (!canManage) {
      toastApiError(new Error("Only admins and supervisors can create and change work orders"));
      return;
    }
    if (job && !changed) {
      router.push(backHref);
      return;
    }
    setTried(true);
    if (!customer || Object.values(missing).some(Boolean)) {
      toastApiError(new Error("Fill in the fields marked in red"));
      // The button is at the bottom of a long form: show the first one, once it is marked.
      window.setTimeout(() => page.current?.querySelector("[aria-invalid=true]")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
      return;
    }
    if (saving.current) return;
    saving.current = true;
    setSubmitting(true);
    try {
      const reason = reasonHelps ? overrideReason.trim() : undefined;
      if (!reason && (reasonHelps || isBlocked(checks))) {
        throw new Error(reasonHelps ? "Something in red stops this job. Change it, or write a reason to go ahead anyway." : "Something in red stops this job, and no reason gets past it. Change it first.");
      }
      if (job) {
        await crmApi.updateWorkOrder(job.id, { ...change, expectedUpdatedAt: job.updatedAt, overrideReason: reason });
        toastSuccess("Work order saved");
        router.push(backHref);
        return;
      }
      const given = techs.flatMap(({ value: technicianId }) => (truckOf[technicianId] ? [{ technicianId, truck: truckOf[technicianId] }] : []));
      // The quote is closed in the same step: it is never used up without a job, nor the other way round.
      const body = {
        ...newBody({ ...now, forms: now.forms.filter((name) => !ruleForms.includes(name)) }, Boolean(customer.requiresPo)),
        status,
        quoteId,
        anotherJob: quoteAnswer?.alreadyConverted || undefined,
        technicianIds: techs.length ? techs.map((tech) => tech.value) : undefined,
        trucks: given.length ? given : undefined,
        overrideReason: reason,
      };
      // The series is made in the same step: both are saved, or neither.
      const created = await (recurring ? operationsApi.createRecurringSeries({ job: body, frequency, endsAfterOccurrences: Number(endsAfter) }) : crmApi.createWorkOrder(body));
      toastSuccess(`${status === "DRAFT" ? "Draft saved" : "Work order created"}${recurring ? ", and its recurring series" : ""}`);
      // The button stays off until the job opens, so a second click can't make a second job.
      router.push(`/operations/work-orders/${created.data.id}`);
    } catch (err) {
      if (err instanceof ApiError && REASON_HELPS.includes(err.code)) setRefused(err.message);
      toastApiError(err);
      saving.current = false;
      setSubmitting(false);
    }
  }

  // The chosen one stays listed, but not among the matches of a search.
  const customerOptions = customerQ ? customerSearch.options : withChosen(customerSearch.options, customer);
  const locationOptions = locationQ ? locationSearch.options : withChosen(locationSearch.options, location);
  const quoteOptions = quoteQ ? quoteSearch.options : withChosen(quoteSearch.options, quote);
  const contactOptions = contactQ ? contactSearch.options : withChosen(contactSearch.options, contact);
  const nextRuns = nextRunDays(now.firstDay, frequency, Math.max(0, Number(endsAfter) - 1));
  const quoteLabel = quote?.label ?? job?.quoteNumber;

  const jobSection = (
    <div className="space-y-5">
      {!canManage ? <p className="font-sans text-[13px] text-[#FF6467]">Only admins and supervisors can create and change work orders.</p> : null}
      {start.from ? (
        <p className={PLAIN}>
          Filled in from {start.from}. {quote ? "Say when the job starts" : "Check the dates"}, change what is different, then create.{" "}
          {start.quote ? "The quote's items and prices go with it." : "Its quote and PO number are not copied."}
        </p>
      ) : null}
      {start.leftOut.length ? <p className={AMBER}>Not filled in, because it can&apos;t be picked any more: {new Intl.ListFormat("en").format(start.leftOut)}.</p> : null}
      {failedLists.length ? (
        <p role="alert" className={cn(RED, "flex flex-wrap items-center gap-3")}>
          These lists could not be loaded: {new Intl.ListFormat("en").format(failedLists.map(([name]) => name))}.
          <DashboardToolbarButton onClick={() => failedLists.forEach(([, search]) => search.reload())}>Try again</DashboardToolbarButton>
        </p>
      ) : null}
      <DashboardFormGrid className="gap-x-4 gap-y-5">
        <DashboardSelectField
          label="Customer *"
          value={now.customerId}
          disabled={Boolean(job?.customerFixed)}
          hint={job?.customerFixed}
          onChange={(e) => {
            if (e.target.value !== now.customerId) chooseCustomer(customerOptions.find((c) => c.value === e.target.value) ?? null);
          }}
          options={customerOptions.map((c) => ({ value: c.value, label: c.label }))}
          placeholder="Choose a customer"
          loading={customerSearch.loading}
          onSearch={setCustomerQ}
          emptyMessage="No customer matches"
          error={tried ? missing.customer : null}
        />
        <div>
          <DashboardSelectField
            label="Location / Well"
            value={now.locationId}
            onChange={(e) => {
              const chosen = locationOptions.find((l) => l.value === e.target.value) ?? null;
              setLocation(chosen);
              setRefused(null);
              // A site picked first brings its customer: the API refuses a site of another customer.
              if (chosen?.customerId && !customer) {
                crmApi
                  .workOrderFormSearch({ kind: "customer", id: chosen.customerId })
                  .then(({ data: [owner] }) => {
                    if (!owner) throw new Error("The customer of this location is no longer on the list. Choose another location.");
                    setCustomer((before) => before ?? owner);
                    set({ poRequired: Boolean(owner.requiresPo) });
                  })
                  .catch((err) => {
                    setLocation(null);
                    toastApiError(err);
                  });
              }
            }}
            options={locationOptions.map((l) => ({ value: l.value, label: [l.label, l.meta, l.lastJob && l.value !== location?.value && `last job ${formatYardDate(l.lastJob)}`].filter(Boolean).join(" · ") }))}
            placeholder={job ? "No location" : customer ? "Choose a location" : "Choose a location of any customer"}
            loading={locationSearch.loading}
            onSearch={setLocationQ}
            emptyMessage={noSites ? "No locations on file for this customer" : customer ? "This customer has no location like that" : "No location matches"}
            hint={customer && location && !locationQ && locationSearch.options.length === 1 && locationSearch.options[0]?.value === location.value ? "The customer's only location" : null}
          />
          {noSites && customer && canManage ? (
            <Link href={`/crm/locations/new?customerId=${encodeURIComponent(customer.value)}`} target="_blank" className="mt-1.5 inline-block font-sans text-[13px] text-[#E4E4E7] underline underline-offset-2">
              Add a location (opens a new tab)
            </Link>
          ) : null}
        </div>
        <DashboardTextField label="First day *" type="date" value={now.firstDay} disabled={Boolean(job?.dateFixed)} error={tried || job ? missing.start : null} onChange={(e) => set(withFirstDay(now, e.target.value))} />
        <DashboardTextField label="Start time (CT)" type="time" value={now.startTime} disabled={Boolean(job?.dateFixed)} onChange={(e) => set({ startTime: e.target.value })} />
        <DashboardTextField label="Last day" type="date" value={now.lastDay} disabled={Boolean(job?.dateFixed)} error={missing.end} hint="Empty for a job of one day" onChange={(e) => set({ lastDay: e.target.value })} />
        <DashboardTextField label="End time (CT)" type="time" value={now.endTime} disabled={Boolean(job?.dateFixed)} onChange={(e) => set({ endTime: e.target.value })} />
      </DashboardFormGrid>
      {job ? <p className={NOTE}>{job.dateFixed ?? "Everybody on the job moves with it and is told on the phone."}</p> : null}
      {types.length ? (
        <div className="space-y-2">
          <DashboardChoiceChips
            label={recurring ? "Job type *" : "Job type · one or more"}
            options={types.map((type) => ({ id: type, label: options.jobTypes.find((known) => known.value === type)?.label ?? type }))}
            value={now.jobTypes}
            onChange={(jobTypes) => set({ jobTypes })}
          />
          {tried && missing.jobType ? (
            <p aria-invalid className="font-sans text-[12px] text-[#FF6467]">
              {missing.jobType}
            </p>
          ) : null}
        </div>
      ) : null}
      <DashboardTextField label="Job title" value={now.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} placeholder="Short name technicians see on the phone, e.g. Wellhead inspection" />
      <DashboardTextAreaField label="What is to be done" value={now.scope} maxLength={8000} onChange={(e) => set({ scope: e.target.value })} placeholder="Scope, hazards, what the customer asks for" />
      <DashboardFormGrid className="gap-x-4 gap-y-5">
        <DashboardSelectField
          label="Priority"
          value={now.highPriority ? "high" : "normal"}
          onChange={(e) => {
            if (e.target.value) set({ highPriority: e.target.value === "high" });
          }}
          options={[
            { value: "normal", label: "Normal" },
            { value: "high", label: "High" },
          ]}
          hint="The technician sees High priority on the phone"
        />
        <DashboardSelectField
          label="Customer contact"
          value={now.contactId}
          onChange={(e) => {
            setContact(contactOptions.find((c) => c.value === e.target.value) ?? null);
            setRefused(null);
          }}
          options={contactOptions.map((c) => ({ value: c.value, label: c.role ? `${c.label} · ${c.role}` : c.label }))}
          placeholder={customer ? "No contact" : "Choose a customer first"}
          disabled={!customer}
          loading={contactSearch.loading}
          onSearch={setContactQ}
          emptyMessage={!customer ? "Choose a customer first" : contactQ ? "No contact matches" : "No contacts for this customer"}
        />
        <DashboardSelectField
          label="Does the customer need a PO?"
          value={now.poRequired ? "yes" : "no"}
          onChange={(e) => {
            if (e.target.value) set({ poRequired: e.target.value === "yes" });
          }}
          options={[
            { value: "no", label: "No" },
            { value: "yes", label: "Yes" },
          ]}
          hint={customer && now.poRequired === Boolean(customer.requiresPo) ? "As the customer's own setting" : null}
        />
        <DashboardTextField label="Customer PO / AFE number" value={now.poNumber} maxLength={120} onChange={(e) => set({ poNumber: e.target.value })} placeholder="PO, AFE or cost code" />
        <DashboardTextField label="PO date" type="date" value={now.poDate} onChange={(e) => set({ poDate: e.target.value })} />
        {job ? null : (
          <DashboardSelectField
            label="Quote"
            value={quoteId ?? ""}
            onChange={(e) => {
              setQuote(quoteOptions.find((q) => q.value === e.target.value) ?? null);
              setAnother(false);
              setRefused(null);
            }}
            options={quoteOptions.map((q) => ({
              value: q.value,
              label: [q.label, q.status && sentenceCase(q.status), q.amount != null && q.amount.toLocaleString("en-US", { style: "currency", currency: "USD" })].filter(Boolean).join(" · "),
            }))}
            placeholder={customer ? "No quote" : "Choose a customer first"}
            disabled={!customer}
            loading={quoteSearch.loading}
            onSearch={setQuoteQ}
            emptyMessage={!customer ? "Choose a customer first" : quoteQ ? "No open quote matches" : "No open quotes for this customer"}
            hint={quote && !quoteAnswer?.alreadyConverted ? "The quote is closed as converted when the job is made" : null}
          />
        )}
      </DashboardFormGrid>
      {customer ? (
        <p className={PLAIN}>
          {quoteLabel ? (
            `Prices: as on quote ${quoteLabel}.`
          ) : customer.prices ? (
            <>
              Prices: <RecordLink href={`/crm/accounts/${customer.value}?tab=rules`}>this customer&apos;s own prices ({customer.prices})</RecordLink>, and the <RecordLink href="/crm/price-list">price list</RecordLink> for every other item.
            </>
          ) : (
            <>
              Prices: the <RecordLink href="/crm/price-list">price list</RecordLink>. This customer has no prices of their own.
            </>
          )}
          {job ? " The quote of a job is linked and unlinked on its page." : null}
        </p>
      ) : null}
      {quote && quoteAnswer?.alreadyConverted ? (
        <div className={AMBER}>
          <p>
            Quote {quote.label} already became {quoteAnswer.jobs.length ? "" : "a work order. That job is cancelled or no longer on it."}
            {quoteAnswer.jobs.map((made, index) => (
              <React.Fragment key={made.id}>
                {index ? ", " : null}
                <RecordLink href={`/operations/work-orders/${made.id}`}>{made.code}</RecordLink>
              </React.Fragment>
            ))}
            {quoteAnswer.jobs.length ? "." : null}
          </p>
          <label className="mt-2 flex items-center gap-2 text-[14px] text-[#E4E4E7]">
            <input type="checkbox" className="h-4 w-4 accent-[#E4E4E7]" checked={another} aria-invalid={tried && Boolean(missing.another)} onChange={(e) => setAnother(e.target.checked)} />
            This is another job from the same quote
          </label>
          {tried && missing.another ? <p className="mt-1 text-[12px] text-[#FF6467]">{missing.another}</p> : null}
        </div>
      ) : null}
      {quote && eligibility.error ? <RecordLoad what="the checks of this quote" error={eligibility.error} onRetry={eligibility.reload} /> : null}
      {customerStop ? <p className={RED}>{customerStop} The job needs a manager&apos;s reason, below.</p> : null}
      {!quote && customer?.warning && (!job || "customerId" in change) ? <p className={AMBER}>{customer.warning} You can still go ahead.</p> : null}
      {quoteStop ? <p className={RED}>{quoteStop} The job needs a manager&apos;s reason, below.</p> : null}
      {quoteWarnings.length ? (
        <p className={AMBER}>About this quote: {quoteWarnings.map((check) => `${check.label}: ${sentenceCase(check.detail.replace(/_/g, " "))}`).join(". ")}. You can still go ahead.</p>
      ) : null}
    </div>
  );

  const crewSection = (
    <div className="space-y-4">
      {techs.map((t, index) => (
        <div key={t.value} className="grid w-full items-start gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-3 md:grid-cols-2">
          <span className="inline-flex items-center gap-1.5 font-sans text-[14px] text-[#E4E4E7]">
            {personCase(t.label)}
            <button
              type="button"
              aria-label={`Remove ${t.label}`}
              className="px-1 text-[#A1A1AA] hover:text-[#E4E4E7]"
              onClick={() => {
                setTechs((prev) => prev.filter((one) => one.value !== t.value));
                setTruckOf((prev) => ({ ...prev, [t.value]: "" }));
                setRefused(null);
              }}
            >
              ×
            </button>
          </span>
          <TruckSelect
            label="Truck"
            value={truckOf[t.value] ?? ""}
            onChange={(truck) => {
              setTruckOf((prev) => ({ ...prev, [t.value]: truck }));
              setRefused(null);
            }}
            trucks={trucks}
          />
          <div className="md:col-span-2">
            <DispatchChecks checks={notAboutJob(checked.results[index] ?? [])} ready={!customer || checked.ready} />
          </div>
        </div>
      ))}
      <DashboardSelectField
        label="Technician"
        value=""
        onChange={(e) => {
          const t = techSearch.options.find((o) => o.value === e.target.value);
          if (t) setTechs((prev) => (prev.some((one) => one.value === t.value) ? prev : [...prev, t]));
          setRefused(null);
        }}
        options={techSearch.options.filter((o) => !techs.some((t) => t.value === o.value)).map((o) => ({ value: o.value, label: o.role ? `${o.label} · ${o.role}` : o.label }))}
        placeholder={techs.length ? "Add another technician" : "Add a technician"}
        loading={techSearch.loading}
        onSearch={setTechQ}
        emptyMessage="No technician matches"
        hint="They go on the dispatch calendar. The phone gets the job when you post it there."
      />
      {techs.length && !customer ? <p className={NOTE}>Choose the customer to see the checks of these people.</p> : null}
      {checked.results[0]?.some((check) => check.about === "JOB") ? (
        <div className="space-y-2">
          <p className="font-sans text-[13px] text-[#E4E4E7]">The job itself</p>
          <DispatchChecks checks={checked.results[0].filter((check) => check.about === "JOB")} />
        </div>
      ) : null}
      {checked.failed ? <p className={AMBER}>The checks of these people could not be read. They are made again when you save, and the job is refused if one of them stops it.</p> : null}
    </div>
  );

  const editedCrewSection = job ? (
    <div className="space-y-4">
      <p className={NOTE}>
        People and trucks are changed in{" "}
        <Link href={job.dispatchHref} className={LINK}>
          Dispatch
        </Link>
        .
      </p>
      {edit.answer?.refused ? (
        <p role="alert" className={RED}>
          {edit.answer.refused}
        </p>
      ) : null}
      {askable && edit.error ? (
        <p role="alert" className={AMBER}>
          The checks could not be read. They are made again when you save.{" "}
          <button type="button" className={LINK} onClick={edit.reload}>
            Try again
          </button>
        </p>
      ) : null}
      {askable && !edit.error && !edit.ready ? <p className={NOTE}>Checking…</p> : null}
      {edit.answer?.people.map((person) => (
        <div key={person.id} className="space-y-2">
          <p className="font-sans text-[14px] text-[#E4E4E7]">{personCase(person.name)}</p>
          <DispatchChecks checks={person.checks} />
        </div>
      ))}
    </div>
  ) : null;

  const formsSection = (
    <div className="space-y-3">
      <ul className="space-y-2">
        {formNames.map((name) => {
          const byRule = ruleForms.includes(name);
          return (
            <li key={name} className="flex items-center justify-between gap-2 rounded-lg bg-[#18181B] px-3 py-2.5">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[#E4E4E7]"
                  disabled={byRule}
                  checked={byRule || now.forms.includes(name)}
                  onChange={(e) => set({ forms: formNames.filter((one) => (one === name ? e.target.checked : now.forms.includes(one))) })}
                />
                <span className="font-sans text-[14px] text-[#E4E4E7]">{sentenceCase(name)}</span>
              </label>
              {byRule ? <span className="font-sans text-[13px] text-[#A1A1AA]">Needed by a rule</span> : null}
            </li>
          );
        })}
      </ul>
      {rules.error ? (
        <p role="alert" className={AMBER}>
          The rules for this customer could not be loaded, so forms they ask for are not marked here. They stay needed.{" "}
          <button type="button" className={LINK} onClick={rules.reload}>
            Try again
          </button>
        </p>
      ) : null}
      <p className="font-sans text-[13px] text-[#A1A1AA]">
        {formNames.length ? (
          "The job can't be completed until these are filed."
        ) : (
          <>
            No form is on the technicians&apos; phones yet, so none can be required. An admin publishes one in{" "}
            <Link href="/safety/forms" target="_blank" className={LINK}>
              Safety &amp; Compliance → Form templates
            </Link>
            .
          </>
        )}
      </p>
    </div>
  );

  const repeatSection = (
    <div className="space-y-4">
      <label className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={recurring}
          aria-label="Repeat this work order"
          onClick={() => setRecurring((v) => !v)}
          className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", recurring ? "bg-[#3D8B6E]" : "bg-[#27272A]")}
        >
          <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white", recurring ? "left-5" : "left-0.5")} />
        </button>
        <span className="font-sans text-[14px] text-[#E4E4E7]">Make a series that starts with this work order</span>
      </label>
      {recurring ? (
        <>
          <DashboardFormGrid className="gap-x-4 gap-y-5">
            <DashboardSelectField
              label="How often"
              value={frequency}
              onChange={(e) => {
                if (e.target.value) setFrequency(e.target.value as RecurringSeriesFrequency);
              }}
              options={FREQUENCIES.map((f) => ({ value: f.value, label: f.label }))}
            />
            <DashboardSelectField
              label="Ends"
              value={endsAfter}
              onChange={(e) => {
                if (e.target.value) setEndsAfter(e.target.value);
              }}
              options={["6", "12", "24"].map((count) => ({ value: count, label: `After ${count} work orders` }))}
            />
          </DashboardFormGrid>
          <p className="font-sans text-[13px] text-[#A1A1AA]">
            Only this first work order is made now. For each planned day after it, a manager presses “Make next work order” on the page of the series. The next ones get the same customer, site, contact, job type, title, text,
            hours and people with their trucks. The priority, the PO number, the quote and the forms ticked by hand stay with this one.
          </p>
          <p className="font-sans text-[13px] text-[#A1A1AA]">
            {nextRuns.length
              ? `Planned: ${nextRuns.slice(0, 3).map((ymd) => formatYardDate(ymd)).join(" · ")}${nextRuns.length > 3 ? ` · and ${nextRuns.length - 3} more` : ""}`
              : "Fill in the first day to see the next dates."}
          </p>
        </>
      ) : null}
    </div>
  );

  return (
    <div data-readable ref={page}>
      <CrmFormPageShell
        cancelHref={backHref}
        showTopCancel={false}
        submitLabel={`${job ? "Save changes" : "Create work order"}${reasonHelps ? " anyway" : ""}`}
        submitting={submitting}
        onSave={() => handleSave("OPEN")}
        extraFooterActions={
          job ? null : (
            <DashboardToolbarButton disabled={submitting} onClick={() => void handleSave("DRAFT")}>
              Save as draft
            </DashboardToolbarButton>
          )
        }
        sections={[
          { title: "Job", content: jobSection },
          { title: "Crew", content: editedCrewSection ?? crewSection },
          { title: "Required forms", content: formsSection },
          ...(job ? [] : [{ title: "Repeat this job", content: repeatSection }]),
        ]}
        preFooter={
          reasonHelps ? (
            <div className="space-y-3" role="alert">
              {refused ? <p className={RED}>{refused}</p> : null}
              <OverrideReason value={overrideReason} onChange={setOverrideReason} />
            </div>
          ) : null
        }
      />
    </div>
  );
}
