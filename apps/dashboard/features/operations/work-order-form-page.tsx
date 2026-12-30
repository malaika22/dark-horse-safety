"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardChoiceChips,
  DashboardFormGrid,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  cn,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { CrmFormPageShell } from "@/features/crm/crm-form-page-shell";
import {
  crmApi,
  type CrmQuoteConvertEligibility,
  type CrmWorkOrderFormOptions,
  type CrmWorkOrderPickerOption,
} from "@/lib/crm-api";
import { copiedCrew, copiedForms, copiedJobTypes, copiedTimes } from "@/lib/copy-job";
import { fleetApi } from "@/lib/fleet-api";
import { operationsApi } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useDebouncedValue } from "@/lib/use-url-search";
import { addDaysYmd, formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { canOverride, isBlocked, notAboutJob } from "@/lib/dispatch-checks";
import { DispatchChecks, OverrideReason, readDispatchChecks, useDispatchChecks } from "./dispatch-checks";
import { TruckSelect, useTruckChoices } from "./truck-select";

type PickerKind = "customer" | "location" | "contact" | "quote" | "technician";

// The recurring-series API takes these frequencies.
const FREQUENCIES = [
  { value: "MONTHLY", label: "Every month" },
  { value: "FORTNIGHTLY", label: "Every 2 weeks" },
  { value: "WEEKLY", label: "Every week" },
] as const;
type Frequency = (typeof FREQUENCIES)[number]["value"];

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

/** Server-searched options for one picker (no capped first page). */
export function usePickerSearch(kind: PickerKind, query: string, customerId?: string, enabled = true, /** Raise it to read the list again. */ refresh = 0) {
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
  }, [kind, q, customerId, enabled, key, refresh]);
  // Also while the typing pause runs: the options still answer what was typed before.
  return { options, loading: enabled && loadedFor !== `${kind}|${query.trim()}|${customerId ?? ""}` };
}

