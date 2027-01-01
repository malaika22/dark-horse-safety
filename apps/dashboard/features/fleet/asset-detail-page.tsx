"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cone01Icon, Cylinder01Icon, FireExtinguisherIcon, GaugeIcon, LungsIcon, PackageIcon, TruckIcon, UserShield01Icon, Wrench01Icon } from "@hugeicons/core-free-icons";
import { DashboardModal, DashboardToolbarButton, nameCase, personCase, sentenceCase, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { fleetApi, type FleetAssetOverview } from "@/lib/fleet-api";
import { toastApiError } from "@/lib/toast";
import { listBackHref, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { RecordHeader, RecordLink, RecordMedia, RecordMenu, RecordNeighbors, type RecordEmptyProps } from "@/features/records/record-parts";
import { MissingParts } from "@/features/records/missing-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { AssetActionDialog, type AssetAction } from "./asset-actions";
import { CalibrationTab, InspectionsTab, JobsTab, MovementTab, NotesTab, OverviewTab, PersonLink, PhotosTab, ReasonsPanel, RepairsTab, mainProblem, pictureCaption } from "./asset-tabs";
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
        skeleton={<RecordSkeleton what="the asset" media tabs={8} left={[5, 4]} right={[5, 4]} />}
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
  const vehicle = Boolean(asset.truckPage);
  const it = vehicle ? "this vehicle" : "this asset";
  const codeParam = encodeURIComponent(asset.code);
  const kind = sentenceCase(asset.category).toLowerCase();
  const repairs = counts.repairs + counts.maintenance + counts.purchases;
  const moves = counts.moves + counts.rentals;
  const pictures = counts.photos + (asset.photoUrl ? 1 : 0);
  const written = asset.notes.length + asset.documents.length;
  const noPictures: RecordEmptyProps = {
    title: `No picture of ${asset.code} yet`,
    why: counts.otherPhotos ? "No picture on its forms is marked with its number." : `None of the forms that name ${asset.code} has a picture.`,
    later: "Pictures taken of it on truck inventories show here.",
    action: canManage && { label: "Add a photo", href: `/fleet/assets/${codeParam}/edit` },
  };

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <AssetHeader asset={asset} allowed={allowed} canManage={canManage} tab={tab} onAction={setRequested} />
        <ReasonsPanel asset={asset} />
        <MissingParts of={asset} onRetry={reload} />
        <RecordTabs
          label={`Asset ${asset.code}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <OverviewTab asset={asset} openTab={setTab} /> },
            {
              id: "inspections",
              label: "Inspections",
              count: counts.inspections,
              empty: !counts.inspections && {
                icon: "clipboard",
                title: "No inspections yet",
                why: `None of the inspection forms on file names ${asset.code}.`,
                later: "Each inspection shows here with its result, who did it and the job.",
                action: canManage && { label: "Add inspection", href: `/fleet/inspections/new?asset=${codeParam}` },
              },
              render: () => <InspectionsTab asset={asset} version={version} />,
            },
            {
              id: "calibration",
              label: "Calibration",
              count: counts.calibrations,
              empty:
                !counts.calibrations &&
                (asset.calibrationDue
                  ? {
                      icon: "cycle",
                      title: "No calibrations recorded",
                      why: `None of the calibration forms on file names ${asset.code}.`,
                      later: "Each calibration shows here with its result and the next due date.",
                      action: canManage && { label: "Record calibration", onClick: () => setRequested("cal") },
                    }
                  : {
                      kind: "na",
                      icon: "cycle",
                      title: "Not something that gets calibrated",
                      why: `Calibration is for gas monitors and other meters. ${asset.code} is listed under ${kind}, and no calibration form names it.`,
                    }),
              render: () => <CalibrationTab asset={asset} version={version} />,
            },
            {
              id: "repairs",
              label: "Repairs & purchases",
              count: repairs,
              empty: !repairs && {
                icon: "sync",
                title: "No repairs or purchases",
                why: `No repair request, maintenance report or purchase order names ${it}.`,
                later: "Repairs, their cost and parts bought for it show here.",
                action: canManage && { label: "Create repair request", href: `/fleet/repair-requests/new?asset=${codeParam}` },
              },
              render: () => <RepairsTab asset={asset} version={version} />,
            },
            {
              id: "movement",
              label: "Movement",
              count: moves,
              empty: !moves && {
                icon: "activity",
                title: "Never moved",
                why: asset.home && asset.where?.last ? `Every form that names it has it on the same truck. It is listed on ${asset.home.name}.` : `No form or move in the app takes ${it} from one truck to another.`,
                later: "Moves between trucks and rental check-outs show here.",
                action: canManage && !vehicle && { label: "Move it", href: `/fleet/assets/${codeParam}/move` },
              },
              render: () => <MovementTab asset={asset} version={version} />,
            },
            {
              id: "jobs",
              label: "Jobs",
              count: counts.jobs,
              empty: !counts.jobs && {
                icon: "lightning",
                title: "Not used on a job yet",
                why: `No work order or job form names ${asset.code}.`,
                later: "Each job it goes out on shows here with the customer and site.",
                link: asset.home && { label: `Open ${asset.home.name}`, href: asset.home.href },
              },
              render: () => <JobsTab asset={asset} version={version} />,
            },
            {
              id: "photos",
              label: "Pictures",
              count: pictures,
              // With pictures of other assets on its forms, the tab itself says there is none of this one.
              empty: !pictures && !counts.otherPhotos && noPictures,
              render: () => <PhotosTab asset={asset} version={version} none={noPictures} />,
            },
            {
              id: "notes",
              label: "Notes & documents",
              count: written,
              empty: !written && {
                icon: "clipboard",
                title: "No notes or documents",
                why: asset.imported ? "The client's files hold no document that names a single asset." : null,
                later: "Notes written here, and manuals or certificates added on the Edit page, show here.",
                action: { label: "Add note", onClick: () => setRequested("note") },
              },
              render: () => <NotesTab asset={asset} />,
            },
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

/** The kind of asset, for one without a picture. The client's categories, first match wins. */
const TYPE_ICONS = [
  [/truck|trailer/i, TruckIcon],
  [/detect|monitor/i, GaugeIcon],
  [/fire/i, FireExtinguisherIcon],
  [/cylinder|breathing|air/i, Cylinder01Icon],
  [/respir|scba|work unit/i, LungsIcon],
  [/fall/i, UserShield01Icon],
  [/tool|electronic/i, Wrench01Icon],
  [/site|rig up/i, Cone01Icon],
] as const;
const typeIcon = (category: string) => TYPE_ICONS.find(([kind]) => kind.test(category))?.[1] ?? PackageIcon;

export function AssetPicture({ asset }: { asset: FleetAssetOverview }) {
  const [broken, setBroken] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [own] = asset.pictures;
  const url = asset.photoUrl || own?.url;
  if (!url || broken) {
    return (
      <RecordMedia>
        <HugeiconsIcon icon={typeIcon(asset.category)} strokeWidth={1.5} aria-hidden className="h-8 w-8 sm:h-12 sm:w-12" />
      </RecordMedia>
    );
  }
  const caption = asset.photoUrl ? "Added in the app" : pictureCaption(own!);
  return (
    <>
      <button type="button" aria-label={`Open the photo of ${asset.code}`} onClick={() => setOpen(true)} className="shrink-0 rounded-[12px]">
        <RecordMedia>
          {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
          <img src={url} alt="" onError={() => setBroken(true)} className="h-full w-full object-cover" />
        </RecordMedia>
      </button>
      <DashboardModal open={open} onClose={() => setOpen(false)} title={asset.code} widthClassName="max-w-3xl">
        {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
        <img src={url} alt={`${asset.code}, ${caption}`} className="mx-auto max-h-[70vh] w-auto max-w-full rounded-lg object-contain" />
        <p className="mt-3 text-center font-sans text-[13px] leading-5 text-[#A1A1AA]">{caption}</p>
      </DashboardModal>
    </>
  );
}

/** What this person may do to the asset as it is now. Everything but notes is managers only (the API refuses others). */
function allowedActions(asset: FleetAssetOverview, canManage: boolean): AssetAction[] {
  if (!canManage) return ["note"];
  const { key } = asset.status;
  const has = (reason: string) => asset.reasons.some((item) => item.key === reason);
  return [
    ...(asset.checkedOut ? (["checkin"] as const) : asset.checkoutOff || key === "RETIRED" ? [] : (["checkout"] as const)),
    ...(asset.caseId && (has("MISSING") || has("UNCONFIRMED")) ? (["found"] as const) : []),
    "cal",
    "note",
    ...(key === "OUT_OF_SERVICE" || key === "RETIRED" ? [] : (["oos"] as const)),
    ...(has("MISSING") ? [] : (["missing"] as const)),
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
  // Read after the page: the order needs every asset.
  const neighbors = useRecordData(asset.code, () => fleetApi.getAssetNeighbors(asset.code)).data;
  const codeParam = encodeURIComponent(asset.code);
  const { home, driver, checkedOut, lastInspection, calibrationDue, use, counts } = asset;
  const has = (reason: string) => asset.reasons.some((item) => item.key === reason);

  const go = (id: string, label: string, href: string): DashboardMenuItem => ({ id, label, onSelect: () => router.push(href) });
  const act = (id: AssetAction, label: string, destructive = false): DashboardMenuItem[] =>
    allowed.includes(id) ? [{ id, label, destructive, onSelect: () => onAction(id) }] : [];
  const truck = asset.truckPage ?? home?.href;
  const openRepair = asset.openRepairId ? go("open-repair", "Open repair request", `/fleet/repair-requests/${asset.openRepairId}`) : null;
  const newRepair = go("repair", "Create repair request", `/fleet/repair-requests/new?asset=${codeParam}`);
  const [found] = act("found", has("UNCONFIRMED") ? "Confirm location" : "Mark found");
  const [calibrate] = act("cal", "Record calibration");
  // One main button. Where check-out is off, it is the step that puts the asset back in use.
  const blocks = asset.reasons.filter((reason) => reason.effect === "block");
  const main: DashboardMenuItem | undefined = !canManage
    ? act("note", "Add note")[0]
    : checkedOut
      ? act("checkin", "Check in")[0]
      : asset.status.key === "RETIRED"
        ? undefined
        : !asset.checkoutOff
          ? act("checkout", "Check out")[0]
          : (found ?? openRepair ?? (blocks.length && blocks.every((reason) => reason.key === "CALIBRATION_FAILED") ? calibrate : newRepair));
  const menu = [
    ...(found ? [found] : []),
    ...(canManage ? [go("inspection", "Add inspection", `/fleet/inspections/new?asset=${codeParam}`), ...(calibrate ? [calibrate] : []), newRepair, ...act("note", "Add note")] : []),
    ...(openRepair ? [openRepair] : []),
    ...(has("MISSING") || has("UNCONFIRMED") ? [go("case", "Open its case", `/fleet/assets?tab=missing&q=${codeParam}`)] : []),
    ...(truck ? [go("truck", "View truck", truck)] : []),
    ...act("oos", "Mark out of service", true),
    ...act("missing", "Mark missing", true),
    ...act("retire", "Retire asset", true),
  ].filter((item) => item.id !== main?.id);
  const openNeighbor = (code: string) => router.push(`/fleet/assets/${encodeURIComponent(code)}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`);
  // Trucks have no name of their own in the register, only their category.
  const unnamed = asset.name === asset.category;
  const picture = asset.photoUrl ? "added in the app" : asset.pictures[0] ? pictureCaption(asset.pictures[0]) : null;
  const small = (text: React.ReactNode, className = "text-[#A1A1AA]") => <span className={`block text-[13px] leading-5 ${className}`}>{text}</span>;

  return (
    <RecordHeader
      title={unnamed ? asset.code : sentenceCase(asset.name)}
      code={[asset.category === asset.code ? "Equipment" : sentenceCase(asset.category), unnamed ? null : asset.code, asset.serial ? `S/N ${asset.serial}` : null].filter(Boolean).join(" · ")}
      media={<AssetPicture asset={asset} />}
      status={{ label: asset.status.label, variant: fleetBadgeTone(asset.status.tone) }}
      statusNote={picture ? <span>Photo: {picture}</span> : null}
      clientRecord={asset.imported ? "From the client's records; its details can be edited" : false}
      problem={mainProblem(asset)}
      neighbors={
        // Vehicles are not in the equipment list.
        neighbors?.position ? (
          <RecordNeighbors
            what="asset"
            position={neighbors.position}
            total={neighbors.total}
            onPrevious={neighbors.prev ? () => openNeighbor(neighbors.prev!) : null}
            onNext={neighbors.next ? () => openNeighbor(neighbors.next!) : null}
          />
        ) : null
      }
      facts={[
        { label: "Truck", value: home ? <RecordLink href={home.href}>{home.name}</RecordLink> : asset.truckPage ? <RecordLink href={asset.truckPage}>Open its truck page</RecordLink> : null },
        checkedOut
          ? {
              label: "Checked out to",
              value: (
                <>
                  {checkedOut.person ? <PersonLink person={checkedOut.person} /> : "Name not recorded"}
                  {small([checkedOut.since && `Since ${formatYardDate(checkedOut.since)}`, checkedOut.due && `due back ${formatYardDate(checkedOut.due)}`, checkedOut.reference].filter(Boolean).join(" · "))}
                </>
              ),
            }
          : { label: "Assigned to", value: driver ? <RecordLink href={`/hr/employees/${driver.id}`}>{personCase(driver.name)}</RecordLink> : null },
        {
          label: "Last inspected",
          value: lastInspection ? (
            <>
              <RecordLink href={`/fleet/inspections/${lastInspection.id}`}>{lastInspection.date ? formatYardDate(lastInspection.date) : "No date"}</RecordLink>
              {small(lastInspection.answer, lastInspection.state === "fail" ? "text-[#FF6467]" : undefined)}
            </>
          ) : null,
        },
        {
          label: "Last used on",
          value: use.lastJob ? (
            <>
              <RecordLink href={use.lastJob.href}>Job {use.lastJob.code}</RecordLink>
              {small([use.lastJob.date ? formatYardDate(use.lastJob.date) : null, use.lastJob.customer ? nameCase(use.lastJob.customer) : null].filter(Boolean).join(" · "))}
            </>
          ) : null,
        },
        {
          label: "Times used",
          value: counts.jobs ? (
            <>
              {counts.jobs.toLocaleString("en-US")} {counts.jobs === 1 ? "job" : "jobs"}
              {small(`${use.lastYear ? use.lastYear.toLocaleString("en-US") : "None"} in the last 12 months`)}
            </>
          ) : null,
        },
        {
          label: "Calibration due",
          value: calibrationDue ? (
            calibrationDue.date ? (
              <>
                {formatYardDate(calibrationDue.date)}
                {small(
                  `${calibrationDue.overdue ? "Overdue · " : ""}${calibrationDue.basis.startsWith("Due date worked out") ? "worked out, not on a form" : "from the record"}`,
                  calibrationDue.overdue ? "text-[#FFB900]" : undefined,
                )}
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
              {asset.truckPage ? null : <DashboardToolbarButton onClick={() => router.push(`/fleet/assets/${codeParam}/move`)}>Move</DashboardToolbarButton>}
            </>
          ) : null}
          {menu.length ? <RecordMenu items={menu} /> : null}
          {main ? (
            <DashboardToolbarButton variant="primary" onClick={main.onSelect}>
              {main.label}
            </DashboardToolbarButton>
          ) : null}
        </>
      }
    />
  );
}
