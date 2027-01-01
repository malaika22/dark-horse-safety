"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardSelectField, DashboardTextAreaField, DashboardTextField, DashboardToolbarButton, nameCase } from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { fleetApi, type FleetCustomerOwned } from "@/lib/fleet-api";
import { assetUrl } from "@/lib/api";
import { toastSuccess } from "@/lib/toast";
import { listBackHref, useDebouncedValue } from "@/lib/use-url-search";
import { yardTodayYmd } from "@/lib/yard-time";
import { ManagersOnly } from "@/features/app-shell/managers-only";
import { FormSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordPanel } from "@/features/records/record-parts";
import { DateField, FORM_GRID, FleetForm, UploadButton } from "./fleet-form";

const LIST = "/fleet/customer-owned-equipment";

export function CustomerOwnedFormPage({ id }: { id?: string }) {
  return <ManagersOnly>{id ? <EditDevice id={id} /> : <DeviceForm />}</ManagersOnly>;
}

function EditDevice({ id }: { id: string }) {
  const { data, error, reload } = useRecordData(id, () => fleetApi.getCustomerOwned(id));
  return (
    <OpsDetailStateGate
      loading={!data && !error}
      skeleton={<FormSkeleton what="the device" back={false} className="space-y-4 bg-shell p-3 sm:p-5" sections={[6, 1]} columns={3} />}
      error={error}
      backHref={LIST}
      onRetry={reload}
    >
      {data ? <DeviceForm device={data} /> : null}
    </OpsDetailStateGate>
  );
}

function DeviceForm({ device }: { device?: FleetCustomerOwned }) {
  const router = useRouter();
  const [form, setForm] = React.useState({
    name: device?.description ?? "",
    serial: device?.serial ?? "",
    customerId: device?.customerId ?? "",
    customerName: device?.customerName ?? "",
    location: device?.wellSite ?? "",
    notes: device?.notes ?? "",
    photoUrl: device?.photoUrl ?? "",
    operationalStatus: device?.operationalStatus || "ACTIVE",
    lastInspected: "",
    lastResult: "",
  });
  const [tried, setTried] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const customersId = React.useId();
  // Customers that match what is typed: the server searches all of them.
  const customerQ = useDebouncedValue(form.customerName.trim());
  const customers = useRecordData(customerQ, () => crmApi.listCustomers({ pageSize: 50, q: customerQ || undefined }));
  const names = (customers.data?.items ?? []).map(({ id, name }) => ({ id, name }));
  const fromForm = Boolean(device?.clientRecord);

  const set = (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch }));
  const field = (key: "name" | "serial" | "location" | "notes" | "lastResult" | "operationalStatus") => ({
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set({ [key]: event.target.value }),
  });
  const errors = {
    name: form.name.trim() ? null : "Enter what it is",
    customer: form.customerName.trim() ? null : "Enter the customer",
    result: form.lastInspected && !form.lastResult ? "Choose the result of that check" : null,
    checked: form.lastResult && !form.lastInspected ? "Enter the day of that check" : null,
  };

  async function save() {
    setTried(true);
    if (Object.values(errors).some(Boolean)) return setFailed("Some fields need your attention.");
    setBusy(true);
    setFailed(null);
    try {
      const { data } = await fleetApi.saveCustomerOwned(
        {
          name: form.name,
          customerName: form.customerName,
          customerId: form.customerId || undefined,
          serial: form.serial,
          location: form.location,
          operationalStatus: form.operationalStatus || "ACTIVE",
          notes: form.notes,
          photoUrl: form.photoUrl,
          ...(form.lastInspected ? { lastInspected: form.lastInspected, lastResult: form.lastResult } : {}),
        },
        device?.id,
      );
      toastSuccess(`${data.code} ${device ? "saved" : "added"}`);
      router.push(listBackHref(LIST));
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "The device could not be saved");
      setBusy(false);
    }
  }

  return (
    <FleetForm
      title={device ? `Edit ${device.code}` : "Add a customer's device"}
      about={
        fromForm
          ? "Managers only. This device came from the client's forms: what they say stays as it was written. A new check is added from the list."
          : device
            ? "Managers only. A new check is added from the list; older checks are never changed."
            : "Managers only. Fields with a star are needed."
      }
      error={failed}
      buttons={
        <>
          <DashboardToolbarButton onClick={() => router.push(listBackHref(LIST))}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save()}>{device ? "Save changes" : "Save device"}</DashboardToolbarButton>
        </>
      }
    >
      <RecordPanel title="The device">
        {fromForm && device ? (
          <Facts
            className="mb-4"
            items={[
              { label: "Serial number", value: device.serial },
              { label: "Site", value: device.wellSite && nameCase(device.wellSite) },
              { label: "Customer, as the form says", value: device.formCustomerName && nameCase(device.formCustomerName) },
            ]}
          />
        ) : null}
        <div className={FORM_GRID}>
          {fromForm ? null : <DashboardTextField label="What is it? *" placeholder="Gas detector" maxLength={200} {...field("name")} error={tried ? errors.name : null} />}
          {fromForm ? null : <DashboardTextField label="Serial number" {...field("serial")} />}
          <DashboardTextField
            label="Customer *"
            list={customersId}
            value={form.customerName}
            error={tried ? errors.customer : null}
            hint={form.customerId ? "Linked to this customer's page" : form.customerName.trim() ? "Not one of our customers: only the name is kept" : null}
            onChange={(event) => {
              const name = event.target.value;
              set({ customerName: name, customerId: names.find((item) => item.name.toUpperCase() === name.trim().toUpperCase())?.id ?? "" });
            }}
          />
          <datalist id={customersId}>{names.map(({ id, name }) => <option key={id} value={name} />)}</datalist>
          {fromForm ? null : <DashboardTextField label="Site" {...field("location")} />}
          {device ? (
            <DashboardSelectField label="Service" placeholder="Choose" options={[{ value: "ACTIVE", label: "In service" }, { value: "OUT OF SERVICE", label: "Out of service" }]} {...field("operationalStatus")} />
          ) : (
            <>
              <DateField label="Last check, if there was one" value={form.lastInspected} max={yardTodayYmd()} error={tried ? errors.checked : null} onChange={(lastInspected) => set({ lastInspected })} />
              <DashboardSelectField label="Result of that check" placeholder="No check yet" options={[{ value: "PASS", label: "Passed" }, { value: "FAIL", label: "Failed" }]} {...field("lastResult")} error={tried ? errors.result : null} />
            </>
          )}
          <DashboardTextAreaField label="Notes" rows={3} containerClassName="md:col-span-3" {...field("notes")} />
        </div>
      </RecordPanel>
      <RecordPanel
        title="Picture"
        trailing={<UploadButton label={form.photoUrl ? "Replace the picture" : "Add a picture"} accept="image/png,image/jpeg" folder="fleet-customer-owned" onDone={({ url }) => set({ photoUrl: url })} onError={setFailed} />}
      >
        {form.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={assetUrl(form.photoUrl)} alt="" className="max-h-[220px] rounded-lg" />
        ) : (
          <EmptyLine>No picture yet</EmptyLine>
        )}
      </RecordPanel>
    </FleetForm>
  );
}
