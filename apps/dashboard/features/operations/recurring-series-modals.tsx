"use client";

import * as React from "react";
import { ApiError } from "@dark-horse-safety/api-client";
import {
  DashboardChoiceChips,
  DashboardFormGrid,
  DashboardModal,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToolbarButton,
  nameCase,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { crmApi, type CrmWorkOrderPickerOption } from "@/lib/crm-api";
import { canOverride, isBlocked, notAboutJob } from "@/lib/dispatch-checks";
import { operationsApi, type RecurringSeriesDetail, type RecurringSeriesFrequency } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { addDaysYmd, formatYardDate } from "@/lib/yard-time";
import { useRecordData } from "@/features/records/record-list";
import { Facts } from "@/features/records/record-parts";
import { DispatchChecks, OverrideReason, useDispatchChecks } from "./dispatch-checks";
import { TruckSelect, useTruckChoices } from "./truck-select";
import { FREQUENCIES, usePickerSearch, withChosen } from "./work-order-form-page";

const NOTE = "font-sans text-[13px] leading-5 text-[#A1A1AA]";
const RED = "rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-2.5 font-sans text-[13px] text-[#E8A0A0]";
const AMBER = "rounded-lg border-[0.5px] border-[#CAC897]/40 bg-[#2A2618] px-3 py-2.5 font-sans text-[13px] text-[#CAC897]";

/** "6:00 AM" from "06:00". */
const clock = (time: string) => `${Number(time.slice(0, 2)) % 12 || 12}${time.slice(2)} ${time < "12" ? "AM" : "PM"}`;
/** "6:00 AM to 2:00 PM CT", or the one that is known. */
export const hoursWords = ({ startTime, endTime }: Pick<RecurringSeriesDetail, "startTime" | "endTime">) =>
  startTime && endTime ? `${clock(startTime)} to ${clock(endTime)} CT` : startTime ? `From ${clock(startTime)} CT` : endTime ? `Until ${clock(endTime)} CT` : null;

type Props = { series: RecurringSeriesDetail; onClose: () => void; onDone: () => void };

/** "Make next work order": what will be made and who goes, with the same checks as the work order form. Render it only while it is open. */
export function MakeNextModal({ series, day, onClose, onDone }: Props & { day: string }) {
  const { customer, crew, poNumber } = series;
  const [left, setLeft] = React.useState<string[]>([]);
  const [reason, setReason] = React.useState("");
  /** What the server stopped at the last try. */
  const [refused, setRefused] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const lastDay = addDaysYmd(day, series.jobDays - 1);
  const going = crew.filter((person) => !left.includes(person.id));
  const checked = useDispatchChecks(
    going.map((person) => ({
      employeeId: person.id,
      truck: person.truck ?? undefined,
      customerId: customer.id,
      poRequired: customer.requiresPo ? ("true" as const) : ("false" as const),
      poNumber: poNumber ?? undefined,
      date: day,
      endDate: lastDay,
      startTime: series.startTime ?? undefined,
      endTime: series.endTime ?? undefined,
    })),
  );
  const checks = checked.results.flat();
  const aboutJob = checked.results[0]?.filter((check) => check.about === "JOB") ?? [];
  const final = isBlocked(checks) && !canOverride(checks);
  const reasonHelps = !final && Boolean(isBlocked(checks) || customer.stop || refused);

  async function make() {
    if (reasonHelps && !reason.trim()) {
      toastApiError(new Error("Something in red stops this work order. Leave the person out, or write a reason to go ahead anyway."));
      return;
    }
    setBusy(true);
    try {
      const { data } = await operationsApi.makeNextWorkOrder(series.id, { day, leaveOut: left, overrideReason: reasonHelps ? reason.trim() : undefined });
      toastSuccess(`${data.code} is made for ${formatYardDate(data.day)}`);
      onDone();
      onClose();
    } catch (err) {
      toastApiError(err);
      if (err instanceof ApiError && err.code.startsWith("SERIES_")) {
        // Somebody else made it, or changed the series: the page then shows what is next.
        onDone();
        onClose();
        return;
      }
      if (err instanceof ApiError && ["DISPATCH_BLOCKED", "CUSTOMER_BLOCKED"].includes(err.code)) setRefused(err.message);
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={`Make the work order for ${formatYardDate(day)}`}
      widthClassName="max-w-[620px]"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !checked.ready || final} onClick={() => void make()}>
            {busy ? "Making…" : `Make work order${reasonHelps ? " anyway" : ""}`}
          </DashboardToolbarButton>
        </>
      }
    >
      <div data-readable className="space-y-4">
        <Facts
          items={[
            { label: "Customer", value: nameCase(customer.name) },
            { label: "Site", value: series.site && nameCase(series.site.name) },
            { label: "Job type", value: sentenceCase(series.jobType) },
            { label: "Hours", value: hoursWords(series) },
            { label: "Days", value: lastDay > day ? `${formatYardDate(day)} to ${formatYardDate(lastDay)}` : null },
            { label: "PO number", value: poNumber },
          ]}
        />
        {customer.stop ? <p className={RED}>{customer.stop} The work order needs a manager&apos;s reason, below.</p> : null}
        {customer.warning ? <p className={AMBER}>{customer.warning} You can still go ahead.</p> : null}
        <div className="space-y-3">
          <p className="font-sans text-[14px] text-[#E4E4E7]">Who goes</p>
          {crew.map((person) => {
            const at = going.indexOf(person);
            return (
              <div key={person.id} className="space-y-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-3">
                <label className="flex items-center gap-2 font-sans text-[14px] text-[#E4E4E7]">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[#E4E4E7]"
                    checked={at >= 0}
                    onChange={(event) => {
                      setLeft((before) => (event.target.checked ? before.filter((id) => id !== person.id) : [...before, person.id]));
                      setRefused(null);
                    }}
                  />
                  {personCase(person.name)}
                  <span className="text-[#A1A1AA]">{at < 0 ? "stays out this time" : person.truck ? `in ${person.truck}` : "no truck"}</span>
                </label>
                {at >= 0 ? <DispatchChecks checks={notAboutJob(checked.results[at] ?? [])} ready={checked.ready} /> : null}
              </div>
            );
          })}
          <p className={NOTE}>
            {going.length
              ? "They go on the dispatch calendar. The phone gets the job when you post it there."
              : "The work order is made with nobody on it. Assign somebody in Dispatch."}
          </p>
          <DispatchChecks checks={aboutJob} />
          {checked.failed ? <p className={AMBER}>The checks of these people could not be read. They are made again when you press the button.</p> : null}
        </div>
        {refused ? (
          <p role="alert" className={RED}>
            {refused}
          </p>
        ) : null}
        {reasonHelps ? <OverrideReason value={reason} onChange={setReason} /> : null}
        {final ? <p className={RED}>No reason gets past what is in red. Leave that person out, or change who usually goes.</p> : null}
      </div>
    </DashboardModal>
  );
}

const option = (one: { id: string; name: string } | null): CrmWorkOrderPickerOption | null => one && { value: one.id, label: one.name };

/** Changes what the next work orders start with. Render it only while it is open, so it starts from what the series has now. */
export function EditSeriesModal({ series, onClose, onDone }: Props) {
  const [typed, setTyped] = React.useState({
    title: series.title ?? "",
    scope: series.scope ?? "",
    startTime: series.startTime ?? "",
    endTime: series.endTime ?? "",
    poNumber: series.poNumber ?? "",
    startDate: series.startDate ?? "",
    jobDays: String(series.jobDays),
    endsAfter: String(series.endsAfter),
  });
  const set = (change: Partial<typeof typed>) => setTyped((before) => ({ ...before, ...change }));
  const [frequency, setFrequency] = React.useState(series.frequency);
  const [jobTypes, setJobTypes] = React.useState(series.jobType.split(";").map((type) => type.trim()).filter(Boolean));
  const [site, setSite] = React.useState(option(series.site));
  const [siteQ, setSiteQ] = React.useState("");
  const [contact, setContact] = React.useState(option(series.contact));
  const [contactQ, setContactQ] = React.useState("");
  const [crew, setCrew] = React.useState(series.crew);
  const [techQ, setTechQ] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  // Made already, and nobody has started it: these can still take the change.
  const waiting = series.workOrders.filter((job) => ["DRAFT", "OPEN"].includes(job.status) && !["IN_PROGRESS", "WAITING_REVIEW"].includes(job.shownStatus ?? ""));
  const [alsoMade, setAlsoMade] = React.useState(false);

  const trucks = useTruckChoices();
  const options = useRecordData("job types", () => crmApi.workOrderFormOptions());
  const sites = usePickerSearch("location", siteQ, series.customer.id);
  const contacts = usePickerSearch("contact", contactQ, series.customer.id);
  const techs = usePickerSearch("technician", techQ);
  const siteOptions = siteQ ? sites.options : withChosen(sites.options, site);
  const contactOptions = contactQ ? contacts.options : withChosen(contacts.options, contact);
  const known = options.data?.jobTypes ?? [];
  // A job type that is on no list any more stays until it is taken off.
  const types = [...new Set([...known.map((type) => type.value), ...jobTypes])];

  const whole = (text: string, min: number, max: number) => /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max;
  const least = Math.max(1, series.made);
  const wrong = {
    startDate: typed.startDate ? "" : "Say from which day the planned days are counted",
    jobTypes: jobTypes.length ? "" : "Choose a job type",
    jobDays: whole(typed.jobDays, 1, 366) ? "" : "A number from 1 to 366",
    endsAfter: whole(typed.endsAfter, least, 500) ? "" : `A number from ${least} to 500${series.made > 1 ? `: ${series.made} are made already` : ""}`,
    endTime: typed.jobDays === "1" && typed.startTime && typed.endTime && typed.endTime < typed.startTime ? "The end is before the start. Work past midnight runs 2 days" : "",
  };

  async function save() {
    setTried(true);
    if (Object.values(wrong).some(Boolean)) {
      toastApiError(new Error("Fill in the fields marked in red"));
      return;
    }
    setBusy(true);
    try {
      await operationsApi.updateRecurringSeries(series.id, {
        title: typed.title,
        scope: typed.scope,
        startTime: typed.startTime,
        endTime: typed.endTime,
        poNumber: typed.poNumber,
        startDate: typed.startDate,
        frequency,
        jobType: jobTypes.join("; "),
        jobDays: Number(typed.jobDays),
        endsAfterOccurrences: Number(typed.endsAfter),
        locationId: site?.value ?? null,
        contactId: contact?.value ?? null,
        // Only when it changed: somebody who left since would stop every other change too.
        ...(JSON.stringify(crew) === JSON.stringify(series.crew) ? {} : { crew: crew.map(({ id, truck }) => ({ technicianId: id, truck: truck || undefined })) }),
      });
      const jobType = jobTypes.join("; ");
      // Only what was changed here goes to the jobs, so what the office set on one job alone stays.
      const change = {
        ...(typed.title !== (series.title ?? "") && typed.title.trim() ? { title: typed.title.trim() } : {}),
        ...(typed.scope !== (series.scope ?? "") ? { scope: typed.scope } : {}),
        ...(typed.poNumber !== (series.poNumber ?? "") ? { poNumber: typed.poNumber } : {}),
        ...(jobType !== series.jobType ? { category: jobType } : {}),
        ...((site?.value ?? null) !== (series.site?.id ?? null) ? { locationId: site?.value ?? null } : {}),
        ...((contact?.value ?? null) !== (series.contact?.id ?? null) ? { contactId: contact?.value ?? null } : {}),
      };
      const jobs = alsoMade && Object.keys(change).length ? waiting : [];
      const refused: string[] = [];
      for (const job of jobs) {
        await crmApi.updateWorkOrder(job.id, change).catch((err: unknown) => refused.push(`${job.code}: ${err instanceof Error ? err.message : "not changed"}`));
      }
      if (refused.length) toastApiError(new Error(`The series is saved. Not changed: ${refused.join(" ")}`));
      else toastSuccess(jobs.length ? `${series.code} and ${jobs.length} work order${jobs.length === 1 ? "" : "s"} changed` : `${series.code} is changed for its next work orders`);
      onDone();
      onClose();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={`Edit ${series.code}`}
      widthClassName="max-w-[720px]"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save changes"}
          </DashboardToolbarButton>
        </>
      }
    >
      <div data-readable className="space-y-5">
        {waiting.length ? (
          <fieldset className="space-y-2 font-sans text-[14px] text-[#E4E4E7]">
            <legend className="mb-2">What does this change?</legend>
            <label className="flex items-start gap-2">
              <input type="radio" name="series-scope" className="mt-1" checked={!alsoMade} onChange={() => setAlsoMade(false)} />
              Only the work orders made from now on
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="series-scope" className="mt-1" checked={alsoMade} onChange={() => setAlsoMade(true)} />
              <span>
                Also {waiting.length === 1 ? `${waiting[0]!.code}, which is` : `the ${waiting.length} work orders that are`} made but not started
                <span className={`block ${NOTE}`}>Changes their job title, work to be done, PO number, job type, location and contact. Their days, hours and people stay: change those in Dispatch.</span>
              </span>
            </label>
          </fieldset>
        ) : null}
        <p className={NOTE}>{waiting.length ? "Work orders that are started, finished or on hold stay as they are." : "This changes the work orders that are made from now on. The ones made already stay as they are."} The customer can&apos;t change.</p>
        <DashboardFormGrid className="gap-x-4 gap-y-5">
          <DashboardSelectField
            label="How often"
            value={frequency}
            onChange={(e) => {
              if (e.target.value) setFrequency(e.target.value as RecurringSeriesFrequency);
            }}
            options={FREQUENCIES.map(({ value, label }) => ({ value, label }))}
          />
          <DashboardTextField label="Counted from *" type="date" value={typed.startDate} error={tried ? wrong.startDate : null} hint="The first planned day. The others follow from it" onChange={(e) => set({ startDate: e.target.value })} />
          <DashboardTextField label="Work orders in all *" type="number" min={least} max={500} value={typed.endsAfter} error={wrong.endsAfter} onChange={(e) => set({ endsAfter: e.target.value })} />
          <DashboardTextField label="Days for each work order *" type="number" min={1} max={366} value={typed.jobDays} error={wrong.jobDays} onChange={(e) => set({ jobDays: e.target.value })} />
          <DashboardTextField label="Start time (CT)" type="time" value={typed.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          <DashboardTextField label="End time (CT)" type="time" value={typed.endTime} error={wrong.endTime} onChange={(e) => set({ endTime: e.target.value })} />
          <DashboardSelectField
            label="Location / Well"
            value={site?.value ?? ""}
            onChange={(e) => setSite(siteOptions.find((one) => one.value === e.target.value) ?? null)}
            options={siteOptions.map((one) => ({ value: one.value, label: [one.label, one.meta].filter(Boolean).join(" · ") }))}
            placeholder="No location"
            loading={sites.loading}
            onSearch={setSiteQ}
            emptyMessage={sites.error ? "The locations could not be loaded" : "This customer has no location like that"}
          />
          <DashboardSelectField
            label="Customer contact"
            value={contact?.value ?? ""}
            onChange={(e) => setContact(contactOptions.find((one) => one.value === e.target.value) ?? null)}
            options={contactOptions.map((one) => ({ value: one.value, label: one.role ? `${one.label} · ${one.role}` : one.label }))}
            placeholder="No contact"
            loading={contacts.loading}
            onSearch={setContactQ}
            emptyMessage={contacts.error ? "The contacts could not be loaded" : "No contact matches"}
          />
        </DashboardFormGrid>
        <div className="space-y-2">
          <DashboardChoiceChips label="Job type *" options={types.map((type) => ({ id: type, label: known.find((one) => one.value === type)?.label ?? type }))} value={jobTypes} onChange={setJobTypes} />
          {options.error ? <p className={AMBER}>The other job types could not be loaded.</p> : null}
          {tried && wrong.jobTypes ? <p className="font-sans text-[12px] text-[#FF6467]">{wrong.jobTypes}</p> : null}
        </div>
        <DashboardTextField label="Job title" value={typed.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
        <DashboardTextAreaField label="What is to be done" value={typed.scope} maxLength={8000} onChange={(e) => set({ scope: e.target.value })} />
        <DashboardTextField label="PO number" value={typed.poNumber} maxLength={120} hint="Only when one PO covers every work order of this series" onChange={(e) => set({ poNumber: e.target.value })} />
        <div className="space-y-3">
          <p className="font-sans text-[14px] text-[#E4E4E7]">Who usually goes</p>
          {crew.map((person) => (
            <div key={person.id} className="grid items-end gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-3 sm:grid-cols-2">
              <span className="inline-flex items-center gap-1.5 font-sans text-[14px] text-[#E4E4E7]">
                {personCase(person.name)}
                <button type="button" aria-label={`Remove ${person.name}`} className="px-1 text-[#A1A1AA] hover:text-[#E4E4E7]" onClick={() => setCrew((before) => before.filter((one) => one.id !== person.id))}>
                  ×
                </button>
              </span>
              <TruckSelect value={person.truck ?? ""} trucks={trucks} onChange={(truck) => setCrew((before) => before.map((one) => (one.id === person.id ? { ...one, truck: truck || null } : one)))} />
            </div>
          ))}
          <DashboardSelectField
            label="Technician"
            value=""
            onChange={(e) => {
              const chosen = techs.options.find((one) => one.value === e.target.value);
              if (chosen) setCrew((before) => [...before, { id: chosen.value, name: chosen.label, truck: null }]);
            }}
            options={techs.options.filter((one) => !crew.some((person) => person.id === one.value)).map((one) => ({ value: one.value, label: one.role ? `${one.label} · ${one.role}` : one.label }))}
            placeholder={crew.length ? "Add another technician" : "Add a technician"}
            loading={techs.loading}
            onSearch={setTechQ}
            emptyMessage={techs.error ? "The technicians could not be loaded" : "No technician matches"}
          />
        </div>
      </div>
    </DashboardModal>
  );
}
