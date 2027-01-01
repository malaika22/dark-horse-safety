"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardModal,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
  sentenceCase,
  type DashboardBadgeVariant,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetCustomerOwned } from "@/lib/fleet-api";
import { assetUrl } from "@/lib/api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { dueWords, formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { LinesSkeleton, ListSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FigureRow, type Figure } from "@/features/records/figures";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { Facts, RecordEmpty, RecordLink, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { DateField } from "./fleet-form";
import { downloadCsv, everyPage } from "./fleet-ui";

const FILTERS = { status: "", customerId: "", result: "", year: "", form: "" };
const URL_DEFAULTS = { ...FILTERS, sort: "customer", page: "1", pageSize: "25" };
const SORTS = [
  { value: "customer", label: "By customer" },
  { value: "lastInspection", label: "Longest since a check" },
  { value: "nextDueAt", label: "Next due first" },
];

const STATUS: Record<string, { label: string; badge: DashboardBadgeVariant; figure: Pick<Figure, "kind" | "about" | "tone"> }> = {
  OVERDUE: { label: "Overdue", badge: "warning", figure: { kind: "date", about: "More than a year since the last check", tone: "act" } },
  EXPIRING: { label: "Due soon", badge: "operations", figure: { kind: "waiting", about: "Due in the next 30 days" } },
  NEEDS_REVIEW: { label: "Needs review", badge: "warning", figure: { kind: "problem", about: "Failed its last check, or has no next date", tone: "act" } },
  CURRENT: { label: "Current", badge: "success", figure: { kind: "done", about: "Checked within the year", tone: "good" } },
  OUT_OF_SERVICE: { label: "Out of service", badge: "neutral", figure: { kind: "stopped", about: "Not in use" } },
};

const quiet = "text-[#A1A1AA]";
const count = (n: number) => n.toLocaleString("en-US");
const isOut = (row: FleetCustomerOwned) => row.operationalStatus === "OUT OF SERVICE";
const statusOf = (row: FleetCustomerOwned) => STATUS[isOut(row) ? "OUT_OF_SERVICE" : row.status] ?? { label: sentenceCase(row.statusLabel), badge: "neutral" as const };
/** The client's forms name a device by its serial number only. */
const nameOf = (row: FleetCustomerOwned) => (row.clientRecord && row.serial ? row.serial : sentenceCase(row.description));
const customerHref = (row: FleetCustomerOwned) => row.customerId && `/crm/accounts/${row.customerId}`;
const resultOf = (result: string | null) => (!result ? null : /FAIL/i.test(result) ? "Failed" : /^PASS$/i.test(result) ? "Passed" : sentenceCase(result));
const day = (value?: string | null) => value?.slice(0, 10) ?? "";

const COLUMNS: RecordColumn<FleetCustomerOwned>[] = [
  {
    id: "device",
    header: "Device",
    cell: (row) => (
      <>
        {nameOf(row)}
        <span className={cn("block font-normal", quiet)}>{[row.code, row.clientRecord || !row.serial ? "" : row.serial].filter(Boolean).join(" · ")}</span>
      </>
    ),
  },
  { id: "status", header: "Status", className: "w-[120px]", cell: (row) => <DashboardBadge variant={statusOf(row).badge}>{statusOf(row).label}</DashboardBadge> },
  { id: "customer", header: "Customer", className: "w-[170px]", cell: (row) => (row.customerName ? <RecordLink href={customerHref(row)}>{nameCase(row.customerName)}</RecordLink> : <span className={quiet}>Not written down</span>) },
  // Some of the client's forms have only a "0" as the site.
  { id: "site", header: "Site", className: "w-[150px]", cell: (row) => (row.wellSite && row.wellSite !== "0" ? <RecordLink href={row.locationId && `/crm/locations/${row.locationId}`}>{nameCase(row.wellSite)}</RecordLink> : <span className={quiet}>Not written down</span>) },
  {
    id: "checked",
    header: "Last check",
    className: "w-[120px]",
    cell: (row) => (
      <>
        {row.lastInspectionAt ? formatYardDate(day(row.lastInspectionAt)) : <span className={quiet}>Never</span>}
        {row.lastInspectionResult ? <span className={cn("block", resultOf(row.lastInspectionResult) === "Failed" ? "text-[#FF6467]" : quiet)}>{resultOf(row.lastInspectionResult)}</span> : null}
      </>
    ),
  },
  {
    id: "due",
    header: "Next due",
    className: "w-[140px]",
    cell: (row) =>
      row.nextDueAt ? (
        <>
          {formatYardDate(day(row.nextDueAt))}
          <span className={cn("block", quiet)}>{dueWords(day(row.nextDueAt))}</span>
        </>
      ) : (
        <span className={quiet}>No date</span>
      ),
  },
  { id: "form", header: "Form", className: "w-[150px]", cell: (row) => (row.formHref ? <RecordLink href={row.formHref}>{sentenceCase(row.formName || "Open the form")}</RecordLink> : <span className={quiet}>Entered in the office</span>) },
];

