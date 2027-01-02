"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardSelectField, DashboardTextAreaField, DashboardTextField, DashboardToolbarButton, sentenceCase } from "@dark-horse-safety/ui";
import { fleetApi } from "@/lib/fleet-api";
import { toastSuccess } from "@/lib/toast";
import { addDaysYmd, formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { listBackHref } from "@/lib/use-url-search";
import { useRecordData } from "@/features/records/record-list";
import { RecordPanel } from "@/features/records/record-parts";
import { DateField, FORM_GRID, FleetForm, fieldErrors } from "./fleet-form";
import { assetHref } from "./truck-tabs";

// Nothing the user did not choose is saved.
const EMPTY = { assetCode: "", name: "", category: "", serial: "", manufacturer: "", model: "", home: "", notes: "", value: "", needs: "", calibrationDate: "", days: "" };
type Form = typeof EMPTY;

function problems(form: Form) {
  const errors: Partial<Record<keyof Form, string>> = {};
  if (!form.name.trim()) errors.name = "Enter the asset's name";
  if (!form.home) errors.home = "Pick the truck or yard";
  if (form.value && !(Number(form.value) >= 0)) errors.value = "Enter an amount, or leave it empty";
  if (!form.needs) errors.needs = "Choose yes or no";
  if (form.needs === "YES" && form.days && !(Number.isInteger(Number(form.days)) && Number(form.days) > 0)) errors.days = "Enter a whole number of days";
  if (form.needs === "YES" && form.calibrationDate > yardTodayYmd()) errors.calibrationDate = "This day is still to come";
  return errors;
}

export function AssetAddPage() {
  const router = useRouter();
  const params = useSearchParams();
  // ?home= comes from a truck's or a yard's own page.
  const start = { ...EMPTY, home: params.get("home") ?? "" };
  const [form, setForm] = React.useState(start);
  const [tried, setTried] = React.useState(false);
  const [server, setServer] = React.useState<Record<string, string>>({});
  const [failed, setFailed] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const places = useRecordData("places", fleetApi.trucksOverview);
  const types = useRecordData("types", fleetApi.assetTypes);
  const typesId = React.useId();

  const errors: Record<string, string | undefined> = { ...(tried ? problems(form) : {}), ...server };
  const field = (key: keyof Form) => ({
    value: form[key],
    error: errors[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(key, event.target.value),
  });
  function set(key: keyof Form, value: string) {
    setForm((now) => ({ ...now, [key]: value }));
    setServer({});
  }
  const calibrated = form.needs === "YES";
  const due = calibrated && form.calibrationDate && Number(form.days) > 0 ? addDaysYmd(form.calibrationDate, Number(form.days)) : "";

  async function save(another: boolean) {
    setTried(true);
    setServer({});
    setFailed(null);
    if (Object.keys(problems(form)).length) return setFailed("Some fields need your attention.");
    setBusy(true);
    try {
      const { data } = await fleetApi.createAsset({
        kind: "ASSET",
        name: form.name.trim(),
        category: form.category.trim(),
        serial: form.serial.trim(),
        manufacturer: form.manufacturer.trim(),
        model: form.model.trim(),
        home: form.home,
        notes: form.notes.trim(),
        calibrationRequired: form.needs,
        ...(form.assetCode.trim() ? { assetCode: form.assetCode.trim() } : {}),
        ...(form.value ? { replacementValue: Number(form.value) } : {}),
        ...(calibrated ? { calibrationDate: form.calibrationDate, calibrationInterval: form.days ? `${form.days} DAYS` : "", nextCalibrationDue: due } : {}),
      });
      toastSuccess(`${data.asset.assetCode} added`);
      if (!another) return router.push(assetHref(data.asset.assetCode));
      setForm({ ...start, home: form.home });
      setTried(false);
    } catch (err) {
      const wrong = fieldErrors(err);
      setServer(wrong);
      setFailed(Object.keys(wrong).length ? "Some fields need your attention." : err instanceof Error ? err.message : "The asset could not be saved");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FleetForm
      title="Add asset"
      about="Managers only. Fields with a star are needed."
      error={failed}
      buttons={
        <>
          <DashboardToolbarButton onClick={() => router.push(listBackHref("/fleet/assets"))}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton disabled={busy} onClick={() => void save(true)}>Save and add another</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save(false)}>Save asset</DashboardToolbarButton>
        </>
      }
    >
      <RecordPanel title="What it is">
        <div className={FORM_GRID}>
          <DashboardTextField label="Name *" maxLength={120} {...field("name")} />
          <DashboardTextField label="Type" list={typesId} maxLength={80} hint="Pick one that is in use, or type a new one" {...field("category")} />
          <datalist id={typesId}>{(types.data ?? []).map((type) => <option key={type} value={sentenceCase(type)} />)}</datalist>
          <DashboardTextField label="Code" maxLength={40} hint="Leave empty to get the next free number" {...field("assetCode")} />
          <DashboardTextField label="Serial number" maxLength={80} {...field("serial")} />
          <DashboardTextField label="Manufacturer" maxLength={80} {...field("manufacturer")} />
          <DashboardTextField label="Model" maxLength={80} {...field("model")} />
        </div>
      </RecordPanel>
      <RecordPanel title="Where it is kept">
        <div className={FORM_GRID}>
          <DashboardSelectField
            label="Truck or yard *"
            placeholder="Pick one"
            loading={!places.data && !places.error}
            options={(places.data?.cards ?? []).map(({ name }) => ({ value: name, label: name }))}
            {...field("home")}
            error={errors.home ?? places.error}
          />
        </div>
      </RecordPanel>
      <RecordPanel title="Calibration">
        <div className={FORM_GRID}>
          <DashboardSelectField label="Does it need calibration? *" placeholder="Choose" options={[{ value: "YES", label: "Yes" }, { value: "NO", label: "No" }]} {...field("needs")} />
          {calibrated ? (
            <>
              <DateField label="Last calibrated" value={form.calibrationDate} error={errors.calibrationDate} max={yardTodayYmd()} onChange={(value) => set("calibrationDate", value)} />
              <DashboardTextField
                label="Days between calibrations"
                type="number"
                min={1}
                step={1}
                hint={due ? `Next due ${formatYardDate(due)}` : "With both, the next date is worked out"}
                {...field("days")}
                error={errors.days ?? errors.nextCalibrationDue}
              />
            </>
          ) : null}
        </div>
      </RecordPanel>
      <RecordPanel title="More">
        <div className={FORM_GRID}>
          <DashboardTextField label="What a new one costs, in dollars (optional)" type="number" min={0} step="0.01" {...field("value")} />
          <DashboardTextAreaField label="Notes" rows={3} maxLength={500} containerClassName="md:col-span-2" {...field("notes")} />
        </div>
      </RecordPanel>
    </FleetForm>
  );
}
