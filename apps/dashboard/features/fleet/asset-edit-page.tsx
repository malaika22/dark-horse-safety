"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardSelect, DashboardSelectField, DashboardTextAreaField, DashboardTextField, DashboardToolbarButton, sentenceCase } from "@dark-horse-safety/ui";
import { fleetApi, type FleetAssetDetail, type FleetAssetDocument, type FleetAssetDraft } from "@/lib/fleet-api";
import { assetUrl } from "@/lib/api";
import { toastSuccess } from "@/lib/toast";
import { yardTodayYmd } from "@/lib/yard-time";
import { FormSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { DateField, FORM_GRID, FleetForm, UploadButton, fieldErrors } from "./fleet-form";
import { assetHref } from "./truck-tabs";

const CONDITIONS = ["EXCELLENT", "GOOD", "FAIR", "POOR"];
const DOCUMENTS = ["CERTIFICATE", "MANUAL", "WARRANTY", "AGREEMENT", "OTHER"];
const TEXTS = ["name", "category", "serial", "manufacturer", "model", "condition", "notes"] as const;
type Edited = Pick<FleetAssetDraft, (typeof TEXTS)[number] | "photoUrl" | "documents" | "status">;

export function AssetEditPage({ code }: { code: string }) {
  const { data, error, reload } = useRecordData(code, () => fleetApi.getAsset(code));
  return (
    <OpsDetailStateGate
      loading={!data && !error}
      skeleton={<FormSkeleton what="the asset" back={false} className="space-y-4 bg-shell p-3 sm:p-5" sections={[7, 1, 1]} columns={3} />}
      error={error}
      backHref="/fleet/assets"
      onRetry={reload}
    >
      {data ? <EditForm asset={data.asset} /> : null}
    </OpsDetailStateGate>
  );
}

function EditForm({ asset }: { asset: FleetAssetDetail["asset"] }) {
  const router = useRouter();
  const [form, setForm] = React.useState<Edited>(asset);
  const [server, setServer] = React.useState<Record<string, string>>({});
  const [failed, setFailed] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [docType, setDocType] = React.useState("CERTIFICATE");
  const types = useRecordData("types", fleetApi.assetTypes);
  const typesId = React.useId();
  const back = assetHref(asset.assetCode);
  // The one place that puts an asset back in use.
  const out = ["OUT OF SERVICE", "RETIRED"].includes(asset.status);

  const set = (patch: Partial<Edited>) => {
    setForm((now) => ({ ...now, ...patch }));
    setServer({});
  };
  const field = (key: (typeof TEXTS)[number]) => ({
    value: form[key],
    error: server[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set({ [key]: event.target.value }),
  });
  const setDocument = (id: string, patch: Partial<FleetAssetDocument>) => set({ documents: form.documents.map((item) => (item.id === id ? { ...item, ...patch } : item)) });

  async function save() {
    // Only what changed is sent: the rest may come from the client's own records.
    const changed: Partial<Edited> = Object.fromEntries(TEXTS.filter((key) => form[key].trim() !== asset[key].trim()).map((key) => [key, form[key].trim()]));
    if (form.photoUrl !== asset.photoUrl) changed.photoUrl = form.photoUrl;
    if (form.documents !== asset.documents) changed.documents = form.documents;
    if (form.status !== asset.status) changed.status = form.status;
    if (!form.name.trim()) return setServer({ name: "Enter the asset's name" });
    if (!Object.keys(changed).length) return router.push(back);
    setBusy(true);
    setFailed(null);
    try {
      await fleetApi.saveAsset(asset.assetCode, changed);
      toastSuccess(`${asset.assetCode} saved`);
      router.push(back);
    } catch (err) {
      const wrong = fieldErrors(err);
      setServer(wrong);
      setFailed(Object.keys(wrong).length ? "Some fields need your attention." : err instanceof Error ? err.message : "The asset could not be saved");
      setBusy(false);
    }
  }

  return (
    <FleetForm
      title={`Edit ${asset.assetCode}`}
      about={
        <>
          Managers only. Its truck changes with <RecordLink href={`${back}/move`}>Move</RecordLink>, its dates with{" "}
          <RecordLink href={`/fleet/calibration/new?asset=${encodeURIComponent(asset.assetCode)}`}>Add calibration</RecordLink>.
        </>
      }
      error={failed}
      buttons={
        <>
          <DashboardToolbarButton onClick={() => router.push(back)}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save()}>Save changes</DashboardToolbarButton>
        </>
      }
    >
      <RecordPanel title="What it is">
        <div className={FORM_GRID}>
          <DashboardTextField label="Name *" maxLength={120} {...field("name")} />
          <DashboardTextField label="Type" list={typesId} maxLength={80} hint="Pick one that is in use, or type a new one" {...field("category")} />
          <datalist id={typesId}>{(types.data ?? []).map((type) => <option key={type} value={sentenceCase(type)} />)}</datalist>
          <DashboardTextField label="Serial number" maxLength={80} {...field("serial")} />
          <DashboardTextField label="Manufacturer" maxLength={80} {...field("manufacturer")} />
          <DashboardTextField label="Model" maxLength={80} {...field("model")} />
          <DashboardSelectField
            label="Condition"
            placeholder="Not written down"
            // The value on file stays a choice, also when it is not one of ours.
            options={[...new Set([...(asset.condition ? [asset.condition] : []), ...CONDITIONS])].map((value) => ({ value, label: sentenceCase(value) }))}
            {...field("condition")}
          />
          {out ? (
            <DashboardSelectField
              label="Service"
              options={[{ value: asset.status, label: sentenceCase(asset.status) }, { value: "READY", label: "Back in service" }]}
              hint="Back in service: it can be checked out again, unless something else blocks it"
              value={form.status}
              onChange={(event) => set({ status: event.target.value || asset.status })}
            />
          ) : null}
          <DashboardTextAreaField label="Notes" rows={3} maxLength={500} containerClassName="md:col-span-3" {...field("notes")} />
        </div>
      </RecordPanel>
      <RecordPanel
        title="Picture"
        trailing={<UploadButton label={form.photoUrl ? "Replace the picture" : "Add a picture"} accept="image/png,image/jpeg" folder="fleet-assets" onDone={({ url }) => set({ photoUrl: url })} onError={setFailed} />}
      >
        {form.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={assetUrl(form.photoUrl)} alt={`${asset.assetCode}`} className="max-h-[220px] rounded-lg" />
        ) : (
          <EmptyLine>No picture was added here. Pictures from the crews&apos; forms show on the asset&apos;s page.</EmptyLine>
        )}
      </RecordPanel>
      <RecordPanel
        title="Documents"
        trailing={
          <div className="flex flex-wrap items-center gap-2">
            <DashboardSelect aria-label="Kind of document" className="h-8 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] text-[#E4E4E7]" value={docType} onChange={(event) => setDocType(event.target.value)}>
              {DOCUMENTS.map((value) => <option key={value} value={value}>{sentenceCase(value)}</option>)}
            </DashboardSelect>
            <UploadButton
              label="Add document"
              folder="fleet-assets"
              onDone={({ name, url }) => set({ documents: [{ id: crypto.randomUUID(), type: docType, name, url, expiry: "", status: "" }, ...form.documents] })}
              onError={setFailed}
            />
          </div>
        }
      >
        {form.documents.length ? (
          <RecordRows
            items={form.documents}
            getKey={(item) => item.id}
            render={(item) => (
              <RelatedRow
                title={<a className="hover:text-white" href={assetUrl(item.url)} target="_blank" rel="noreferrer">{item.name}</a>}
                meta={[sentenceCase(item.type), item.expiry && item.expiry < yardTodayYmd() ? <DashboardBadge key="expired" variant="warning">Expired</DashboardBadge> : null]}
                trailing={<DateField label="Valid until" value={item.expiry} onChange={(expiry) => setDocument(item.id, { expiry })} />}
              />
            )}
          />
        ) : (
          <EmptyLine>No document yet</EmptyLine>
        )}
      </RecordPanel>
    </FleetForm>
  );
}
