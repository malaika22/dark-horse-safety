"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardSelect, DashboardToolbarButton, Dialog, DialogContent, DialogTitle } from "@dark-horse-safety/ui";
import { fleetApi, type FleetLocationRecord } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { ApiError } from "@dark-horse-safety/api-client";
import { CrmLoadFailedState } from "@/features/crm/crm-states";
import { useSession } from "@/features/app-shell/session-context";
import { FormSkeleton } from "@/features/loading/skeletons";

const field =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none";

export function LocationFormPage({ id }: { id?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [missing, setMissing] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [version, setVersion] = React.useState(0);
  const [loading, setLoading] = React.useState(Boolean(id));
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const [form, setForm] = React.useState({
    name: "",
    type: params.get("type") ?? "YARD",
    address: "",
    city: "",
    state: "",
    latitude: "",
    longitude: "",
    responsibleName: "",
    accessHours: "",
    maxCapacity: "",
    bayCount: "",
    emergencyContact: "",
    status: "ACTIVE",
    notes: "",
  });

  React.useEffect(() => {
    if (!id) return;
    void (async () => {
      try {
        const res = await fleetApi.getLocation(id);
        fill(res.data);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) setMissing(true);
        else setFailed(true);
      } finally {
        setLoading(false);
      }
    })();
  }, [id, version]);

  function fill(row: FleetLocationRecord) {
    setForm({
      name: row.name,
      type: row.type,
      address: row.address ?? "",
      city: row.city ?? "",
      state: row.state ?? "",
      latitude: row.latitude == null ? "" : String(row.latitude),
      longitude: row.longitude == null ? "" : String(row.longitude),
      responsibleName: row.responsibleName ?? "",
      accessHours: row.accessHours ?? "",
      maxCapacity: row.maxCapacity == null ? "" : String(row.maxCapacity),
      bayCount: row.bayCount == null ? "" : String(row.bayCount),
      emergencyContact: row.emergencyContact ?? "",
      status: row.status,
      notes: row.notes ?? "",
    });
  }

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save() {
    if (!form.name.trim()) {
      toastApiError(new Error("Location name is required"));
      return;
    }
    const number = (text: string) => (text.trim() ? Number(text) : undefined);
    const [latitude, longitude, maxCapacity, bayCount] = [form.latitude, form.longitude, form.maxCapacity, form.bayCount].map(number);
    const whole = (value?: number) => value === undefined || (Number.isInteger(value) && value >= 0);
    if (!whole(maxCapacity) || !whole(bayCount)) {
      toastApiError(new Error("Capacity and bay count must be whole numbers"));
      return;
    }
    if ((latitude !== undefined && !(Math.abs(latitude) <= 90)) || (longitude !== undefined && !(Math.abs(longitude) <= 180))) {
      toastApiError(new Error("Latitude goes from -90 to 90, longitude from -180 to 180"));
      return;
    }
    setBusy(true);
    try {
      const res = await fleetApi.saveLocation(
        {
          name: form.name.trim(),
          type: form.type,
          address: form.address.trim() || undefined,
          city: form.city.trim() || undefined,
          state: form.state.trim() || undefined,
          latitude,
          longitude,
          responsibleName: form.responsibleName.trim() || undefined,
          accessHours: form.accessHours.trim() || undefined,
          maxCapacity,
          bayCount,
          emergencyContact: form.emergencyContact.trim() || undefined,
          status: form.status,
          notes: form.notes.trim() || undefined,
        },
        id,
      );
      toastSuccess(id ? "Location saved" : "Location created");
      router.push(`/fleet/trucks/locations/${res.data.slug ?? res.data.id}`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function useCurrent() {
    if (!navigator.geolocation) {
      toastApiError(new Error("This browser cannot read the current location"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        set("latitude", position.coords.latitude.toFixed(6));
        set("longitude", position.coords.longitude.toFixed(6));
        setConfirm(true);
      },
      () => toastApiError(new Error("Location permission was denied")),
    );
  }

  if (loading) return <FormSkeleton what="the location" className="space-y-4 bg-shell p-5" sections={[6, 5, 2]} columns={3} />;
  // An empty form here would save over the location.
  if (failed) {
    return (
      <div className="bg-shell p-5">
        <CrmLoadFailedState description="Couldn't load this location." onRetry={() => { setFailed(false); setLoading(true); setVersion((v) => v + 1); }} />
      </div>
    );
  }
  if (missing || !canManage) {
    return (
      <div className="space-y-3 bg-shell p-5">
        <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">
          {missing ? "This location doesn't exist or was removed." : "Only admins and supervisors can add or edit locations."}
        </p>
        <DashboardToolbarButton onClick={() => router.push("/fleet/trucks/locations")}>Back to locations</DashboardToolbarButton>
      </div>
    );
  }

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex items-center justify-between">
        <h1 className="font-sans text-[20px] uppercase text-[#E4E4E7]">{id ? "Edit Location" : "Add Location"}</h1>
        <div className="flex gap-2">
          <DashboardToolbarButton disabled={busy} onClick={() => router.back()}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save()}>
            {id ? "Save Changes" : "Save Location"}
          </DashboardToolbarButton>
        </div>
      </div>
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
        <h2 className="mb-3 font-sans text-[13px] uppercase text-[#E4E4E7]">Location details</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Location name *"><input className={field} value={form.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Type *">
            <DashboardSelect className={field} value={form.type} onChange={(e) => set("type", e.target.value)}>
              <option value="YARD">Yard</option>
              <option value="REPAIR_BAY">Repair bay</option>
              <option value="STORAGE">Storage</option>
            </DashboardSelect>
          </Field>
          <Field label="Responsible person"><input className={field} value={form.responsibleName} onChange={(e) => set("responsibleName", e.target.value)} /></Field>
          <Field label="Address"><input className={field} value={form.address} onChange={(e) => set("address", e.target.value)} /></Field>
          <Field label="City"><input className={field} value={form.city} onChange={(e) => set("city", e.target.value)} /></Field>
          <Field label="State"><input className={field} value={form.state} onChange={(e) => set("state", e.target.value)} /></Field>
        </div>
      </section>
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
        <h2 className="mb-3 font-sans text-[13px] uppercase text-[#E4E4E7]">Capacity and access</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Maximum capacity"><input className={field} value={form.maxCapacity} onChange={(e) => set("maxCapacity", e.target.value)} /></Field>
          <Field label="Bay count"><input className={field} value={form.bayCount} onChange={(e) => set("bayCount", e.target.value)} /></Field>
          <Field label="Access hours"><input className={field} value={form.accessHours} onChange={(e) => set("accessHours", e.target.value)} /></Field>
          <Field label="Emergency contact"><input className={field} value={form.emergencyContact} onChange={(e) => set("emergencyContact", e.target.value)} /></Field>
          <Field label="Status">
            <DashboardSelect className={field} value={form.status} onChange={(e) => set("status", e.target.value)}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </DashboardSelect>
          </Field>
        </div>
      </section>
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-sans text-[13px] uppercase text-[#E4E4E7]">Coordinates</h2>
          <button type="button" className="font-sans text-[12px] uppercase text-[#8EB4FF]" onClick={useCurrent}>Use my current location</button>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Latitude"><input className={field} value={form.latitude} onChange={(e) => set("latitude", e.target.value)} /></Field>
          <Field label="Longitude"><input className={field} value={form.longitude} onChange={(e) => set("longitude", e.target.value)} /></Field>
        </div>
        <button type="button" className="mt-3 font-sans text-[12px] uppercase text-[#E4E4E7]" onClick={() => setConfirm(true)}>
          Confirm coordinates
        </button>
      </section>
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
        <h2 className="mb-3 font-sans text-[13px] uppercase text-[#E4E4E7]">Capacity notes</h2>
        <textarea className="min-h-20 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]" value={form.notes} onChange={(e) => set("notes", e.target.value)} />
      </section>
      <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogContent className="max-w-md p-5">
            <DialogTitle className="font-sans text-[14px] uppercase text-[#E4E4E7]">Confirm coordinates</DialogTitle>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">They go into the form; Save Location saves them.</p>
            <dl className="mt-4 space-y-2 font-sans text-[13px] uppercase">
              <Row label="Address" value={[form.address, form.city, form.state].filter(Boolean).join(", ") || "—"} />
              <Row label="Coordinates" value={form.latitude && form.longitude ? `${form.latitude}, ${form.longitude}` : "—"} />
              <Row label="Access" value={form.accessHours || "—"} />
            </dl>
            <div className="mt-5 flex justify-end gap-2">
              <DashboardToolbarButton onClick={() => setConfirm(false)}>Cancel</DashboardToolbarButton>
              <DashboardToolbarButton variant="primary" onClick={() => setConfirm(false)}>Use these coordinates</DashboardToolbarButton>
            </div>
          </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-sans text-[12px] uppercase text-[#A1A1AA]">{label}</span>
      {children}
    </label>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-[#A1A1AA]">{label}</dt>
      <dd className="text-[#E4E4E7]">{value}</dd>
    </div>
  );
}
