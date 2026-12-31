"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardBulkSelectBar, DashboardFilterChips, DashboardPagination, DashboardRowActionMenu, DashboardSearchInput, DashboardToolbarButton, cn, nameCase, personCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmContact } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import type { CrmSavedViewItem } from "@/lib/use-crm-saved-views";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { EmailLink, PhoneLink } from "@/features/records/contact-links";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { FigureRow } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";
import { ExportMenu, SavedViews } from "./list-tools";
import { count } from "./quote-parts";

/** The filters the figures on top set; pressing one replaces the other. */
const NO_FIGURE = { primary: "", hasPhone: "" };
/** Only from a saved view: by job title and by last activity. Shown as a chip to take off. */
const NO_SAVED = { role: "", from: "", to: "" };
const NO_FILTERS = { ...NO_FIGURE, ...NO_SAVED, customerId: "", rep: "", hasEmail: "" };
type Filters = typeof NO_FILTERS;
const FILTER_KEYS = Object.keys(NO_FILTERS) as (keyof Filters)[];
/** Filters, sort and page as they sit in the URL (?customerId=…&hasPhone=false&page=2). */
const URL_DEFAULTS = { ...NO_FILTERS, sort: "fullName", dir: "asc", page: "1", pageSize: "25" };

const SORTS = [
  { value: "fullName.asc", label: "Name, A to Z" },
  { value: "fullName.desc", label: "Name, Z to A" },
  { value: "customer.asc", label: "Customer, A to Z" },
];

const view = (id: string, label: string, filters: Partial<Filters>): CrmSavedViewItem => ({ id, label, builtin: true, payload: { filters, query: "" } });
const PRESETS = [
  view("__preset_all_contacts", "All contacts", {}),
  view("__preset_primary_only", "Main contacts", { primary: "true" }),
  view("__preset_missing_phone", "No phone number", { hasPhone: "false" }),
  view("__preset_missing_email", "No email address", { hasEmail: "false" }),
];

/** A saved view from before the filters moved: other names, and yes or no in place of a value. */
function filtersFromView(saved: Record<string, unknown>, missingEmail: unknown): Filters {
  const known: Record<string, unknown> = {
    ...saved,
    customerId: saved.customerId ?? saved.customer,
    primary: saved.primary ?? saved.isPrimary,
    rep: saved.rep ?? saved.assignedRep,
    hasEmail: missingEmail || saved.missingEmail ? "false" : saved.hasEmail,
    from: saved.from ?? saved.lastActivityFrom,
    to: saved.to ?? saved.lastActivityTo,
  };
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, known[key] === true ? "true" : typeof known[key] === "string" ? known[key] : ""])) as Filters;
}

const quiet = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";

const COLUMNS: RecordColumn<CrmContact>[] = [
  {
    id: "customer",
    header: "Customer",
    cell: ({ primaryCustomer, customers }) => {
      const more = (customers ?? []).filter((link) => link.customer && link.customer.id !== primaryCustomer?.id).length;
      return primaryCustomer ? (
        <>
          <RecordLink href={`/crm/accounts/${primaryCustomer.id}`} className={plainLink}>
            {nameCase(primaryCustomer.name)}
          </RecordLink>
          {more ? <span className={cn("block", quiet)}>and {count(more, "more customer")}</span> : null}
        </>
      ) : (
        <span className={quiet}>No customer</span>
      );
    },
  },
  {
    id: "phone",
    header: "Phone",
    className: "w-[170px]",
    cell: ({ mobile, officePhone }) => (mobile || officePhone ? <PhoneLink phone={mobile || officePhone} /> : <span className={quiet}>No phone</span>),
  },
  { id: "email", header: "Email", cell: ({ email }) => (email ? <EmailLink email={email} /> : <span className={quiet}>No email</span>) },
  { id: "area", header: "Area", className: "w-[180px]", cell: ({ locationLabel }) => (locationLabel ? nameCase(locationLabel) : null) },
];

export function ContactsPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <ContactList /> : LOADING;
}

const LOADING = <ListSkeleton what="contacts" look="records" tiles={3} filters={7} cols={6} />;

