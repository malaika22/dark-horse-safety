"use client";

import * as React from "react";
import { DashboardModal, DashboardSelectField, DashboardTextAreaField, DashboardTextField, DashboardToolbarButton, nameCase, personCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmExpense, type CrmExpenseAttendee, type CrmExpenseBody } from "@/lib/crm-api";
import { operationsApi } from "@/lib/operations-api";
import { toastApiError, toastSuccess, toastValidationError } from "@/lib/toast";
import { lookupOptions, useCrmLookups } from "@/lib/use-crm-lookups";
import { useDebouncedValue } from "@/lib/use-url-search";
import { yardTodayYmd } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { listAllEmployees } from "@/features/hr/training-modals";

type Option = { value: string; label: string };
const RECEIPT_FILE = /\.(jpe?g|png|pdf)$/i;
const isCompanyCard = (method: string) => !/cash|personal/i.test(method);
const needsAttendees = (category: string) => /meal|entertainment/i.test(category);
/** The option it has now stays listed when it is not among the choices. */
const withCurrent = (options: Option[], current?: Option | null) => (current && !options.some((one) => one.value === current.value) ? [current, ...options] : options);

async function base64(file: File) {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** Stores the receipt, with where and when it was added. The place is left out when the browser does not give it. */
async function uploadReceipt(file: File) {
  const { data } = await crmApi.uploadFile({ folder: "expenses", fileName: file.name, mimeType: file.type || undefined, contentBase64: await base64(file) });
  const place = await new Promise<GeolocationPosition | null>((resolve) =>
    navigator.geolocation ? navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 }) : resolve(null),
  );
  return {
    receiptUrl: data.url,
    receiptFileName: file.name,
    receiptFileSizeBytes: data.sizeBytes || file.size,
    receiptCaptureMethod: "UPLOAD",
    receiptCapturedAt: new Date().toISOString(),
    ...(place ? { receiptLat: place.coords.latitude, receiptLng: place.coords.longitude } : {}),
  };
}

type Start = { merchant?: string; amount?: number | string; expenseDate?: string; paymentMethod?: string; customerId?: string; salesActivityId?: string };

const draftOf = (expense?: CrmExpense, start: Start = {}) => ({
  merchant: expense?.merchant ?? start.merchant ?? "",
  amount: expense ? expense.amount.toFixed(2) : String(start.amount ?? ""),
  day: expense?.day ?? start.expenseDate?.slice(0, 10) ?? yardTodayYmd(),
  category: expense?.category ?? "",
  paymentMethod: expense?.paymentMethod ?? start.paymentMethod ?? "",
  personId: expense?.person.id ?? "",
  customerId: expense?.customer?.id ?? start.customerId ?? "",
  locationId: expense?.location?.id ?? "",
  notes: expense?.notes ?? "",
  noReceipt: expense?.noReceipt ?? false,
  missingReceiptReason: expense?.missingReceiptReason ?? "",
  attendees: expense?.attendees ?? [],
});

