"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDateRange,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardModal,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardTextField,
  DashboardToolbarButton,
  cn,
  personCase,
  sentenceCase,
  type DashboardBadgeVariant,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import { fleetApi, type UnaccountedAsset } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { dueWords, formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { ListSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FigureRow, type Figure } from "@/features/records/figures";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { downloadCsv, everyPage } from "./fleet-ui";
import { assetHref } from "./truck-tabs";

const FILTERS = { status: "", truck: "", person: "", from: "", to: "" };
const URL_DEFAULTS = { ...FILTERS, sort: "oldest", page: "1", size: "25" };
const SORTS = [
  { value: "oldest", label: "Missing longest first" },
  { value: "newest", label: "Newest first" },
  { value: "truck", label: "Truck" },
];

/** The steps a case can be at, as the list filters them. Without one the list holds everything not found yet. */
const STEPS: Record<string, { label: string; badge: DashboardBadgeVariant; figure: Pick<Figure, "kind" | "about" | "tone"> }> = {
  UNCONFIRMED: { label: "Not confirmed", badge: "warning", figure: { kind: "waiting", about: "Not on its truck's last inventory. Nobody reported it missing", tone: "act" } },
  OPEN: { label: "Reported missing", badge: "warning", figure: { kind: "problem", about: "Somebody said it is gone", tone: "act" } },
  CHARGE_PENDING: { label: "Charge recorded", badge: "neutral", figure: { kind: "money", about: "Charged to a person before this page changed" } },
  WRITTEN_OFF: { label: "Written off", badge: "neutral", figure: { kind: "archived", about: "Nobody looks for it any more" } },
  RECOVERED: { label: "Found", badge: "success", figure: { kind: "done", about: "Found or confirmed", tone: "good" } },
};
const stepOf = (row: UnaccountedAsset) => (row.unconfirmed ? "UNCONFIRMED" : ["LOCATING", "OVERDUE"].includes(row.status) ? "OPEN" : row.status);
const badgeOf = (row: UnaccountedAsset) => STEPS[stepOf(row)] ?? { label: sentenceCase(row.statusLabel), badge: "neutral" as const };

const quiet = "text-[#A1A1AA]";
const count = (n: number) => n.toLocaleString("en-US");
/** "1 year 3 months", from the day it was last seen or reported. */
const gone = (row: UnaccountedAsset) => (row.status === "RECOVERED" ? null : dueWords(row.markedDay).replace(" overdue", "").replace("Due today", "Since today"));
const since = (row: UnaccountedAsset) => `${row.unconfirmed ? "Last seen" : "Reported"} ${formatYardDate(row.markedDay)}`;

const COLUMNS: RecordColumn<UnaccountedAsset>[] = [
  {
    id: "item",
    header: "Item",
    cell: (row) => (
      <>
        {sentenceCase(row.assetLabel)}
        <span className={cn("block font-normal", quiet)}>{row.assetCode}</span>
      </>
    ),
  },
  { id: "truck", header: "Last seen on", className: "w-[130px]", cell: (row) => (row.lastTruck ? <RecordLink href={row.truckHref}>{row.lastTruck}</RecordLink> : <span className={quiet}>Not written down</span>) },
  { id: "person", header: "Seen by", className: "w-[170px]", cell: (row) => (row.lastSeenBy ? <RecordLink href={row.personHref}>{personCase(row.lastSeenBy)}</RecordLink> : <span className={quiet}>Not written down</span>) },
  {
    id: "gone",
    header: "Missing for",
    className: "w-[190px]",
    cell: (row) => (
      <>
        {gone(row)}
        <span className={cn("block", quiet)}>{since(row)}</span>
      </>
    ),
  },
  { id: "status", header: "Status", className: "w-[150px]", cell: (row) => <DashboardBadge variant={badgeOf(row).badge}>{badgeOf(row).label}</DashboardBadge> },
];

const LOADING = <ListSkeleton what="the missing assets" look="bare" records tiles={2} filters={4} cols={COLUMNS.length + 1} />;

/** Assets, "Missing or not confirmed": where each item was last seen, and what was done about it until it is found or written off. */
export function MissingEquipment({ onChanged }: { onChanged: () => void }) {
  const router = useRouter();
  // The API refuses anyone else.
  const canManage = useCanManage();
  const { askConfirm, askPrompt, dialogs } = useCrmDialogs();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [opened, setOpened] = React.useState<UnaccountedAsset | null>(null);
  const [reporting, setReporting] = React.useState(false);

  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.size) || 25;
  const status = url.status === "ALL" || STEPS[url.status] ? url.status : "";
  const sort = SORTS.some(({ value }) => value === url.sort) ? url.sort : URL_DEFAULTS.sort;
  const asked = { q, status, truck: url.truck, person: url.person, from: url.from, to: url.to };
  const narrowed = Object.values(asked).some(Boolean);
  const list = useRecordData(JSON.stringify([asked, sort, page, pageSize]), () => fleetApi.listUnaccounted({ ...asked, sort, page, pageSize }));
  const refresh = () => {
    setOpened(null);
    list.reload();
    onChanged();
  };
  const filter = (patch: Partial<typeof FILTERS>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };

  if (!list.data) {
    return (
      <OpsDetailStateGate loading={!list.error} skeleton={LOADING} error={list.error ?? undefined} onRetry={list.reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total, choices } = list.data;
  const n = (value: string) => choices.status.find((choice) => choice.value === value)?.n ?? 0;

  async function run(action: () => Promise<unknown>, message: string) {
    try {
      await action();
      toastSuccess(message);
      refresh();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function writeOff(row: UnaccountedAsset) {
    const reason = await askPrompt({ title: `Write off ${row.assetCode}`, label: "Why is nobody looking for it any more?", confirmLabel: "Write off" });
    if (reason?.trim()) await run(() => fleetApi.writeOffUnaccounted(row.id, reason.trim()), `${row.assetCode} written off`);
  }

  async function foundAfterAll(row: UnaccountedAsset) {
    const yes = await askConfirm({ title: `Was ${row.assetCode} found?`, description: "This closes the case. Its truck stays as it is: move the asset if it is somewhere else.", confirmLabel: "Mark found" });
    if (yes) await run(() => fleetApi.markRecovered(row.id), `${row.assetCode} marked found`);
  }

  function actions(row: UnaccountedAsset): DashboardMenuItem[] {
    const step = stepOf(row);
    const asset = assetHref(row.assetCode);
    return [
      // Both ask on which truck or in which yard it is.
      ...(canManage && step === "UNCONFIRMED" ? [{ id: "found", label: "Confirm where it is", onSelect: () => router.push(`${asset}?action=found`) }] : []),
      ...(canManage && step === "OPEN" ? [{ id: "found", label: "Mark found", onSelect: () => router.push(`${asset}?action=found`) }] : []),
      ...(canManage && (step === "WRITTEN_OFF" || step === "CHARGE_PENDING") ? [{ id: "found", label: "Mark found after all", onSelect: () => void foundAfterAll(row) }] : []),
      { id: "history", label: "See its case", onSelect: () => setOpened(row) },
      { id: "open", label: "Open asset", onSelect: () => router.push(asset) },
      ...(canManage && step === "UNCONFIRMED" ? [{ id: "missing", label: "Report missing", destructive: true, onSelect: () => router.push(`${asset}?action=missing`) }] : []),
      ...(canManage && (step === "OPEN" || step === "CHARGE_PENDING") ? [{ id: "write", label: "Write off", destructive: true, onSelect: () => void writeOff(row) }] : []),
    ];
  }

  const exportAll = () =>
    everyPage((next) => fleetApi.listUnaccounted({ ...asked, sort, page: next, pageSize: 100 })).then(
      (rows) =>
        downloadCsv(
          "missing-equipment.csv",
          ["Item", "Code", "Last seen on", "Seen by", "Since", "Missing for", "Status", "Last step"],
          rows.map((row) => [sentenceCase(row.assetLabel), row.assetCode, row.lastTruck, row.lastSeenBy && personCase(row.lastSeenBy), row.markedDay, gone(row), badgeOf(row).label, row.history.at(-1)?.entry]),
        ),
      toastApiError,
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FigureRow
          figures={[
            { label: "Not found yet", value: count(n("NOT_RECOVERED")), on: !status, onPick: () => filter({ status: "" }) },
            ...Object.entries(STEPS).map(([value, { label, figure }]) => {
              const on = status === value;
              return n(value) || on ? { ...figure, label, value: count(n(value)), on, onPick: () => filter({ status: on ? "" : value }) } : null;
            }),
          ]}
        />
        {canManage ? <DashboardToolbarButton variant="primary" onClick={() => setReporting(true)}>Report missing</DashboardToolbarButton> : null}
      </div>

      {n("UNCONFIRMED") && status !== "UNCONFIRMED" ? (
        <p className={cn("max-w-[80ch] font-sans text-[13px] leading-5", quiet)}>Not confirmed: it was not on its truck&apos;s last inventory, so nobody knows for sure where it is. Reported missing: a person said so.</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[260px]"
          aria-label="Search item, code, truck or person"
          placeholder="Search item, code, truck or person"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Truck" all="Any truck" value={url.truck} choices={choices.truck} words={(name) => name} onChange={(truck) => filter({ truck })} />
        <FilterChoice label="Seen by" all="Seen by anyone" value={url.person} choices={choices.person} words={personCase} onChange={(person) => filter({ person })} />
        <DashboardDateRange className="h-8" label="Last seen or reported" from={url.from} to={url.to} onChange={(range) => filter(range)} />
        <RecordSelect label="Sort" value={sort} onChange={(next) => setUrl({ sort: next, page: "1" })} options={SORTS} />
        {narrowed ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
        <DashboardExportMenu items={[{ id: "csv", label: `Export these ${count(total)} items (CSV)`, onSelect: () => void exportAll() }]} />
      </div>

      {total && !items.length ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : items.length ? (
        <>
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 transition-opacity sm:px-2 sm:pt-2", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Missing or not confirmed"
              className="sm:min-w-[860px]"
              columns={COLUMNS}
              rows={items}
              getKey={(row) => row.id}
              rowHref={(row) => assetHref(row.assetCode)}
              onRow={setOpened}
              menu={(row) => <DashboardRowActionMenu items={actions(row)} />}
            />
          </div>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ size: String(size), page: "1" })}
          />
        </>
      ) : narrowed ? (
        <RecordEmpty title="No item matches" why={q ? `Nothing found for “${q}” with these filters.` : "No item matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
      ) : (
        <RecordEmpty title="Nothing is missing" why="Every asset was on its truck's last inventory, and nobody reported one missing." />
      )}

      <DashboardDrawer
        open={Boolean(opened)}
        onClose={() => setOpened(null)}
        title={opened?.assetCode ?? ""}
        footer={
          opened ? (
            <div className="flex flex-wrap justify-end gap-2">
              {actions(opened)
                .filter(({ id }) => id !== "history")
                .map((item) => (
                  <DashboardToolbarButton key={item.id} onClick={item.onSelect}>{item.label}</DashboardToolbarButton>
                ))}
            </div>
          ) : null
        }
      >
        {opened ? <Case row={opened} /> : null}
      </DashboardDrawer>
      {reporting ? (
        <ReportDialog
          onClose={() => setReporting(false)}
          onDone={() => {
            setReporting(false);
            refresh();
          }}
        />
      ) : null}
      {dialogs}
    </div>
  );
}

function Case({ row }: { row: UnaccountedAsset }) {
  const { label, badge } = badgeOf(row);
  return (
    <div className="space-y-5 font-sans text-[14px] leading-5 text-[#E4E4E7]">
      <p className="text-[16px] font-[510] leading-6">{sentenceCase(row.assetLabel)}</p>
      <Facts
        items={[
          { label: "Status", value: <DashboardBadge variant={badge}>{label}</DashboardBadge> },
          { label: row.unconfirmed ? "Last seen" : "Reported", value: formatYardDate(row.markedDay) },
          { label: "Last seen on", value: row.lastTruck && <RecordLink href={row.truckHref}>{row.lastTruck}</RecordLink> },
          { label: "Seen by", value: row.lastSeenBy && <RecordLink href={row.personHref}>{personCase(row.lastSeenBy)}</RecordLink> },
          { label: "Last held by", value: row.lastHolder && personCase(row.lastHolder) },
          { label: "Charge recorded", value: row.chargeReason && sentenceCase(row.chargeReason) },
        ]}
      />
      {row.unconfirmed ? <p className={quiet}>It was not on its truck&apos;s last inventory, so nobody knows for sure where it is. Nobody reported it missing.</p> : null}
      <section>
        <h3 className="mb-2 text-[14px] font-[510]">What happened</h3>
        {row.history.length ? (
          <ol className="space-y-3">
            {row.history.map((item, index) => (
              <li key={`${item.at}-${index}`}>
                {sentenceCase(item.entry)}
                <span className={cn("block text-[13px]", quiet)}>{formatYardDateTime(item.at)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <EmptyLine>Nothing was written down yet</EmptyLine>
        )}
      </section>
    </div>
  );
}

function ReportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form, setForm] = React.useState({ assetCode: "", assetLabel: "", lastTruck: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value }) });

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await fleetApi.reportMissing({ assetCode: form.assetCode.trim(), assetLabel: form.assetLabel.trim() || undefined, lastTruck: form.lastTruck.trim() || undefined });
      toastSuccess(`${form.assetCode.trim().toUpperCase()} reported missing`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work");
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title="Report missing"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !form.assetCode.trim()} onClick={() => void save()}>Report missing</DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        <DashboardTextField label="Asset code" placeholder="DHS-2311" {...field("assetCode")} />
        <DashboardTextField label="Name" hint="Leave empty to use the name in the asset list" {...field("assetLabel")} />
        <DashboardTextField label="Last seen on" hint="Leave empty to use the truck in the asset list" {...field("lastTruck")} />
        {error ? <p role="alert" className="font-sans text-[13px] leading-5 text-[#FF6467]">{error}</p> : null}
      </div>
    </DashboardModal>
  );
}
