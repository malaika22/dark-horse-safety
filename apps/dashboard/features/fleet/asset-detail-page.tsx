"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton, PanelIcon, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { fleetApi, type FleetAssetOverview } from "@/lib/fleet-api";
import { toastApiError } from "@/lib/toast";
import { listBackHref, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { RecordHeader, RecordLink, RecordMenu } from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { AssetActionDialog, type AssetAction } from "./asset-actions";
import { CalibrationTab, InspectionsTab, JobsTab, MovementTab, NotesTab, OverviewTab, PersonLink, PhotosTab, ReasonsPanel, RepairsTab } from "./asset-tabs";
import { fleetBadgeTone } from "./fleet-ui";

/** Previous / Next opens another asset in the same place: a new key starts it clean, on its own address. */
export function AssetDetailPage({ code }: { code: string }) {
  return <AssetPage key={code} code={code} />;
}

function AssetPage({ code }: { code: string }) {
  const canManage = useCanManage();
  const [tab, setTab] = useRecordTab();
  const [requested, setRequested] = useUrlSearch("action");
  const [asset, setAsset] = React.useState<FleetAssetOverview | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);

  useSetHeaderBreadcrumb(`Fleet / Assets / ${asset?.code ?? code}`);

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    fleetApi
      .getAssetOverview(code)
      .then((res) => live && setAsset(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({ message: err instanceof Error ? err.message : "Failed to load this asset", missing: err instanceof ApiError && err.status === 404 });
      });
    return () => {
      live = false;
    };
  }, [code, version]);

  if (!asset) {
    return (
      <OpsDetailStateGate
        loading={!error}
        error={error?.message}
        errorTitle={error?.missing ? "Asset not found" : undefined}
        backHref={error?.missing ? listBackHref("/fleet/assets") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const { counts } = asset;
  const allowed = allowedActions(asset, canManage);
  const action = allowed.find((item) => item === requested);
  const repairs = counts.repairs + counts.maintenance;
  const moves = counts.moves + counts.rentals;
  const written = asset.notes.length + asset.documents.length;

  return (
    <OpsDetailStateGate>
      <div className="space-y-4 bg-shell p-3 sm:p-5">
        <AssetHeader asset={asset} allowed={allowed} canManage={canManage} tab={tab} onAction={setRequested} />
        <ReasonsPanel asset={asset} />
        <RecordTabs
          label={`Asset ${asset.code}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <OverviewTab asset={asset} openTab={setTab} /> },
            { id: "inspections", label: "Inspections", count: counts.inspections, show: counts.inspections > 0, render: () => <InspectionsTab asset={asset} version={version} /> },
            { id: "calibration", label: "Calibration", count: counts.calibrations, show: counts.calibrations > 0, render: () => <CalibrationTab asset={asset} version={version} /> },
            { id: "repairs", label: "Repairs", count: repairs, show: repairs > 0, render: () => <RepairsTab asset={asset} version={version} /> },
            { id: "movement", label: "Movement", count: moves, show: moves > 0, render: () => <MovementTab asset={asset} version={version} /> },
            { id: "jobs", label: "Jobs", count: counts.jobs, show: counts.jobs > 0, render: () => <JobsTab asset={asset} version={version} /> },
            { id: "photos", label: "Form photos", count: counts.photos, show: counts.photos > 0, render: () => <PhotosTab asset={asset} version={version} /> },
            { id: "notes", label: asset.documents.length ? "Notes & documents" : "Notes", count: written, show: written > 0, render: () => <NotesTab asset={asset} /> },
          ]}
        />
      </div>
      {action ? (
        <AssetActionDialog
          key={action}
          action={action}
          asset={asset}
          onClose={() => setRequested("")}
          onDone={() => {
            setRequested("");
            reload();
          }}
        />
      ) : null}
    </OpsDetailStateGate>
  );
}

/** What this person may do to the asset as it is now. Everything but notes is managers only (the API refuses others). */
function allowedActions(asset: FleetAssetOverview, canManage: boolean): AssetAction[] {
  if (!canManage) return ["note"];
  const { key } = asset.status;
  return [
    ...(asset.checkedOut ? (["checkin"] as const) : asset.checkoutOff || key === "RETIRED" ? [] : (["checkout"] as const)),
    "cal",
    "note",
    ...(key === "OUT_OF_SERVICE" || key === "RETIRED" ? [] : (["oos"] as const)),
    ...(asset.reasons.some((reason) => reason.key === "MISSING") ? [] : (["missing"] as const)),
    ...(key === "RETIRED" ? [] : (["retire"] as const)),
  ];
}

function AssetHeader({
  asset,
  allowed,
  canManage,
  tab,
  onAction,
}: {
  asset: FleetAssetOverview;
  allowed: AssetAction[];
  canManage: boolean;
  tab: string;
  onAction: (action: AssetAction) => void;
}) {
  const router = useRouter();
  const offId = React.useId();
  // Read after the page: the order needs every asset.
  const neighbors = useRecordData(asset.code, () => fleetApi.getAssetNeighbors(asset.code)).data;
  const codeParam = encodeURIComponent(asset.code);
  const { home, driver, checkedOut, lastInspection, calibrationDue } = asset;

  const go = (id: string, label: string, href: string): DashboardMenuItem => ({ id, label, onSelect: () => router.push(href) });
  const act = (id: AssetAction, label: string, destructive = false): DashboardMenuItem[] =>
    allowed.includes(id) ? [{ id, label, destructive, onSelect: () => onAction(id) }] : [];
  const truck = asset.truckPage ?? home?.href;
  const menu = [
    ...(canManage
      ? [
          go("inspection", "Add inspection", `/fleet/inspections/new?asset=${codeParam}`),
          ...act("cal", "Mark calibration complete"),
          go("repair", "Create repair request", `/fleet/repair-requests/new?asset=${codeParam}`),
          ...act("note", "Add note"),
        ]
      : []),
    ...(asset.openRepairId ? [go("open-repair", "Open repair request", `/fleet/repair-requests/${asset.openRepairId}`)] : []),
    ...(asset.reasons.some((reason) => reason.key === "MISSING") ? [go("case", "Open missing case", `/fleet/unaccounted?q=${codeParam}`)] : []),
    ...(truck ? [go("truck", "View truck", truck)] : []),
    ...act("oos", "Mark out of service", true),
    ...act("missing", "Mark missing", true),
    ...act("retire", "Retire asset", true),
  ];
  const openNeighbor = (code: string | null | undefined) => {
    if (code) router.push(`/fleet/assets/${encodeURIComponent(code)}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`);
  };
  const off = asset.status.key === "RETIRED" ? "retired" : asset.checkoutOff;

  return (
    <RecordHeader
      // Trucks have no name of their own in the register, only their category.
      title={asset.name === asset.category ? asset.code : asset.name}
      code={[asset.category, asset.serial ? `S/N ${asset.serial}` : null, asset.name === asset.category ? null : asset.code].filter(Boolean).join(" · ")}
      media={
        asset.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the photo added on the Edit form, not optimised by next/image
          <img src={asset.photoUrl} alt={`Photo of ${asset.code}`} className="h-12 w-12 shrink-0 rounded-[8px] object-cover" />
        ) : (
          <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[8px] bg-[#18181B] text-[#A1A1AA]">
            <PanelIcon name={calibrationDue ? "activity" : "clipboard"} />
          </span>
        )
      }
      status={{ label: asset.status.label, variant: fleetBadgeTone(asset.status.tone) }}
      statusNote={asset.reasons.length > 1 ? <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">+{asset.reasons.length - 1} more</span> : null}
      clientRecord={asset.imported ? "From the client's records; its details can be edited" : false}
      facts={[
        { label: "Truck", value: home ? <RecordLink href={home.href}>{home.name}</RecordLink> : asset.truckPage ? <RecordLink href={asset.truckPage}>Open its truck page</RecordLink> : null },
        { label: `Assigned to ${home?.name ?? "the truck"}`, value: driver ? <RecordLink href={`/hr/employees/${driver.id}`}>{driver.name}</RecordLink> : null },
        {
          label: "Checked out to",
          value: checkedOut ? (
            <>
              <PersonLink person={checkedOut.person} />
              <span className="block text-[12px] text-[#A1A1AA]">
                {[checkedOut.since && `Since ${formatYardDate(checkedOut.since)}`, checkedOut.due && `due back ${formatYardDate(checkedOut.due)}`, checkedOut.reference].filter(Boolean).join(" · ")}
              </span>
            </>
          ) : null,
        },
        {
          label: "Last inspected",
          value: lastInspection ? (
            <>
              <RecordLink href={`/fleet/inspections/${lastInspection.id}`}>{lastInspection.date ? formatYardDate(lastInspection.date) : "No date"}</RecordLink>
              <span className={`block text-[12px] ${lastInspection.state === "fail" ? "text-[#FF6467]" : "text-[#A1A1AA]"}`}>{lastInspection.answer}</span>
            </>
          ) : null,
        },
        {
          label: "Calibration due",
          value: calibrationDue ? (
            calibrationDue.date ? (
              <>
                {formatYardDate(calibrationDue.date)}
                <span className={`block text-[12px] ${calibrationDue.overdue ? "text-[#FFB900]" : "text-[#A1A1AA]"}`}>
                  {calibrationDue.overdue ? "Overdue · " : ""}
                  {calibrationDue.basis.startsWith("Due date worked out") ? "worked out, not on a form" : "from the record"}
                </span>
              </>
            ) : (
              "No recorded due date"
            )
          ) : null,
        },
      ]}
      actions={
        <>
          {canManage ? (
            <>
              <DashboardToolbarButton onClick={() => router.push(`/fleet/assets/${codeParam}/edit`)}>Edit</DashboardToolbarButton>
              <DashboardToolbarButton onClick={() => router.push(`/fleet/assets/${codeParam}/move`)}>Move</DashboardToolbarButton>
              {checkedOut ? (
                <DashboardToolbarButton variant="primary" onClick={() => onAction("checkin")}>
                  Check in
                </DashboardToolbarButton>
              ) : (
                <>
                  <DashboardToolbarButton variant="primary" disabled={Boolean(off)} aria-describedby={off ? offId : undefined} onClick={() => onAction("checkout")}>
                    Check out
                  </DashboardToolbarButton>
                  {off ? (
                    <span id={offId} className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                      Check out is off: {off}
                    </span>
                  ) : null}
                </>
              )}
            </>
          ) : (
            <DashboardToolbarButton variant="primary" onClick={() => onAction("note")}>
              Add note
            </DashboardToolbarButton>
          )}
          {menu.length ? <RecordMenu items={menu} /> : null}
          <DashboardToolbarButton disabled={!neighbors?.prev} onClick={() => openNeighbor(neighbors?.prev)}>
            Previous
          </DashboardToolbarButton>
          <DashboardToolbarButton disabled={!neighbors?.next} onClick={() => openNeighbor(neighbors?.next)}>
            Next
          </DashboardToolbarButton>
        </>
      }
    />
  );
}
