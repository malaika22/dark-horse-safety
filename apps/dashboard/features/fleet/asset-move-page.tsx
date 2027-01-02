"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardSelectField, DashboardTextAreaField, DashboardToolbarButton, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { fleetApi, type FleetAssetDetail, type FleetAssetMoveResult } from "@/lib/fleet-api";
import { toastSuccess } from "@/lib/toast";
import { FormSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { Facts, RecordLink, RecordPanel } from "@/features/records/record-parts";
import { FleetForm } from "./fleet-form";
import { assetHref } from "./truck-tabs";

const REASONS = ["JOB ASSIGNMENT", "REPAIR NEEDED", "RETURN FROM REPAIR", "CALIBRATION", "RESTOCK", "OTHER"];
const NOWHERE = "no truck or yard";

export function AssetMovePage({ code }: { code: string }) {
  const { data, error, reload } = useRecordData(code, () => fleetApi.getAsset(code));
  return (
    <OpsDetailStateGate
      loading={!data && !error}
      skeleton={<FormSkeleton what="the asset" back={false} className="space-y-4 bg-shell p-3 sm:p-5" sections={[4]} columns={2} />}
      error={error}
      backHref="/fleet/assets"
      onRetry={reload}
    >
      {data ? <MoveForm detail={data} onUndone={reload} /> : null}
    </OpsDetailStateGate>
  );
}

function MoveForm({ detail, onUndone }: { detail: FleetAssetDetail; onUndone: () => void }) {
  const router = useRouter();
  const { asset, from, places } = detail;
  const [form, setForm] = React.useState({ to: "", reason: "", notes: "" });
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [moved, setMoved] = React.useState<FleetAssetMoveResult | null>(null);
  const page = assetHref(asset.assetCode);
  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [key]: event.target.value }),
  });

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailed(null);
    try {
      await action();
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "That did not work");
    } finally {
      setBusy(false);
    }
  }

  if (moved) {
    return (
      <FleetForm
        title={`${moved.assetCode} is now on ${moved.to}`}
        about={`It was on ${moved.from || NOWHERE}. The move is in the asset's history.`}
        error={failed}
        buttons={
          <>
            <DashboardToolbarButton
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await fleetApi.undoAssetMove(moved.assetCode, { from: moved.from, to: moved.to });
                  toastSuccess(`${moved.assetCode} is back on ${moved.from || NOWHERE}`);
                  setMoved(null);
                  onUndone();
                })
              }
            >
              Undo the move
            </DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => router.push(page)}>Open asset</DashboardToolbarButton>
          </>
        }
      >
        {null}
      </FleetForm>
    );
  }

  return (
    <FleetForm
      title={`Move ${asset.assetCode}`}
      about={`${sentenceCase(asset.name)}. Managers only.`}
      error={failed}
      buttons={
        <>
          <DashboardToolbarButton onClick={() => router.push(page)}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || !form.to || !form.reason}
            onClick={() => void run(async () => setMoved((await fleetApi.moveAsset(asset.assetCode, { to: form.to, reason: form.reason, notes: form.notes.trim() || undefined })).data))}
          >
            {busy ? "Moving" : "Move asset"}
          </DashboardToolbarButton>
        </>
      }
    >
      <RecordPanel title="Where it goes">
        <Facts
          className="mb-4"
          items={[
            { label: "From", value: from?.name || asset.home || "No truck or yard" },
            // A move does not check it in: whoever has it keeps it.
            { label: "Checked out to", value: asset.checkedOutTo && personCase(asset.checkedOutTo) },
            { label: "Open repair", value: asset.repairCode && <RecordLink href={`/fleet/repair-requests/${asset.repairId}`}>{asset.repairCode}</RecordLink> },
          ]}
        />
        <div className="grid gap-4 md:grid-cols-2">
          <DashboardSelectField label="To which truck or yard? *" placeholder="Pick one" options={places.filter(({ name }) => name !== from?.name).map(({ name }) => ({ value: name, label: name }))} {...field("to")} />
          <DashboardSelectField label="Why? *" placeholder="Pick one" options={REASONS.map((value) => ({ value, label: sentenceCase(value) }))} {...field("reason")} />
          <DashboardTextAreaField label="Notes" rows={3} maxLength={500} containerClassName="md:col-span-2" {...field("notes")} />
        </div>
      </RecordPanel>
    </FleetForm>
  );
}