function ContactList() {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<Filters>) => setUrl({ ...patch, page: "1" });

  const asked = {
    q: q || undefined,
    customerId: url.customerId || undefined,
    assignedRepId: url.rep || undefined,
    isPrimary: url.primary || undefined,
    hasPhone: url.hasPhone || undefined,
    hasEmail: url.hasEmail || undefined,
    roleTitle: url.role || undefined,
    lastActivityFrom: url.from || undefined,
    lastActivityTo: url.to || undefined,
  };
  const sorted = { ...asked, sort: url.sort, direction: url.dir === "desc" ? ("desc" as const) : ("asc" as const) };
  const list = useRecordData(JSON.stringify([sorted, page, pageSize]), () => crmApi.listContacts({ ...sorted, page, pageSize }));
  const figures = useRecordData(JSON.stringify(asked), () => crmApi.contactFilters(asked));
  const reload = () => {
    list.reload();
    figures.reload();
  };

  if (!list.data || !figures.data) {
    const error = list.error ?? figures.error;
    return (
      <OpsDetailStateGate loading={!error} skeleton={LOADING} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items: rows, total } = list.data;
  const { all, choices } = figures.data;
  const filtered = Object.values(asked).some(Boolean);
  const clear = () => {
    setQuery("");
    filter(NO_FILTERS);
  };

  const change = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toastSuccess(done);
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  };
  const archive = async (ids: string[]) => {
    const ok = await askConfirm({
      title: ids.length === 1 ? "Archive contact" : "Archive contacts",
      description: `Archive ${count(ids.length, "contact")}? They leave every list in the app.`,
      confirmLabel: "Archive",
      destructive: true,
    });
    if (ok) await change(() => crmApi.bulkArchiveContacts(ids), `${count(ids.length, "contact")} archived`);
  };

  const rowMenu = (contact: CrmContact) => {
    const customerId = contact.primaryCustomerId;
    const phone = contact.mobile || contact.officePhone;
    const link = `contactId=${contact.id}${customerId ? `&customerId=${customerId}` : ""}`;
    return [
      { id: "open", label: "Open contact", onSelect: () => router.push(`/crm/contacts/${contact.id}`) },
      { id: "edit", label: "Edit", onSelect: () => router.push(`/crm/contacts/${contact.id}/edit`) },
      ...(phone ? [{ id: "call", label: "Call", onSelect: () => window.location.assign(`tel:${phone}`) }] : []),
      ...(contact.email ? [{ id: "email", label: "Email", onSelect: () => window.location.assign(`mailto:${contact.email}`) }] : []),
      { id: "quote", label: "New quote", onSelect: () => router.push(`/crm/quotes/new?${link}`) },
      { id: "log", label: "Log activity", onSelect: () => router.push(`/crm/sales/new?${link}`) },
      ...(customerId && !contact.isPrimary ? [{ id: "main", label: "Set as main contact", onSelect: () => void change(() => crmApi.setContactPrimary(contact.id, customerId), "Main contact set") }] : []),
      ...(canManage && !contact.imported ? [{ id: "archive", label: "Archive", destructive: true, onSelect: () => void archive([contact.id]) }] : []),
    ];
  };

  const columns: RecordColumn<CrmContact>[] = [
    {
      id: "contact",
      header: "Contact",
      cell: (contact) => (
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            aria-label={`Select ${contact.fullName}`}
            checked={selectedIds.includes(contact.id)}
            onChange={(event) => setSelectedIds((ids) => (event.target.checked ? [...ids, contact.id] : ids.filter((id) => id !== contact.id)))}
            className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#E4E4E7]"
          />
          <div className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <RecordLink href={`/crm/contacts/${contact.id}`} className="font-[510]">
                {personCase(contact.fullName)}
              </RecordLink>
              {contact.isPrimary ? <DashboardBadge>Main contact</DashboardBadge> : null}
              {contact.doNotContact ? <DashboardBadge variant="warning">Do not contact</DashboardBadge> : null}
              {contact.status === "ACTIVE" ? null : <DashboardBadge>{contact.status === "INACTIVE" ? "Inactive" : "Needs review"}</DashboardBadge>}
            </span>
            <span className={cn("block", quiet)}>{contact.code}</span>
          </div>
        </div>
      ),
    },
    ...COLUMNS,
  ];

  const n = (key: "isPrimary" | "hasPhone", value: string) => choices[key].find((choice) => choice.value === value)?.n ?? 0;
  const figure = (label: string, value: number, about: string, patch: Partial<typeof NO_FIGURE>) => {
    const on = url.primary === (patch.primary ?? "") && url.hasPhone === (patch.hasPhone ?? "");
    return { label, value: value.toLocaleString("en-US"), about, on, onPick: () => filter({ ...NO_FIGURE, ...(on ? {} : patch) }) };
  };
  const chips = [
    url.role ? { id: "role", label: `Job title: ${url.role}`, reset: { role: "" } } : null,
    url.from || url.to ? { id: "activity", label: `Last activity: ${url.from || "any"} to ${url.to || "any"}`, reset: { from: "", to: "" } } : null,
  ].flatMap((chip) => chip ?? []);
  // Every selected row has to be on this page to know that none came from the client's files.
  const selected = selectedIds.map((id) => rows.find((row) => row.id === id));
  const yesNo = (key: "hasEmail" | "hasPhone", yes: string, no: string) => choices[key].map((choice) => ({ ...choice, label: choice.value === "true" ? yes : no }));

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <FigureRow
        figures={[
          figure("All contacts", all, "People at your customers", {}),
          { kind: "star", ...figure("Main contacts", n("isPrimary", "true"), "The first person to call", { primary: "true" }) },
          { kind: "phone", tone: "act", ...figure("No phone number", n("hasPhone", "false"), "Nothing to call them on", { hasPhone: "false" }) },
        ]}
      />

      {selectedIds.length ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <>
              {canManage && selected.every((row) => row && !row.imported) ? (
                <DashboardToolbarButton className="!border-[#4B212B] !bg-[#3D1F1F] !text-[#FFBBCA]" onClick={() => void archive(selectedIds)}>
                  Archive
                </DashboardToolbarButton>
              ) : null}
              {canManage && selected.some((row) => row && row.status !== "ACTIVE") ? (
                <DashboardToolbarButton onClick={() => void change(() => Promise.all(selectedIds.map((id) => crmApi.updateContact(id, { status: "ACTIVE" }))), "Set as active")}>Set as active</DashboardToolbarButton>
              ) : null}
              <ExportMenu every="Export every contact" load={crmApi.exportContacts} list={sorted} selected={selectedIds} />
              <DashboardToolbarButton onClick={() => setSelectedIds([])}>Clear selection</DashboardToolbarButton>
            </>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <DashboardSearchInput
            containerClassName="w-full flex-none sm:w-[280px]"
            aria-label="Search name, customer, phone or email"
            placeholder="Search name, customer, phone or email"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (page !== 1) setUrl({ page: "1" });
            }}
          />
          <FilterChoice label="Customer" all="All customers" value={url.customerId} choices={choices.customerId} words={nameCase} onChange={(customerId) => filter({ customerId })} />
          <FilterChoice
            label="Account owner"
            all="All account owners"
            value={url.rep}
            choices={choices.assignedRepId}
            words={(name) => (name === "unassigned" ? "No account owner" : personCase(name))}
            onChange={(rep) => filter({ rep })}
          />
          <FilterChoice label="Email" all="With or without email" value={url.hasEmail} choices={yesNo("hasEmail", "Has an email address", "No email address")} words={(words) => words} onChange={(hasEmail) => filter({ hasEmail })} />
          <FilterChoice
            label="Phone"
            all="With or without phone"
            value={url.hasPhone}
            choices={yesNo("hasPhone", "Has a phone number", "No phone number")}
            words={(words) => words}
            onChange={(hasPhone) => filter({ hasPhone })}
          />
          <RecordSelect
            label="Sort"
            value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "fullName.asc"}
            onChange={(next) => {
              const [sort, dir] = next.split(".");
              setUrl({ sort, dir, page: "1" });
            }}
            options={SORTS}
          />
          <ExportMenu every="Export every contact" load={crmApi.exportContacts} list={sorted} />
          <SavedViews
            entity="CONTACTS"
            presets={PRESETS}
            current={{ filters: Object.fromEntries(FILTER_KEYS.map((key) => [key, url[key]])), sortField: url.sort, sortDirection: url.dir, query }}
            onApply={({ filters, missingEmail, sortField, sortDirection, query: saved }) => {
              setUrl({
                ...filtersFromView((filters ?? {}) as Record<string, unknown>, missingEmail),
                ...(typeof sortField === "string" ? { sort: sortField } : {}),
                ...(sortDirection === "asc" || sortDirection === "desc" ? { dir: sortDirection } : {}),
                page: "1",
              });
              if (typeof saved === "string") setQuery(saved);
            }}
          />
        </div>
      )}

      {chips.length ? <DashboardFilterChips chips={chips} onRemove={(id) => filter(chips.find((chip) => chip.id === id)?.reset ?? {})} onClearAll={() => filter(NO_SAVED)} /> : null}

      {filtered ? (
        <div className="flex flex-wrap items-center gap-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          <span>{count(total, "contact")}</span>
          <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton>
        </div>
      ) : null}

      {rows.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Contacts"
              className="sm:min-w-[920px]"
              columns={columns}
              rows={rows}
              getKey={(contact) => contact.id}
              rowHref={(contact) => `/crm/contacts/${contact.id}`}
              menu={(contact) => <DashboardRowActionMenu items={rowMenu(contact)} />}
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
      ) : total ? (
        <DashboardToolbarButton onClick={() => setUrl({ page: "1" })}>Nothing on this page. Go to the first page</DashboardToolbarButton>
      ) : (
        <CrmListEmptyState
          query={q}
          filtersActive={FILTER_KEYS.some((key) => url[key])}
          emptyDescription="Create your first contact to get started."
          createLabel="+ New Contact"
          createHref="/crm/contacts/new"
          onClearFilters={() => filter(NO_FILTERS)}
          onClearSearch={() => setQuery("")}
        />
      )}
      {dialogs}
    </div>
  );
}
