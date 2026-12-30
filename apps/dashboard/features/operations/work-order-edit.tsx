"use client";

import * as React from "react";
import Link from "next/link";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardChoiceChips, DashboardFormGrid, DashboardModal, DashboardSelectField, DashboardTextAreaField, DashboardTextField, DashboardToolbarButton, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmWorkOrderEdit, type CrmWorkOrderFormOptions, type CrmWorkOrderPickerOption } from "@/lib/crm-api";
import { editBody, jobFields, withFirstDay, type JobFields } from "@/lib/edit-job";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { OverrideReason } from "./dispatch-checks";
import { usePickerSearch, withChosen } from "./work-order-form-page";

const RED = "rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-2.5 font-sans text-[13px] text-[#E8A0A0]";
const AMBER = "rounded-lg border-[0.5px] border-[#CAC897]/40 bg-[#2A2618] px-3 py-2.5 font-sans text-[13px] text-[#CAC897]";
const NOTE = "font-sans text-[13px] leading-5 text-[#A1A1AA]";
/** Refusals that a manager's written reason gets past. */
const REASON_HELPS = ["DISPATCH_BLOCKED", "CUSTOMER_BLOCKED"];

type Props = { workOrderId: string; dispatchHref: string; onClose: () => void; onDone: () => void };

