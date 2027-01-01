"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardSelect, DashboardToolbarButton, DashboardDateInput } from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { fleetApi } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmLoadFailedState } from "@/features/crm/crm-states";
import { useSession } from "@/features/app-shell/session-context";
import { listBackHref, useDebouncedValue } from "@/lib/use-url-search";
import { yardYmd } from "@/lib/yard-time";
import { FormSkeleton } from "@/features/loading/skeletons";

const field =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none";

const TYPES = ["RIG", "VESSEL", "MONITOR", "GAS DETECTOR", "OTHER"];
const FREQUENCIES = ["MONTHLY", "QUARTERLY", "ANNUAL", "PRE-JOB"];
const RESULTS = ["PASS", "PASS WITH FINDINGS", "FAIL"];
const LIST = "/fleet/customer-owned-equipment";

/** Choices plus the stored value, so an edit never swaps the client's text for another option. */
function withStored(options: string[], stored: string) {
  return stored && !options.includes(stored) ? [stored, ...options] : options;
}

/** "YYYY-MM-DD" for a date input, by yard day. */
function day(value?: string | null) {
  return value ? yardYmd(value) || value.slice(0, 10) : "";
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function CustomerOwnedFormPage({ id }: { id?: string }) {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(Boolean(id));
  const [failed, setFailed] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [customers, setCustomers] = React.useState<Array<{ id: string; name: string }>>([]);
  const [form, setForm] = React.useState({
    name: "",
    type: "",
    customerId: "",
    customerName: "",
    serial: "",
    location: "",
    operationalStatus: "ACTIVE",
    frequency: "",
    formName: "",
    nextDue: "",
    lastInspected: "",
    lastResult: "",
    notes: "",
    photoUrl: "",
  });

  // Customers matching what is typed (the server searches all of them, not the first page).
  const customerQ = useDebouncedValue(form.customerName.trim(), 300);
  React.useEffect(() => {
    let live = true;
    crmApi
      .listCustomers({ pageSize: 50, q: customerQ || undefined })
      .then((listed) => {
        if (live) setCustomers((listed.data.items ?? []).map((item) => ({ id: item.id, name: item.name })));
      })
      .catch(toastApiError);
    return () => {
      live = false;
    };
  }, [customerQ]);

  React.useEffect(() => {
    if (!id) return;
    void (async () => {
      try {
        const res = await fleetApi.getCustomerOwned(id);
        const row = res.data;
        setForm({
          name: row.description,
          type: row.type || "",
          customerId: row.customerId ?? "",
          customerName: row.customerName,
          serial: row.serial ?? "",
          location: row.wellSite || "",
          operationalStatus: row.operationalStatus || "ACTIVE",
          frequency: row.frequency || "",
          formName: row.formName || "",
          nextDue: day(row.nextDueAt),
          lastInspected: day(row.lastInspectionAt),
          lastResult: row.lastInspectionResult || "",
          notes: row.notes || "",
          photoUrl: row.photoUrl || "",
        });
      } catch (error) {
        setFailed(error instanceof Error ? error.message : "Couldn't load this equipment.");
      } finally {
        setLoading(false);
      }
    })();
  }, [id, version]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function upload(file: File) {
    const contentBase64 = await fileToBase64(file);
    const uploaded = await crmApi.uploadFile({
      folder: "fleet-customer-owned",
      fileName: file.name,
      mimeType: file.type,
      contentBase64,
    });
    set("photoUrl", uploaded.data.url);
    toastSuccess("Photo uploaded");
  }

  async function save() {
    if (!form.name.trim() || !form.customerName.trim() || !form.type.trim()) {
      toastApiError(new Error("Equipment name, type and owning customer are required"));
      return;
    }
    setBusy(true);
    try {
      const res = await fleetApi.saveCustomerOwned(
        {
          name: form.name,
          type: form.type,
          customerName: form.customerName,
          customerId: form.customerId || undefined,
          serial: form.serial,
          location: form.location,
          operationalStatus: form.operationalStatus,
          frequency: form.frequency || undefined,
          formName: form.formName,
          nextDue: form.nextDue || undefined,
          lastInspected: form.lastInspected || undefined,
          lastResult: form.lastResult || undefined,
          notes: form.notes,
          photoUrl: form.photoUrl,
        },
        id,
      );
      toastSuccess(id ? "Equipment updated" : `${res.data.code} registered`);
      router.push(listBackHref(LIST));
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <FormSkeleton what="the equipment" className="space-y-4 bg-shell p-5" sections={[6, 6, 3, 2]} columns={3} />;
  // An empty form here would save over the record.
  if (failed) {
    return (
      <div className="bg-shell p-5">
        <CrmLoadFailedState description={failed} onRetry={() => { setFailed(null); setLoading(true); setVersion((v) => v + 1); }} />
      </div>
    );
  }
  if (!canManage) {
    return (
      <div className="space-y-3 bg-shell p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Only admins and supervisors can add or edit customer-owned equipment.</p>
        <DashboardToolbarButton onClick={() => router.push(listBackHref(LIST))}>Back to list</DashboardToolbarButton>
      </div>
    );
  }

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-semibold uppercase tracking-wide text-[#E4E4E7]">
          {id ? "Edit customer-owned equipment" : "Add customer-owned equipment"}
        </h1>
        <DashboardToolbarButton disabled={busy} onClick={() => void save()}>
          Save equipment
        </DashboardToolbarButton>
      </div>

      <section className="space-y-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#141416] p-4">
        <h2 className="font-sans text-[12px] uppercase tracking-wide text-[#A1A1AA]">Equipment identity</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Equipment name</span>
            <input className={field} value={form.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Type</span>
            <DashboardSelect className={field} value={form.type} onChange={(e) => set("type", e.target.value)}>
              <option value="">Select a type</option>
              {withStored(TYPES, form.type).map((type) => (
                <option key={type}>{type}</option>
              ))}
            </DashboardSelect>
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Owning customer</span>
            <input
              className={field}
              list="customer-owned-customers"
              value={form.customerName}
              onChange={(e) => {
                const name = e.target.value;
                const match = customers.find((item) => item.name.toUpperCase() === name.toUpperCase());
                setForm((current) => ({
                  ...current,
                  customerName: name,
                  customerId: match?.id ?? "",
                }));
              }}
            />
            <datalist id="customer-owned-customers">
              {customers.map((item) => (
                <option key={item.id} value={item.name} />
              ))}
            </datalist>
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Serial / unit no.</span>
            <input className={field} value={form.serial} onChange={(e) => set("serial", e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Location / well</span>
            <input className={field} value={form.location} onChange={(e) => set("location", e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Status</span>
            <DashboardSelect
              className={field}
              value={form.operationalStatus}
              onChange={(e) => set("operationalStatus", e.target.value)}
            >
              <option value="ACTIVE">ACTIVE</option>
              <option value="OUT OF SERVICE">OUT OF SERVICE</option>
            </DashboardSelect>
          </label>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#141416] p-4">
        <h2 className="font-sans text-[12px] uppercase tracking-wide text-[#A1A1AA]">Inspection requirements</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Inspection frequency</span>
            <DashboardSelect className={field} value={form.frequency} onChange={(e) => set("frequency", e.target.value)}>
              <option value="">Not set</option>
              {withStored(FREQUENCIES, form.frequency).map((item) => (
                <option key={item}>{item}</option>
              ))}
            </DashboardSelect>
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Inspection form to use</span>
            <input className={field} value={form.formName} onChange={(e) => set("formName", e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Next due</span>
            <DashboardDateInput className={field} value={form.nextDue} onChange={(e) => set("nextDue", e.target.value)} />
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Last inspected</span>
            <DashboardDateInput
              className={field}
              value={form.lastInspected}
              onChange={(e) => set("lastInspected", e.target.value)}
            />
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Last result</span>
            <DashboardSelect className={field} value={form.lastResult} onChange={(e) => set("lastResult", e.target.value)}>
              <option value="">Not recorded</option>
              {withStored(RESULTS, form.lastResult).map((item) => (
                <option key={item}>{item}</option>
              ))}
            </DashboardSelect>
          </label>
          <label className="space-y-1">
            <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">Ownership</span>
            <input className={field} value="CUSTOMER OWNED" readOnly />
          </label>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#141416] p-4">
        <h2 className="font-sans text-[12px] uppercase tracking-wide text-[#A1A1AA]">Photo</h2>
        <label className="flex h-28 cursor-pointer flex-col items-center justify-center rounded-lg border-[0.5px] border-dashed border-[#27272A] text-center">
          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {form.photoUrl ? "Photo attached" : "Upload equipment photo"}
          </span>
          <span className="font-sans text-[12px] text-[#A1A1AA]">PNG · JPG</span>
          <input
            type="file"
            accept="image/png,image/jpeg"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file).catch(toastApiError);
            }}
          />
        </label>
      </section>

      <section className="space-y-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#141416] p-4">
        <h2 className="font-sans text-[12px] uppercase tracking-wide text-[#A1A1AA]">Notes</h2>
        <textarea
          aria-label="Notes"
          rows={4}
          className="min-h-[96px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7] outline-none"
          value={form.notes}
          onChange={(e) => set("notes", e.target.value)}
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="font-sans text-[12px] uppercase text-[#A1A1AA]"
            onClick={() => router.push(listBackHref(LIST))}
          >
            Cancel
          </button>
          <DashboardToolbarButton disabled={busy} onClick={() => void save()}>
            Save equipment
          </DashboardToolbarButton>
        </div>
      </section>
    </div>
  );
}