/** Adds a company expense, or changes one. The server decides whether it waits for a manager. */
export function ExpenseForm({ expense, start, onClose, onSaved }: { expense?: CrmExpense; /** What a new one begins with. */ start?: Start; onClose: () => void; /** `again`: the form stays open for the next one. */ onSaved: (expense: CrmExpense, again: boolean) => void }) {
  const canManage = useCanManage();
  const { lookups, customers, reps, loading } = useCrmLookups({ includeLocations: false });
  const [first] = React.useState(() => draftOf(expense, start));
  const [draft, setDraft] = React.useState(first);
  const [job, setJob] = React.useState<{ id: string; code: string; customerName?: string } | null>(expense?.workOrder ?? null);
  const [jobSearch, setJobSearch] = React.useState("");
  const [jobs, setJobs] = React.useState<Array<{ id: string; code: string; customerName: string }>>([]);
  const [sites, setSites] = React.useState<Option[]>([]);
  const [contacts, setContacts] = React.useState<CrmExpenseAttendee[]>([]);
  const [people, setPeople] = React.useState<Option[] | null>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [keptReceipt, setKeptReceipt] = React.useState(expense?.receiptUrl ? expense.receiptFileName || "Receipt" : null);
  const [busy, setBusy] = React.useState(false);
  const picker = React.useRef<HTMLInputElement>(null);
  const set = (patch: Partial<typeof draft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const typed = (key: "merchant" | "amount" | "day" | "category" | "paymentMethod" | "personId" | "locationId" | "notes" | "missingReceiptReason") => (event: { target: { value: string } }) => set({ [key]: event.target.value });

  const { customerId } = draft;
  const jobQuery = useDebouncedValue(jobSearch.trim());
  React.useEffect(() => {
    let live = true;
    operationsApi
      .purchaseOrderWorkOrders(jobQuery)
      .then((res) => live && setJobs(res.data))
      .catch(toastApiError);
    return () => {
      live = false;
    };
  }, [jobQuery]);
  React.useEffect(() => {
    if (!canManage) return;
    let live = true;
    listAllEmployees()
      .then((all) => live && setPeople(all.map((one) => ({ value: one.id, label: personCase(one.name) }))))
      .catch(toastApiError);
    return () => {
      live = false;
    };
  }, [canManage]);
  React.useEffect(() => {
    if (!customerId) return;
    let live = true;
    Promise.all([crmApi.lookupLocations(undefined, customerId), crmApi.getCustomer(customerId)])
      .then(([places, customer]) => {
        if (!live) return;
        setSites(places.data.map((one) => ({ value: one.id, label: nameCase(one.name) })));
        setContacts((customer.data.contacts ?? []).map((one) => ({ id: one.id, label: one.fullName, kind: "contact" })));
      })
      .catch(toastApiError);
    return () => {
      live = false;
    };
  }, [customerId]);

  const amount = Number(draft.amount.replace(/[$,\s]/g, ""));
  const limit = Number(lookups.expenseAutoApprovalLimit?.[0]?.value ?? NaN);
  const isNew = !expense;
  const isDraft = isNew || expense.state === "draft";
  const hasReceipt = Boolean(file || keptReceipt);
  const attendeePool = [...(customerId ? contacts : []), ...reps.map((rep) => ({ id: rep.value, label: rep.label, kind: "user" }))].filter((one) => !draft.attendees.some((taken) => taken.id === one.id));

  function pickFile(picked?: File | null) {
    if (!picked) return;
    if (!RECEIPT_FILE.test(picked.name)) return toastValidationError("The receipt must be a JPG, PNG or PDF file");
    setFile(picked);
    set({ noReceipt: false });
  }

  function problem(asDraft: boolean) {
    if (!draft.merchant.trim()) return "Enter the vendor";
    if (!Number.isFinite(amount) || amount <= 0) return "Enter the amount, like 142.60";
    if (!draft.day) return "Enter the date";
    if (!draft.category) return "Choose a category";
    if (asDraft) return null;
    if (needsAttendees(draft.category) && !draft.attendees.length) return "Say who was there: meals and entertainment need it for the tax office";
    if (draft.noReceipt) return draft.missingReceiptReason.trim() ? null : "Write why there is no receipt";
    return hasReceipt ? null : "Attach the receipt, or tick that there is none";
  }

  async function save(asDraft: boolean, again = false) {
    const wrong = problem(asDraft);
    if (wrong) return toastValidationError(wrong);
    setBusy(true);
    try {
      const methodChanged = draft.paymentMethod !== first.paymentMethod;
      const body: CrmExpenseBody = {
        expenseDate: draft.day,
        merchant: draft.merchant.trim(),
        category: draft.category,
        amount,
        draft: asDraft,
        // Only when picked: the method shown may lack the card's last 4 digits.
        ...(isNew || methodChanged ? { paymentMethod: draft.paymentMethod, reimbursable: !isCompanyCard(draft.paymentMethod) } : {}),
        ...(draft.personId && draft.personId !== first.personId ? { employeeId: draft.personId } : {}),
        workOrderId: job?.id ?? null,
        ...(job ? {} : { customerId: customerId || null, locationId: (customerId && draft.locationId) || null }),
        ...(isNew && start?.salesActivityId ? { salesActivityId: start.salesActivityId } : {}),
        attendees: draft.attendees,
        notes: draft.notes.trim() || null,
        noReceipt: draft.noReceipt,
        missingReceiptReason: draft.noReceipt ? draft.missingReceiptReason.trim() : null,
        ...(file ? await uploadReceipt(file) : !keptReceipt && expense?.receiptUrl ? { receiptUrl: null, receiptFileName: null, receiptFileSizeBytes: null } : {}),
      };
      const { data } = expense ? await crmApi.updateExpense(expense.id, body) : await crmApi.createExpense(body);
      toastSuccess(asDraft ? "Draft saved" : data.state === "approved" ? "Expense saved and approved" : "Expense saved. It waits for a manager");
      if (again) {
        setDraft(draftOf(undefined, start));
        setFile(null);
        setJob(null);
      }
      onSaved(data, again);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const receiptName = file?.name ?? keptReceipt;
  return (
    <DashboardModal
      open
      onClose={onClose}
      title={isNew ? "Add expense" : `Edit expense ${expense.code}`}
      widthClassName="max-w-[640px]"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          {isDraft ? (
            <DashboardToolbarButton disabled={busy} onClick={() => void save(true)}>
              Save as draft
            </DashboardToolbarButton>
          ) : null}
          {isNew ? (
            <DashboardToolbarButton disabled={busy} onClick={() => void save(false, true)}>
              Save and add another
            </DashboardToolbarButton>
          ) : null}
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save(false)}>
            {busy ? "Saving…" : "Save expense"}
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <DashboardTextField label="Vendor" value={draft.merchant} onChange={typed("merchant")} />
          <DashboardTextField
            label="Amount ($)"
            inputMode="decimal"
            value={draft.amount}
            onChange={typed("amount")}
            hint={isDraft && Number.isFinite(limit) ? (amount > limit ? "A manager must approve this amount" : `Up to $${limit} with a receipt needs no approval`) : null}
          />
          <DashboardTextField label="Date" type="date" max={yardTodayYmd()} value={draft.day} onChange={typed("day")} />
          <DashboardSelectField
            label="Category"
            value={draft.category}
            onChange={typed("category")}
            loading={loading}
            options={withCurrent(lookupOptions(lookups, "expenseCategories"), first.category ? { value: first.category, label: first.category } : null)}
            placeholder="Choose a category"
          />
          <DashboardSelectField
            label="Paid with"
            value={draft.paymentMethod}
            onChange={typed("paymentMethod")}
            loading={loading}
            options={withCurrent(lookupOptions(lookups, "expensePaymentMethods"), first.paymentMethod ? { value: first.paymentMethod, label: first.paymentMethod } : null)}
            placeholder="Not given"
            hint={draft.paymentMethod ? (isCompanyCard(draft.paymentMethod) ? "A company card: nothing to pay back" : "Paid privately: to be paid back") : null}
          />
          {canManage ? (
            <DashboardSelectField
              label="Who spent it"
              value={draft.personId}
              onChange={typed("personId")}
              loading={!people}
              options={people ?? []}
              placeholder={expense ? personCase(expense.person.name) : "Me"}
            />
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <DashboardTextField label="Find a job (optional)" value={jobSearch} onChange={(event) => setJobSearch(event.target.value)} placeholder="Job number or customer" />
          <DashboardSelectField
            label="Job"
            value={job?.id ?? ""}
            onChange={(event) => setJob(jobs.find((one) => one.id === event.target.value) ?? (event.target.value ? job : null))}
            options={withCurrent(
              jobs.map((one) => ({ value: one.id, label: `${one.code} · ${nameCase(one.customerName)}` })),
              job ? { value: job.id, label: [job.code, job.customerName && nameCase(job.customerName)].filter(Boolean).join(" · ") } : null,
            )}
            placeholder="No job"
            emptyMessage="No job matches"
            hint={job ? "The customer and the site come from the job" : null}
          />
          {job ? null : (
            <>
              <DashboardSelectField label="Customer (optional)" value={customerId} onChange={(event) => set({ customerId: event.target.value, locationId: "" })} loading={loading} options={customers} placeholder="No customer" />
              {customerId ? <DashboardSelectField label="Site (optional)" value={draft.locationId} onChange={typed("locationId")} options={sites} placeholder="No site" emptyMessage="This customer has no sites" /> : null}
            </>
          )}
        </div>

        {needsAttendees(draft.category) || draft.attendees.length ? (
          <div className="space-y-2">
            <DashboardSelectField
              label="Who was there"
              value=""
              onChange={(event) => {
                const one = attendeePool.find((person) => person.id === event.target.value);
                if (one) set({ attendees: [...draft.attendees, one] });
              }}
              options={attendeePool.map((one) => ({ value: one.id, label: `${personCase(one.label)} · ${one.kind === "user" ? "Dark Horse" : "Customer"}` }))}
              placeholder="Add a person"
              hint={customerId ? null : "Pick a customer to choose from its contacts"}
            />
            {draft.attendees.length ? (
              <ul className="flex flex-wrap gap-2">
                {draft.attendees.map((one) => (
                  <li key={one.id} className="inline-flex items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-1 font-sans text-[13px] text-[#E4E4E7]">
                    {personCase(one.label)}
                    <button type="button" aria-label={`Remove ${personCase(one.label)}`} onClick={() => set({ attendees: draft.attendees.filter((person) => person.id !== one.id) })} className="text-[#A1A1AA] hover:text-[#E4E4E7]">
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        <DashboardTextAreaField label="Notes" rows={3} value={draft.notes} onChange={typed("notes")} />

        <div className="space-y-3 font-sans text-[14px] normal-case leading-5 text-[#E4E4E7]">
          <input
            ref={picker}
            type="file"
            aria-label="Receipt file"
            accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
            className="hidden"
            onChange={(event) => {
              pickFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          {draft.noReceipt ? null : (
            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                pickFile(event.dataTransfer.files?.[0]);
              }}
              className="flex flex-wrap items-center gap-3 rounded-lg border-[0.5px] border-dashed border-[#3F3F46] p-3"
            >
              <span className="min-w-0 flex-1 break-words">{receiptName ?? "Receipt: a photo or a PDF"}</span>
              {receiptName ? (
                <DashboardToolbarButton
                  onClick={() => {
                    setFile(null);
                    setKeptReceipt(null);
                  }}
                >
                  Remove
                </DashboardToolbarButton>
              ) : null}
              <DashboardToolbarButton onClick={() => picker.current?.click()}>{receiptName ? "Replace" : "Attach receipt"}</DashboardToolbarButton>
            </div>
          )}
          {hasReceipt ? null : (
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={draft.noReceipt} onChange={(event) => set({ noReceipt: event.target.checked })} className="h-4 w-4 accent-[#E4E4E7]" />
              There is no receipt
            </label>
          )}
          {draft.noReceipt ? <DashboardTextAreaField label="Why is there no receipt?" rows={2} value={draft.missingReceiptReason} onChange={typed("missingReceiptReason")} /> : null}
        </div>
      </div>
    </DashboardModal>
  );
}