export function withChosen(options: CrmWorkOrderPickerOption[], chosen: CrmWorkOrderPickerOption | null) {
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
  /** The work order this one is made like ("Create another like this" on its page). */
  const fromParam = searchParams.get("from") ?? "";
  /** Its number, once the form is filled in from it. */
  const [copiedFrom, setCopiedFrom] = React.useState("");

  const [options, setOptions] = React.useState<CrmWorkOrderFormOptions | null>(null);
  const [customer, setCustomer] = React.useState<CrmWorkOrderPickerOption | null>(null);
  const [customerQ, setCustomerQ] = React.useState("");
  const [location, setLocation] = React.useState<CrmWorkOrderPickerOption | null>(null);
  const [locationQ, setLocationQ] = React.useState("");
  const [quote, setQuote] = React.useState<CrmWorkOrderPickerOption | null>(null);
  /** What the office should know before the quote becomes this job. */
  const [quoteCheck, setQuoteCheck] = React.useState<CrmQuoteConvertEligibility | null>(null);
  const [techs, setTechs] = React.useState<CrmWorkOrderPickerOption[]>([]);
  const [techQ, setTechQ] = React.useState("");
  const [contactQ, setContactQ] = React.useState("");
  const [quoteQ, setQuoteQ] = React.useState("");
  const [poAfe, setPoAfe] = React.useState("");
  const [contact, setContact] = React.useState<CrmWorkOrderPickerOption | null>(null);
  /** Null until the office says otherwise: the customer's own setting is the default. */
  const [poRequired, setPoRequired] = React.useState<boolean | null>(null);
  const [highPriority, setHighPriority] = React.useState(false);
  const [jobTypes, setJobTypes] = React.useState<string[]>([]);
  const jobType = jobTypes.join("; ");
  const [jobStart, setJobStart] = React.useState("");
  const [estimatedEnd, setEstimatedEnd] = React.useState("");
  /** The truck of each chosen technician, by technician. */
  const [truckOf, setTruckOf] = React.useState<Record<string, string>>({});
  const truckChoices = useTruckChoices();
  const [forms, setForms] = React.useState<Record<string, boolean>>({});
  const [title, setTitle] = React.useState("");
  const [scope, setScope] = React.useState("");
  const [recurring, setRecurring] = React.useState(false);
  const [frequency, setFrequency] = React.useState<Frequency>("MONTHLY");
  const [endsAfter, setEndsAfter] = React.useState("12");
  const [submitting, setSubmitting] = React.useState(false);
  // The state above is only seen on the next render: this stops a second submit in the same moment.
  const saving = React.useRef(false);
  const page = React.useRef<HTMLDivElement>(null);
  /** Missing fields are marked from the first try on. */
  const [tried, setTried] = React.useState(false);

  // A customer with one location has nothing to choose, so it is filled in. With more, a guess could send people to the
  // wrong site: the list starts with the sites of the last jobs instead.
  const wantedSite = React.useRef("");
  const fillOnlySite = React.useCallback(async (of: string) => {
    wantedSite.current = of;
    try {
      const { data: sites } = await crmApi.workOrderFormSearch({ kind: "location", customerId: of });
      const only = sites.length === 1 ? sites[0] : undefined;
      if (only && wantedSite.current === of) setLocation((chosen) => chosen ?? only);
    } catch (err) {
      toastApiError(err);
    }
  }, []);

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
  const [siteLoad, setSiteLoad] = React.useState(0);
  const locationSearch = usePickerSearch("location", locationQ, customer?.value, true, siteLoad);
  const noSites = Boolean(customer) && !location && !locationQ && !locationSearch.loading && !locationSearch.options.length;
  // The location is added in another tab, so what is typed here stays; coming back finds it.
  React.useEffect(() => {
    if (!noSites || !customerId) return;
    const back = () => {
      setSiteLoad((count) => count + 1);
      void fillOnlySite(customerId);
    };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [noSites, customerId, fillOnlySite]);
  const contactSearch = usePickerSearch("contact", contactQ, customer?.value, Boolean(customer));
  const quoteSearch = usePickerSearch("quote", quoteQ, customer?.value, Boolean(customer));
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

  // Another job's details to start from, all of them to be changed. What belongs to that one job stays there: its quote
  // (used once), PO number, filed forms and booked time. A person, site or customer no longer on the lists is left out by the search.
  React.useEffect(() => {
    if (!fromParam) return;
    let cancelled = false;
    void (async () => {
      try {
        const [{ data: job }, { data: packet }, { data: known }, trucks] = await Promise.all([
          crmApi.getWorkOrder(fromParam),
          crmApi.getWorkOrderPacket(fromParam),
          crmApi.workOrderFormOptions(),
          fleetApi.truckChoices(),
        ]);
        const crew = copiedCrew(packet.crew);
        const one = async (kind: PickerKind, id?: string | null, of?: string) =>
          id ? ((await crmApi.workOrderFormSearch({ kind, id, customerId: of })).data?.[0] ?? null) : null;
        const [cust, loc, person, people] = await Promise.all([
          one("customer", packet.customer.id),
          one("location", packet.location?.id, packet.customer.id),
          one("contact", packet.contactId, packet.customer.id),
          Promise.all(crew.map((member) => one("technician", member.id))),
        ]);
        if (cancelled) return;
        const times = copiedTimes(job, yardTodayYmd());
        const current = new Set(trucks.data.items.map((truck) => truck.name));
        setCustomer(cust);
        setLocation(cust && loc);
        setContact(cust && person);
        if (!packet.imported && packet.po.required !== Boolean(cust?.requiresPo)) setPoRequired(packet.po.required);
        setJobTypes(copiedJobTypes(packet.jobInfo.jobType, known.jobTypes.map((type) => type.value)));
        if (!packet.imported) setTitle(job.title ?? "");
        setScope(packet.scope ?? "");
        setHighPriority(Boolean(packet.highPriority));
        setJobStart(times.start);
        setEstimatedEnd(times.end);
        setTechs(people.flatMap((found) => found ?? []));
        setTruckOf(Object.fromEntries(crew.map(({ id, truck }) => [id, current.has(truck) ? truck : ""])));
        setForms(copiedForms(packet.requiredForms, known.requiredForms));
        setCopiedFrom(packet.code);
      } catch (err) {
        if (!cancelled) toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fromParam]);

  // Links from a customer, location or quote page pre-select that record (and a location's customer).
  React.useEffect(() => {
    if (fromParam) return;
    let cancelled = false;
    const one = async (kind: PickerKind, id: string) =>
      id ? ((await crmApi.workOrderFormSearch({ kind, id })).data?.[0] ?? null) : null;
    void (async () => {
      try {
        const [loc, q, words] = await Promise.all([
          one("location", locationIdParam),
          one("quote", quoteIdParam),
          // What the client wrote the quote for, in their own words; the job can be made without it.
          quoteIdParam ? crmApi.getQuote(quoteIdParam).then((res) => res.data.clientForm?.jobInformation?.trim() ?? "", () => "") : "",
        ]);
        const [cust, person] = await Promise.all([one("customer", customerIdParam || loc?.customerId || q?.customerId || ""), one("contact", q?.contactId ?? "")]);
        if (cancelled) return;
        if (cust) setCustomer(cust);
        if (loc && (!cust || loc.customerId === cust.value)) setLocation(loc);
        else if (cust) void fillOnlySite(cust.value);
        if (quoteIdParam && (!q || q.status === "CONVERTED")) {
          toastApiError(new Error(q ? `Quote ${q.label} already became a work order. This job will be made without a quote.` : "That quote is no longer on file. This job will be made without a quote."));
        } else if (q && q.customerId === cust?.value) {
          setQuote(q);
          setContact(person);
          setPoAfe(q.poNumber ?? "");
          setScope(/^(n\/a|none)\b/i.test(words) ? "" : words);
        }
      } catch (err) {
        toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerIdParam, locationIdParam, quoteIdParam, fromParam, fillOnlySite]);

  const quoteId = quote?.value;
  React.useEffect(() => {
    if (!quoteId) return;
    let alive = true;
    crmApi
      .quoteConvertEligibility(quoteId)
      .then((res) => alive && setQuoteCheck(res.data))
      .catch((err) => alive && toastApiError(err));
    return () => {
      alive = false;
    };
  }, [quoteId]);
  const quoteAnswer = quoteCheck?.quoteId === quoteId ? quoteCheck : null;
  const quoteStopped = Boolean(quoteAnswer && !quoteAnswer.canConvert);
  const quoteWarnings = quoteAnswer?.checks.filter((check) => !check.ok && !check.stops) ?? [];

  // With a quote, its own check says the same about the customer.
  const customerStop = quote ? null : customer?.stop;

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

  const missing = {
    customer: customer ? "" : "Choose the customer",
    start: jobStart ? "" : "Say when the job starts",
    end: estimatedEnd && jobStart && estimatedEnd < jobStart ? "The end is before the start" : "",
    jobType: recurring && !jobType ? "A repeated job needs a job type" : "",
  };

  async function handleSave() {
    if (!canManage) {
      toastApiError(new Error("Only admins and supervisors can create work orders"));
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
      const stopped = quoteStopped || Boolean(customerStop) || (techs.length > 0 && (await readDispatchChecks(asked)).some(isBlocked));
      if (stopped && !overrideReason.trim()) {
        toastApiError(new Error("Something in red stops this job. Change it, or write a reason to go ahead anyway."));
        saving.current = false;
        setSubmitting(false);
        return;
      }
      const requiredForms = (options?.requiredForms ?? []).filter((f) => (forms[f.id] ?? false) && !ruleForms.includes(f.id)).map((f) => f.id);
      const trucks = techs.flatMap(({ value: technicianId }) => (truckOf[technicianId] ? [{ technicianId, truck: truckOf[technicianId] }] : []));
      // The quote is closed in the same step: it is never used up without a job, nor the other way round.
      const created = await crmApi.createWorkOrder({
        customerId: customer.value,
        locationId: location?.value,
        contactId: contact?.value,
        quoteId: quote?.value,
        category: jobType || undefined,
        status: "OPEN",
        serviceDate: startDay,
        serviceEndDate: estimatedEnd ? estimatedEnd.slice(0, 10) : undefined,
        scheduledStart: jobStart,
        scheduledEnd: estimatedEnd || undefined,
        poNumber: poAfe.trim() || undefined,
        poRequired: poRequired ?? undefined,
        title: title.trim() || undefined,
        scope: scope.trim() || undefined,
        highPriority: highPriority || undefined,
        requiredForms: requiredForms.length ? requiredForms : undefined,
        technicianIds: techs.length ? techs.map((t) => t.value) : undefined,
        trucks: trucks.length ? trucks : undefined,
        overrideReason: stopped ? overrideReason.trim() : undefined,
      });
      const woId = created.data?.id;

      let seriesMade = false;
      if (recurring && woId) {
        try {
          await operationsApi.createRecurringSeries({
            customerId: customer.value,
            jobType,
            frequency,
            nextOccurrence: startDay,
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
            ? "Work order created, and its series with the planned dates"
            : "Work order created · recurring series NOT created"
          : "Work order created",
      );
      // The button stays off until the job opens, so a second click can't make a second job.
      router.push(woId ? `/operations/work-orders/${woId}` : "/operations/work-orders");
    } catch (err) {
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

  return (
    <div data-readable ref={page}>
      <CrmFormPageShell
        cancelHref={fromParam ? `/operations/work-orders/${encodeURIComponent(fromParam)}` : "/operations/work-orders"}
        showTopCancel={false}
        submitLabel="Create Work Order"
        submitting={submitting}
        onSave={handleSave}
        sections={[
          {
            title: "Job",
            content: (
              <div className="space-y-5">
                {!canManage ? <p className="font-sans text-[13px] text-[#FF6467]">Only admins and supervisors can create work orders.</p> : null}
                {fromParam ? (
                  <p className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] text-[#A1A1AA]">
                    {copiedFrom ? `Filled in from ${copiedFrom}. Check the dates, change what is different, then create. Its quote and PO number are not copied.` : "Filling in from the other work order…"}
                  </p>
                ) : null}
                {quote && quote.value === quoteIdParam ? (
                  <p className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] text-[#A1A1AA]">
                    {`Filled in from quote ${quote.label}. Say when the job starts, change what is different, then create. The quote's items and prices go with it.`}
                  </p>
                ) : null}
                <DashboardFormGrid className="gap-x-4 gap-y-5">
                  <DashboardSelectField
                    label="Customer *"
                    value={customer?.value ?? ""}
                    onChange={(e) => {
                      setCustomer(customerOptions.find((c) => c.value === e.target.value) ?? null);
                      // Site, contact and quote belong to one customer.
                      setLocation(null);
                      setContact(null);
                      setQuote(null);
                      setPoRequired(null);
                      wantedSite.current = "";
                      if (e.target.value) void fillOnlySite(e.target.value);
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
                      value={location?.value ?? ""}
                      onChange={(e) => {
                        const loc = locationOptions.find((l) => l.value === e.target.value) ?? null;
                        setLocation(loc);
                        // A site picked first brings its customer: the API refuses a site of another customer.
                        if (loc?.customerId && !customer) {
                          crmApi
                            .workOrderFormSearch({ kind: "customer", id: loc.customerId })
                            .then((res) => setCustomer((chosen) => chosen ?? res.data?.[0] ?? null))
                            .catch(toastApiError);
                        }
                      }}
                      options={locationOptions.map((l) => ({ value: l.value, label: [l.label, l.meta, l.lastJob && l.value !== location?.value && `last job ${formatYardDate(l.lastJob)}`].filter(Boolean).join(" · ") }))}
                      placeholder={customer ? "Choose a location" : "Choose a location of any customer"}
                      loading={locationSearch.loading}
                      onSearch={setLocationQ}
                      emptyMessage={noSites ? "No locations on file for this customer" : customer ? "This customer has no location like that" : "No location matches"}
                      hint={customer && location && !locationQ && locationSearch.options.length === 1 && locationSearch.options[0]?.value === location.value ? "The customer's only location" : null}
                    />
                    {noSites && customer && canManage ? (
                      <Link
                        href={`/crm/locations/new?customerId=${encodeURIComponent(customer.value)}`}
                        target="_blank"
                        className="mt-1.5 inline-block font-sans text-[13px] text-[#E4E4E7] underline underline-offset-2"
                      >
                        Add a location (opens a new tab)
                      </Link>
                    ) : null}
                  </div>
                  <DashboardTextField
                    label="Job start (CT) *"
                    type="datetime-local"
                    value={jobStart}
                    onChange={(e) => setJobStart(e.target.value)}
                    error={tried ? missing.start : null}
                  />
                  <DashboardTextField
                    label="Estimated end (CT)"
                    type="datetime-local"
                    value={estimatedEnd}
                    onChange={(e) => setEstimatedEnd(e.target.value)}
                    error={missing.end}
                  />
                </DashboardFormGrid>
                {options?.jobTypes.length ? (
                  <div className="space-y-2">
                    <DashboardChoiceChips
                      label={recurring ? "Job type *" : "Job type · one or more"}
                      options={options.jobTypes.map((type) => ({ id: type.value, label: type.label }))}
                      value={jobTypes}
                      onChange={setJobTypes}
                    />
                    {tried && missing.jobType ? <p aria-invalid className="font-sans text-[12px] text-[#FF6467]">{missing.jobType}</p> : null}
                  </div>
                ) : null}
                <DashboardTextField
                  label="Job title"
                  value={title}
                  maxLength={200}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Short name technicians see on the phone, e.g. Wellhead inspection"
                />
                <DashboardTextAreaField
                  label="What is to be done"
                  value={scope}
                  maxLength={8000}
                  onChange={(e) => setScope(e.target.value)}
                  placeholder="Scope, hazards, what the customer asks for"
                />
                <DashboardFormGrid className="gap-x-4 gap-y-5">
                  <DashboardSelectField
                    label="Priority"
                    value={highPriority ? "high" : "normal"}
                    onChange={(e) => setHighPriority(e.target.value === "high")}
                    options={[
                      { value: "normal", label: "Normal" },
                      { value: "high", label: "High" },
                    ]}
                    hint="The technician sees High priority on the phone"
                  />
                  <DashboardSelectField
                    label="Customer contact"
                    value={contact?.value ?? ""}
                    onChange={(e) => setContact(contactOptions.find((c) => c.value === e.target.value) ?? null)}
                    options={contactOptions.map((c) => ({ value: c.value, label: c.role ? `${c.label} · ${c.role}` : c.label }))}
                    placeholder={customer ? "No contact" : "Choose a customer first"}
                    disabled={!customer}
                    loading={contactSearch.loading}
                    onSearch={setContactQ}
                    emptyMessage={!customer ? "Choose a customer first" : contactQ ? "No contact matches" : "No contacts for this customer"}
                  />
                  <DashboardSelectField
                    label="Quote"
                    value={quote?.value ?? ""}
                    onChange={(e) => setQuote(quoteOptions.find((q) => q.value === e.target.value) ?? null)}
                    options={quoteOptions.map((q) => ({
                      value: q.value,
                      label: [q.label, q.status && sentenceCase(q.status), q.amount != null && q.amount.toLocaleString("en-US", { style: "currency", currency: "USD" })].filter(Boolean).join(" · "),
                    }))}
                    placeholder={customer ? "No quote" : "Choose a customer first"}
                    disabled={!customer}
                    loading={quoteSearch.loading}
                    onSearch={setQuoteQ}
                    emptyMessage={!customer ? "Choose a customer first" : quoteQ ? "No open quote matches" : "No open quotes for this customer"}
                    hint={quote ? "The job takes the quote's prices, and the quote is closed as converted." : null}
                  />
                  <DashboardTextField label="Customer PO / AFE number" value={poAfe} maxLength={120} onChange={(e) => setPoAfe(e.target.value)} placeholder="PO, AFE or cost code" />
                  <DashboardSelectField
                    label="Does the customer need a PO?"
                    value={(poRequired ?? customer?.requiresPo ?? false) ? "yes" : "no"}
                    onChange={(e) => {
                      if (e.target.value) setPoRequired(e.target.value === "yes");
                    }}
                    options={[
                      { value: "no", label: "No" },
                      { value: "yes", label: "Yes" },
                    ]}
                    hint={customer && poRequired === null ? "From the customer's setting" : null}
                  />
                </DashboardFormGrid>
                {customerStop ? <p className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-2.5 font-sans text-[13px] text-[#E8A0A0]">{customerStop} The job needs a manager&apos;s reason, below under Crew.</p> : null}
                {!quote && customer?.warning ? <p className="rounded-lg border-[0.5px] border-[#CAC897]/40 bg-[#2A2618] px-3 py-2.5 font-sans text-[13px] text-[#CAC897]">{customer.warning} You can still go ahead.</p> : null}
                {quoteStopped ? <p className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-2.5 font-sans text-[13px] text-[#E8A0A0]">{quoteAnswer?.blockerMessage ?? "This quote can't become a job."}</p> : null}
                {quoteWarnings.length ? (
                  <p className="rounded-lg border-[0.5px] border-[#CAC897]/40 bg-[#2A2618] px-3 py-2.5 font-sans text-[13px] text-[#CAC897]">
                    About this quote: {quoteWarnings.map((check) => `${check.label}: ${sentenceCase(check.detail.replace(/_/g, " "))}`).join(". ")}. You can still go ahead.
                  </p>
                ) : null}
              </div>
            ),
          },
          {
            title: "Crew",
            content: (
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
                        }}
                      >
                        ×
                      </button>
                    </span>
                    <TruckSelect
                      label="Truck"
                      aria-label={`Truck for ${t.label}`}
                      value={truckOf[t.value] ?? ""}
                      onChange={(truck) => setTruckOf((prev) => ({ ...prev, [t.value]: truck }))}
                      trucks={truckChoices}
                    />
                    <div className="md:col-span-2">
                      <DispatchChecks checks={notAboutJob(checked.results[index + 1] ?? [])} ready={!customer || checked.ready} />
                    </div>
                  </div>
                ))}
                <DashboardSelectField
                  label="Technician"
                  value=""
                  onChange={(e) => {
                    const t = techSearch.options.find((o) => o.value === e.target.value);
                    if (t) setTechs((prev) => (prev.some((one) => one.value === t.value) ? prev : [...prev, t]));
                  }}
                  options={techSearch.options.filter((o) => !techs.some((t) => t.value === o.value)).map((o) => ({ value: o.value, label: o.role ? `${o.label} · ${o.role}` : o.label }))}
                  placeholder={techs.length ? "Add another technician" : "Add a technician"}
                  loading={techSearch.loading}
                  onSearch={setTechQ}
                  emptyMessage="No technician matches"
                  hint="They go on the dispatch calendar. The phone gets the job when you post it there."
                />
                {customer && (!checked.ready || checked.results[0]?.length) ? (
                  <div className="space-y-2">
                    <p className="font-sans text-[13px] text-[#E4E4E7]">The job itself</p>
                    <DispatchChecks checks={checked.results[0]} ready={checked.ready} />
                  </div>
                ) : null}
                {canOverride(checked.results.flat()) || quoteStopped || customerStop ? <OverrideReason value={overrideReason} onChange={setOverrideReason} /> : null}
              </div>
            ),
          },
          {
            title: "Required forms",
            content: (
              <div className="space-y-3">
                <ul className="space-y-2">
                  {(options?.requiredForms ?? []).map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-2 rounded-lg bg-[#18181B] px-3 py-2.5">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[#E4E4E7]"
                          disabled={ruleForms.includes(f.id)}
                          checked={ruleForms.includes(f.id) || (forms[f.id] ?? false)}
                          onChange={(e) => setForms((prev) => ({ ...prev, [f.id]: e.target.checked }))}
                        />
                        <span className="font-sans text-[14px] text-[#E4E4E7]">{sentenceCase(f.label)}</span>
                      </label>
                      {ruleForms.includes(f.id) ? <span className="font-sans text-[13px] text-[#A1A1AA]">Needed by a rule</span> : null}
                    </li>
                  ))}
                </ul>
                <p className="font-sans text-[13px] text-[#A1A1AA]">
                  {options && !options.requiredForms.length ? <>
                      No form is on the technicians&apos; phones yet, so none can be required. An admin publishes one in{" "}
                      <Link href="/safety/forms" target="_blank" className="text-[#E4E4E7] underline underline-offset-2">
                        Safety &amp; Compliance → Form templates
                      </Link>
                      .
                    </> : "The job can't be completed until these are filed."}
                </p>
              </div>
            ),
          },
          {
            title: "Repeat this job",
            content: (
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
                          if (e.target.value) setFrequency(e.target.value as Frequency);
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
                      Only this first work order is made now. The series keeps the dates; make each next one with “Create another like this” on the last one.
                    </p>
                    <p className="font-sans text-[13px] text-[#A1A1AA]">
                      {nextRuns.length
                        ? `Planned: ${nextRuns.slice(0, 3).map((ymd) => formatYardDate(ymd)).join(" · ")}${nextRuns.length > 3 ? ` · and ${nextRuns.length - 3} more` : ""}`
                        : "Fill in the job start to see the next dates."}
                    </p>
                  </>
                ) : null}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