/** "Edit work order": the details of a job made in the app. Render it only while it is open, so it starts from what the job has now. */
export function EditWorkOrderModal(props: Props) {
  const { workOrderId, onClose } = props;
  const [loaded, setLoaded] = React.useState<{ job: CrmWorkOrderEdit; options: CrmWorkOrderFormOptions } | null>(null);
  React.useEffect(() => {
    let alive = true;
    Promise.all([crmApi.getWorkOrderEdit(workOrderId), crmApi.workOrderFormOptions()])
      .then(([job, options]) => alive && setLoaded({ job: job.data, options: options.data }))
      .catch((err) => {
        if (!alive) return;
        toastApiError(err);
        onClose();
      });
    return () => {
      alive = false;
    };
    // Read once: a list that reloads under the dialog must not wipe what is typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workOrderId]);
  if (loaded) return <EditForm {...props} {...loaded} />;
  return (
    <DashboardModal open onClose={onClose} title="Edit work order" widthClassName="max-w-[720px]">
      <p className={NOTE}>Loading…</p>
    </DashboardModal>
  );
}

function EditForm({ workOrderId, dispatchHref, onClose, onDone, job, options }: Props & { job: CrmWorkOrderEdit; options: CrmWorkOrderFormOptions }) {
  const [was] = React.useState(() => jobFields(job));
  const [now, setNow] = React.useState(was);
  const [customer, setCustomer] = React.useState<CrmWorkOrderPickerOption>(job.customer);
  const [location, setLocation] = React.useState(job.location);
  const [contact, setContact] = React.useState(job.contact);
  const [customerQ, setCustomerQ] = React.useState("");
  const [locationQ, setLocationQ] = React.useState("");
  const [contactQ, setContactQ] = React.useState("");
  /** What stopped the last try, until something is changed: a reason is only written for what was said. */
  const [refused, setRefused] = React.useState<string | null>(null);
  const [overrideReason, setOverrideReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const set = (change: Partial<JobFields>) => {
    setNow((before) => ({ ...before, ...change }));
    setRefused(null);
    setOverrideReason("");
  };

  const customers = usePickerSearch("customer", customerQ, undefined, !job.customerFixed);
  const locations = usePickerSearch("location", locationQ, customer.value);
  const contacts = usePickerSearch("contact", contactQ, customer.value);
  const customerOptions = customerQ ? customers.options : withChosen(customers.options, customer);
  const locationOptions = locationQ ? locations.options : withChosen(locations.options, location);
  const contactOptions = contactQ ? contacts.options : withChosen(contacts.options, contact);

  const body = editBody(was, now);
  const newCustomer = now.customerId !== was.customerId;
  // The job keeps names in capitals; one that is no longer on the phones stays on the list until it is taken off.
  const formNames = [...new Set([...was.forms, ...options.requiredForms.map((form) => form.label.trim().replace(/\s+/g, " ").toUpperCase())])];
  const types = [...new Set([...options.jobTypes.map((type) => type.value), ...was.jobTypes])];
  const startError = "serviceDate" in body && !now.firstDay ? "Say when the job starts" : null;
  const endError =
    "serviceDate" in body && now.firstDay && ((now.lastDay && now.lastDay < now.firstDay) || (now.startTime && now.endTime && (now.lastDay || now.firstDay) === now.firstDay && now.endTime < now.startTime))
      ? "The end is before the start"
      : null;

  async function save() {
    if (!Object.keys(body).length) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await crmApi.updateWorkOrder(workOrderId, { ...body, expectedUpdatedAt: job.updatedAt, overrideReason: refused ? overrideReason.trim() : undefined });
      toastSuccess("Work order saved");
      onDone();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && REASON_HELPS.includes(err.code)) setRefused(err.message);
      else toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={`Edit ${job.code}`}
      widthClassName="max-w-[720px]"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Close without saving</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || Boolean(startError || endError) || Boolean(refused && !overrideReason.trim())} onClick={() => void save()}>
            {busy ? "Saving…" : refused ? "Save anyway" : "Save changes"}
          </DashboardToolbarButton>
        </>
      }
    >
      <div data-readable className="space-y-5">
        <DashboardFormGrid className="gap-x-4 gap-y-5">
          <DashboardSelectField
            label="Customer"
            value={customer.value}
            disabled={Boolean(job.customerFixed)}
            hint={job.customerFixed}
            onChange={(e) => {
              const chosen = customerOptions.find((one) => one.value === e.target.value);
              if (!chosen || chosen.value === customer.value) return;
              setCustomer(chosen);
              // Site and contact belong to one customer.
              setLocation(null);
              setContact(null);
              set({ customerId: chosen.value, locationId: "", contactId: "", poRequired: Boolean(chosen.requiresPo) });
            }}
            options={customerOptions.map((one) => ({ value: one.value, label: one.label }))}
            loading={!job.customerFixed && customers.loading}
            onSearch={setCustomerQ}
            emptyMessage="No customer matches"
          />
          <DashboardSelectField
            label="Location / Well"
            value={now.locationId}
            onChange={(e) => {
              setLocation(locationOptions.find((one) => one.value === e.target.value) ?? null);
              set({ locationId: e.target.value });
            }}
            options={locationOptions.map((one) => ({ value: one.value, label: [one.label, one.meta].filter(Boolean).join(" · ") }))}
            placeholder="No location"
            loading={locations.loading}
            onSearch={setLocationQ}
            emptyMessage={locationQ ? "This customer has no location like that" : "No locations on file for this customer"}
          />
          <DashboardSelectField
            label="Customer contact"
            value={now.contactId}
            onChange={(e) => {
              setContact(contactOptions.find((one) => one.value === e.target.value) ?? null);
              set({ contactId: e.target.value });
            }}
            options={contactOptions.map((one) => ({ value: one.value, label: one.role ? `${one.label} · ${one.role}` : one.label }))}
            placeholder="No contact"
            loading={contacts.loading}
            onSearch={setContactQ}
            emptyMessage={contactQ ? "No contact matches" : "No contacts for this customer"}
          />
        </DashboardFormGrid>
        {newCustomer && customer.stop && !refused ? <p className={RED}>{customer.stop} Saving asks for a manager&apos;s reason.</p> : null}
        {newCustomer && customer.warning ? <p className={AMBER}>{customer.warning} You can still go ahead.</p> : null}

        <DashboardFormGrid className="gap-x-4 gap-y-5">
          <DashboardTextField label="First day" type="date" value={now.firstDay} disabled={Boolean(job.dateFixed)} error={startError} onChange={(e) => set(withFirstDay(now, e.target.value))} />
          <DashboardTextField label="Start time (CT)" type="time" value={now.startTime} disabled={Boolean(job.dateFixed)} onChange={(e) => set({ startTime: e.target.value })} />
          <DashboardTextField label="Last day" type="date" value={now.lastDay} disabled={Boolean(job.dateFixed)} error={endError} onChange={(e) => set({ lastDay: e.target.value })} />
          <DashboardTextField label="End time (CT)" type="time" value={now.endTime} disabled={Boolean(job.dateFixed)} onChange={(e) => set({ endTime: e.target.value })} />
        </DashboardFormGrid>
        <p className={NOTE}>
          {job.dateFixed ?? "Everybody on the job moves with it and is told on the phone."} People and trucks are changed in{" "}
          <Link href={dispatchHref} className="text-[#E4E4E7] underline underline-offset-2">
            Dispatch
          </Link>
          .
        </p>

        <DashboardTextField label="Job title" value={now.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} placeholder="Short name technicians see on the phone" />
        {types.length ? <DashboardChoiceChips label="Job type · one or more" options={types.map((type) => ({ id: type, label: options.jobTypes.find((known) => known.value === type)?.label ?? type }))} value={now.jobTypes} onChange={(jobTypes) => set({ jobTypes })} /> : null}
        <DashboardTextAreaField label="What is to be done" value={now.scope} maxLength={8000} onChange={(e) => set({ scope: e.target.value })} />

        <DashboardFormGrid className="gap-x-4 gap-y-5">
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
          />
          <DashboardTextField label="Customer PO / AFE number" value={now.poNumber} maxLength={120} onChange={(e) => set({ poNumber: e.target.value })} />
          <DashboardTextField label="PO date" type="date" value={now.poDate} onChange={(e) => set({ poDate: e.target.value })} />
        </DashboardFormGrid>

        <fieldset className="space-y-2">
          <legend className="font-sans text-[13px] text-[#A1A1AA]">Required forms picked for this job</legend>
          {formNames.map((name) => (
            <label key={name} className="flex items-center gap-2 font-sans text-[14px] text-[#E4E4E7]">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[#E4E4E7]"
                checked={now.forms.includes(name)}
                onChange={(e) => set({ forms: formNames.filter((one) => (one === name ? e.target.checked : now.forms.includes(one))) })}
              />
              {sentenceCase(name)}
            </label>
          ))}
          <p className={NOTE}>{formNames.length ? "Forms that a rule asks for stay needed, picked here or not." : "No form is on the technicians' phones yet, so none can be picked."}</p>
        </fieldset>

        {refused ? (
          <div className="space-y-3" role="alert">
            <p className={RED}>{refused}</p>
            <OverrideReason value={overrideReason} onChange={setOverrideReason} />
          </div>
        ) : null}
      </div>
    </DashboardModal>
  );
}