const LOADING = <ListSkeleton what="customers' equipment" look="records" heading tiles={5} filters={6} cols={COLUMNS.length + 1} />;

/** Fleet, Customers' equipment: devices that customers own and Dark Horse checks. */
export function CustomerOwnedEquipmentPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <DeviceList /> : LOADING;
}

function DeviceList() {
  const router = useRouter();
  const canManage = useCanManage();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [opened, setOpened] = React.useState<FleetCustomerOwned | null>(null);
  const [checking, setChecking] = React.useState<FleetCustomerOwned | null>(null);

  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const sort = SORTS.some(({ value }) => value === url.sort) ? url.sort : URL_DEFAULTS.sort;
  const status = STATUS[url.status] ? url.status : "";
  const asked = { q, status, customerId: url.customerId, result: url.result, year: url.year, form: url.form };
  const narrowed = Object.values(asked).some(Boolean);
  const list = useRecordData(JSON.stringify([asked, sort, page, pageSize]), () => fleetApi.listCustomerOwned({ ...asked, sort, direction: "asc", page, pageSize }));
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
  // Out of service is counted beside the due status, not instead of it.
  const everyStatus = choices.status.reduce((sum, choice) => (choice.value === "OUT_OF_SERVICE" ? sum : sum + choice.n), 0);

  async function takeOut(row: FleetCustomerOwned) {
    const yes = await askConfirm({
      title: `Is ${nameOf(row)} out of service?`,
      description: "It stays in the list as out of service. Edit puts it back in service.",
      confirmLabel: "Out of service",
      destructive: true,
    });
    if (!yes) return;
    try {
      await fleetApi.markCustomerOwnedOutOfService(row.id);
      toastSuccess(`${nameOf(row)} is out of service`);
      setOpened(null);
      list.reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  function actions(row: FleetCustomerOwned): DashboardMenuItem[] {
    return [
      ...(canManage ? [{ id: "check", label: "Add a check", onSelect: () => setChecking(row) }] : []),
      { id: "open", label: "See its checks", onSelect: () => setOpened(row) },
      ...(row.formHref ? [{ id: "form", label: "Open the form", onSelect: () => router.push(row.formHref!) }] : []),
      ...(canManage ? [{ id: "edit", label: "Edit", onSelect: () => router.push(`/fleet/customer-owned-equipment/${row.id}/edit`) }] : []),
      ...(canManage && !isOut(row) ? [{ id: "out", label: "Out of service", destructive: true, onSelect: () => void takeOut(row) }] : []),
    ];
  }

  const exportAll = () =>
    everyPage((next) => fleetApi.listCustomerOwned({ ...asked, sort, direction: "asc", page: Number(next), pageSize: 100 })).then(
      (rows) =>
        downloadCsv(
          "customers-equipment.csv",
          ["Code", "Device", "Serial", "Customer", "Site", "Last check", "Result", "Next due", "Status", "Form", "Form number"],
          rows.map((row) => [row.code, nameOf(row), row.serial, nameCase(row.customerName), nameCase(row.wellSite), day(row.lastInspectionAt), resultOf(row.lastInspectionResult), day(row.nextDueAt), statusOf(row).label, sentenceCase(row.formName ?? ""), row.submissionNumber]),
        ),
      toastApiError,
    );

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Customers&apos; equipment</h1>
          <p className={cn("mt-1 max-w-[80ch] font-sans text-[13px] leading-5", quiet)}>
            Devices that customers own and we check. The next date is one year after the last check, unless another day was given.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DashboardExportMenu items={[{ id: "csv", label: `Export these ${count(total)} devices (CSV)`, onSelect: () => void exportAll() }]} />
          {canManage ? <DashboardToolbarButton variant="primary" onClick={() => router.push("/fleet/customer-owned-equipment/new")}>Add device</DashboardToolbarButton> : null}
        </div>
      </div>

      <FigureRow
        figures={[
          { label: "All devices", value: count(everyStatus), on: !status, onPick: () => filter({ status: "" }) },
          ...Object.entries(STATUS).map(([value, { label, figure }]) => {
            const on = status === value;
            return n(value) || on ? { ...figure, label, value: count(n(value)), on, onPick: () => filter({ status: on ? "" : value }) } : null;
          }),
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[260px]"
          aria-label="Search serial, customer, site or form number"
          placeholder="Search serial, customer, site or form number"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Customer" all="All customers" value={url.customerId} choices={choices.customer} words={nameCase} onChange={(customerId) => filter({ customerId })} />
        <FilterChoice label="Result" all="Any result" value={url.result} choices={choices.result} words={(name) => (name === "PASS" ? "Passed" : name === "FAIL" ? "Failed" : "No result")} onChange={(result) => filter({ result })} />
        <FilterChoice label="Year checked" all="Checked any year" value={url.year} choices={[...choices.year].reverse()} words={(year) => (year === "NONE" ? "Never checked" : `Checked in ${year}`)} onChange={(year) => filter({ year })} />
        <FilterChoice label="Form" all="Any form" value={url.form} choices={choices.form} words={(name) => (name === "NONE" ? "No form" : sentenceCase(name))} onChange={(form) => filter({ form })} />
        <RecordSelect label="Sort" value={sort} onChange={(next) => setUrl({ sort: next, page: "1" })} options={SORTS} />
        {narrowed ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
      </div>

      {total && !items.length ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : items.length ? (
        <>
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 transition-opacity sm:px-2 sm:pt-2", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Customers' equipment"
              className="sm:min-w-[1180px]"
              columns={COLUMNS}
              rows={items}
              getKey={(row) => row.id}
              rowHref={(row) => `/fleet/customer-owned-equipment?q=${encodeURIComponent(row.code)}`}
              onRow={setOpened}
              menu={(row) => <DashboardRowActionMenu items={actions(row)} />}
            />
          </div>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      ) : narrowed ? (
        <RecordEmpty title="No device matches" why={q ? `Nothing found for “${q}” with these filters.` : "No device matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
      ) : (
        <RecordEmpty title="No customers' equipment yet" action={canManage ? { label: "Add device", href: "/fleet/customer-owned-equipment/new" } : undefined} />
      )}

      <DashboardDrawer
        open={Boolean(opened)}
        onClose={() => setOpened(null)}
        title={opened ? nameOf(opened) : ""}
        footer={
          opened ? (
            <div className="flex flex-wrap justify-end gap-2">
              {actions(opened)
                .filter(({ id }) => id !== "open" && id !== "form")
                .map((item) => (
                  <DashboardToolbarButton key={item.id} variant={item.id === "check" ? "primary" : undefined} onClick={item.onSelect}>{item.label}</DashboardToolbarButton>
                ))}
            </div>
          ) : null
        }
      >
        {opened ? <Device id={opened.id} /> : null}
      </DashboardDrawer>
      {checking ? (
        <NewCheck
          row={checking}
          onClose={() => setChecking(null)}
          onDone={() => {
            setChecking(null);
            setOpened(null);
            list.reload();
          }}
        />
      ) : null}
      {dialogs}
    </div>
  );
}

/** Whose it is, and every check of it, newest first. */
function Device({ id }: { id: string }) {
  const { data: row, error, reload } = useRecordData(id, () => fleetApi.getCustomerOwned(id));
  if (!row) {
    return (
      <OpsDetailStateGate loading={!error} skeleton={<LinesSkeleton what="the device" lines={8} />} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const typedOwner = row.formCustomerName && row.formCustomerName.toUpperCase() !== row.customerName.toUpperCase() ? nameCase(row.formCustomerName) : null;
  return (
    <div className="space-y-5 font-sans text-[14px] leading-5 text-[#E4E4E7]">
      <Facts
        items={[
          { label: "Status", value: <DashboardBadge variant={statusOf(row).badge}>{statusOf(row).label}</DashboardBadge> },
          { label: "Code", value: row.code },
          { label: "Serial number", value: row.serial },
          { label: "Make or model", value: row.model && sentenceCase(row.model) },
          { label: "Customer", value: row.customerName && <RecordLink href={customerHref(row)}>{nameCase(row.customerName)}</RecordLink> },
          { label: "Customer, as the form says", value: typedOwner },
          { label: "Site", value: row.wellSite && <RecordLink href={row.locationId && `/crm/locations/${row.locationId}`}>{nameCase(row.wellSite)}</RecordLink> },
          { label: "Next due", value: row.nextDueAt && `${formatYardDate(day(row.nextDueAt))} (${dueWords(day(row.nextDueAt)).toLowerCase()})` },
          { label: "Picture", value: row.photoUrl && <a className="hover:text-white" href={assetUrl(row.photoUrl)} target="_blank" rel="noreferrer">Open the picture</a> },
          { label: "Notes", value: row.notes },
        ]}
      />
      <section>
        <h3 className="mb-2 text-[14px] font-[510]">Its checks</h3>
        <RecordRows
          items={row.checks ?? []}
          getKey={(check) => check.id}
          render={(check) => (
            <RelatedRow
              title={check.lastInspectionAt ? formatYardDate(day(check.lastInspectionAt)) : "No date"}
              meta={[
                check.formHref ? <RecordLink key="form" href={check.formHref}>Form {check.submissionNumber}</RecordLink> : "Entered in the office",
                check.checkedBy ? personCase(check.checkedBy) : null,
                check.id === row.id ? null : check.notes || null,
              ]}
              trailing={resultOf(check.lastInspectionResult) ? <DashboardBadge variant={resultOf(check.lastInspectionResult) === "Failed" ? "error" : "success"}>{resultOf(check.lastInspectionResult)}</DashboardBadge> : null}
            />
          )}
        />
      </section>
    </div>
  );
}

/** A check is always a new record: the older ones, and what the client's forms say, stay as they are. */
function NewCheck({ row, onClose, onDone }: { row: FleetCustomerOwned; onClose: () => void; onDone: () => void }) {
  const today = yardTodayYmd();
  const [form, setForm] = React.useState({ date: today, result: "", nextDue: "", location: row.wellSite, notes: "" });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [key]: event.target.value }),
  });

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await fleetApi.addCustomerDeviceCheck(row.id, {
        date: form.date,
        result: form.result as "PASS" | "FAIL",
        nextDue: form.nextDue || undefined,
        location: form.location === row.wellSite ? undefined : form.location.trim(),
        notes: form.notes.trim() || undefined,
      });
      toastSuccess("Check added");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The check could not be saved");
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={`Add a check of ${nameOf(row)}`}
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !form.date || !form.result} onClick={() => void save()}>Add check</DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        <p className={cn("font-sans text-[13px] leading-5", quiet)}>This is saved as a new check. Older checks stay as they are.</p>
        <DateField label="Checked on *" value={form.date} max={today} onChange={(date) => setForm({ ...form, date })} />
        <DashboardSelectField label="Result *" placeholder="Choose" options={[{ value: "PASS", label: "Passed" }, { value: "FAIL", label: "Failed" }]} {...field("result")} />
        <DateField label="Next due" hint="Leave empty for one year later" value={form.nextDue} onChange={(nextDue) => setForm({ ...form, nextDue })} />
        <DashboardTextField label="Site" {...field("location")} />
        <DashboardTextAreaField label="Notes" rows={3} {...field("notes")} />
        {error ? <p role="alert" className="font-sans text-[13px] leading-5 text-[#FF6467]">{error}</p> : null}
      </div>
    </DashboardModal>
  );
}
