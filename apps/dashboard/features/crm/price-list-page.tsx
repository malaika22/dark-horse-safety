"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardExportMenu, DashboardPagination, DashboardRowActionMenu, DashboardSearchInput, DashboardToolbarButton, cn, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx, type CrmPriceItem } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { openListTab, pushUrl, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FilterChip, FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { RecordTabs } from "@/features/records/record-tabs";
import { FigureRow } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";
import { PriceItemPanel, differenceWords, itemWords, priceSince, usePriceItemActions } from "./price-item-panel";
import { PricingRulesPage } from "./pricing-rules-page";
import { useCrmDialogs } from "./use-crm-dialogs";

export const CUSTOMER_PRICES = "customer-prices";

/** The filters the figures on top set; pressing one replaces the others. */
const NO_FIGURE = { price: "", netsuite: "", compare: "" };
const FILTERS = { ...NO_FIGURE, category: "" };
const URL_DEFAULTS = { ...FILTERS, sort: "name", dir: "asc", page: "1", pageSize: "25" };

const SORTS = [
  { value: "name.asc", label: "Item, A to Z" },
  { value: "name.desc", label: "Item, Z to A" },
  { value: "listPrice.desc", label: "Highest list price first" },
  { value: "listPrice.asc", label: "Lowest list price first" },
  { value: "difference.desc", label: "Biggest difference first" },
  { value: "customers.desc", label: "Most customer prices first" },
  { value: "category.asc", label: "Category, A to Z" },
  { value: "code.asc", label: "Item code" },
];

const count = (n: number) => n.toLocaleString("en-US");
const quiet = "text-[#A1A1AA]";
const act = "text-[#FFB900]";

const COLUMNS: RecordColumn<CrmPriceItem>[] = [
  {
    id: "item",
    header: "Item",
    cell: (row) => {
      const { code, name } = itemWords(row.name);
      return (
        <>
          <RecordLink href={`/crm/price-list/${row.id}`} className="font-[510]">{name}</RecordLink>
          {code ? <span className={cn("block", quiet)}>{code}</span> : null}
        </>
      );
    },
  },
  { id: "category", header: "Category", className: "w-[170px]", cell: (row) => (row.category ? sentenceCase(row.category) : <span className={quiet}>No category</span>) },
  { id: "unit", header: "Price is per", className: "w-[90px]", cell: (row) => (row.unit ? sentenceCase(row.unit) : null) },
  {
    id: "listPrice",
    header: "List price",
    align: "right", strong: true,
    className: "w-[120px]",
    cell: (row) =>
      row.listPrice == null ? (
        <span className={quiet}>No list price</span>
      ) : (
        <>
          {money(row.listPrice)}
          <span className={cn("block", quiet)}>{priceSince(row)}</span>
        </>
      ),
  },
  { id: "netsuiteId", header: "NetSuite ID", align: "right", className: "w-[110px]", cell: (row) => row.netsuiteId ?? <span className={quiet}>No NetSuite ID</span> },
  {
    id: "netsuitePrice",
    header: "NetSuite price",
    align: "right",
    className: "w-[130px]",
    cell: (row) =>
      row.netsuitePrice == null ? (
        row.netsuiteId ? <span className={quiet}>No price there</span> : null
      ) : (
        <>
          {money(row.netsuitePrice)}
          {row.difference == null ? null : row.difference ? (
            <span className={cn("block", act)}>{differenceWords(row.difference)}</span>
          ) : (
            <span className={cn("block", quiet)}>Same</span>
          )}
        </>
      ),
  },
  {
    id: "customers",
    header: "Customer prices",
    align: "right",
    className: "w-[120px]",
    cell: (row) => (row.customerCount ? `${count(row.customerCount)} ${row.customerCount === 1 ? "customer" : "customers"}` : null),
  },
];

/** CRM → Price List: every item with its price, and the customers who pay their own. */
export function PriceListPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <PriceListTabs /> : <ListSkeleton {...SHAPE} look="records" tabs={2} />;
}

const SHAPE = { what: "the price list", records: true, tiles: 6, filters: 4, cols: 7 };

function PriceListTabs() {
  const tab = useUrlValue("tab");
  // The whole lists, whatever the filters under the tabs.
  const items = useRecordData("items", () => crmApi.listPriceList({ page: 1, pageSize: 1 }));
  const prices = useRecordData("prices", () => crmApi.listPricingRules({ page: 1, pageSize: 1 }));
  const recount = React.useCallback(() => {
    items.reload();
    prices.reload();
    // Both only bump a counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <RecordTabs
        label="Price list"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "items", label: "All items", count: items.data?.total, render: () => <ItemList onChanged={recount} /> },
          { id: CUSTOMER_PRICES, label: "Customer prices", count: prices.data?.total, render: () => <PricingRulesPage onChanged={recount} /> },
        ]}
      />
    </div>
  );
}

function ItemList({ onChanged }: { onChanged: () => void }) {
  const canManage = useCanManage();
  const { askConfirm, dialogs } = useCrmDialogs();
  const adding = useUrlValue("item") === "new";
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [busy, setBusy] = React.useState(false);

  const asked = {
    ...Object.fromEntries(Object.keys(FILTERS).flatMap((key) => (url[key as keyof typeof FILTERS] ? [[key, url[key as keyof typeof FILTERS]]] : []))),
    ...(q ? { q } : {}),
    sort: url.sort,
    direction: url.dir === "desc" ? ("desc" as const) : ("asc" as const),
  };
  const filtered = Boolean(q || Object.keys(FILTERS).some((key) => url[key as keyof typeof FILTERS]));
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const list = useRecordData(JSON.stringify([asked, page, pageSize]), () => crmApi.listPriceList({ ...asked, page, pageSize }));
  const refresh = () => {
    list.reload();
    onChanged();
  };
  const actions = usePriceItemActions({ onChanged: refresh });
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof FILTERS>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };

  async function exportList(format: "csv" | "xlsx" | "pdf") {
    try {
      const { csv, xlsx, pdf, filename } = (await crmApi.exportPriceList({ ...asked, format })).data;
      if (csv) downloadCsv(csv, filename);
      else if (xlsx) downloadXlsx(xlsx, filename);
      else if (pdf) downloadPdf(pdf, filename);
      toastSuccess("Export downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function matchByName() {
    setBusy(true);
    try {
      const { matched } = (await crmApi.autoMatchPriceList(true)).data;
      if (!matched) {
        toastSuccess("No item without a NetSuite ID has the same name as one NetSuite item");
        return;
      }
      const ok = await askConfirm({
        title: `Fill in ${count(matched)} NetSuite ID${matched === 1 ? "" : "s"}?`,
        description: `${matched === 1 ? "One item has" : `${count(matched)} items have`} no NetSuite ID, and the same name as exactly one item in the NetSuite export. Only this app changes; nothing is sent to NetSuite.`,
        confirmLabel: "Fill in",
      });
      if (!ok) return;
      const done = (await crmApi.autoMatchPriceList()).data.matched;
      toastSuccess(`${count(done)} NetSuite ID${done === 1 ? "" : "s"} filled in`);
      refresh();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!list.data) {
    return (
      <OpsDetailStateGate loading={!list.error} skeleton={<ListSkeleton {...SHAPE} look="bare" />} error={list.error ?? undefined} onRetry={list.reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total, figures } = list.data;
  const isOn = (patch: Partial<typeof NO_FIGURE>) => Object.entries({ ...NO_FIGURE, ...patch }).every(([key, value]) => url[key as keyof typeof NO_FIGURE] === value);
  const figure = (label: string, n: number, about: string, patch: Partial<typeof NO_FIGURE>) => {
    const on = isOn(patch);
    return { label, value: count(n), about, on, onPick: () => filter({ ...NO_FIGURE, ...(on ? {} : patch) }) };
  };
  const chip = (label: string, n: number, patch: Partial<typeof NO_FIGURE>) =>
    n || isOn(patch) ? (
      <FilterChip on={isOn(patch)} onClick={() => filter({ ...NO_FIGURE, ...(isOn(patch) ? {} : patch) })}>
        {label} ({count(n)})
      </FilterChip>
    ) : null;

  return (
    <div className="space-y-4">
      <p className="max-w-3xl font-sans text-[13px] leading-5 text-[#A1A1AA]">
        This app is not connected to NetSuite. The NetSuite IDs and prices come from the NetSuite export on file, and a change made here is not sent to NetSuite.
      </p>

      <FigureRow
        figures={[
          figure("All items", figures.all, "On the price list", {}),
          { kind: "price", ...figure("Has a list price", figures.withPrice, "The standard price", { price: "set" }) },
          { kind: "problem", tone: "act", ...figure("No list price", figures.noPrice, "Price still to be set", { price: "none" }) },
          { kind: "done", ...figure("Has a NetSuite ID", figures.withNetsuite, "Known in NetSuite", { netsuite: "yes" }) },
          { kind: "stopped", ...figure("No NetSuite ID", figures.noNetsuite, "Not tied to NetSuite", { netsuite: "no" }) },
          { kind: "money", ...figure("Price differs", figures.differs, "From the NetSuite price", { compare: "differs" }) },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[280px]"
          aria-label="Search item, code or NetSuite ID"
          placeholder="Search item, code or NetSuite ID"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Category" all="All categories" value={url.category} choices={figures.categories} words={(name) => (name === "NONE" ? "No category" : sentenceCase(name))} onChange={(category) => filter({ category })} />
        <RecordSelect
          label="Sort"
          value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "name.asc"}
          onChange={(next) => {
            const [sort, dir] = next.split(".");
            setUrl({ sort, dir, page: "1" });
          }}
          options={SORTS}
        />
        {chip("Same price as NetSuite", figures.same, { compare: "same" })}
        {chip("In NetSuite without a price", figures.noNetsuitePrice, { compare: "none" })}
        {filtered ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {canManage ? (
            <DashboardToolbarButton disabled={busy} onClick={() => void matchByName()}>
              {busy ? "Checking…" : "Find NetSuite IDs by name"}
            </DashboardToolbarButton>
          ) : null}
          <DashboardExportMenu
            items={(["csv", "xlsx", "pdf"] as const).map((format) => ({
              id: format,
              label: `Export ${count(total)} ${total === 1 ? "item" : "items"} (${{ csv: "CSV", xlsx: "Excel", pdf: "PDF" }[format]})`,
              onSelect: () => void exportList(format),
            }))}
          />
        </div>
      </div>

      {total && !items.length ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : items.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Price list"
              className="sm:min-w-[1000px]"
              columns={COLUMNS}
              rows={items}
              getKey={(row) => row.id}
              rowHref={(row) => `/crm/price-list/${row.id}`}
              menu={(row) => <OpenMenu row={row} items={actions.items(row)} />}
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
      ) : filtered ? (
        <RecordEmpty title="No item matches" why={q ? `Nothing found for “${q}” with these filters.` : "No item matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
      ) : (
        <RecordEmpty title="No items yet" later="Everything you sell, with its price, shows here." action={canManage && { label: "Add an item", onClick: () => pushUrl({ item: "new" }) }} />
      )}

      {adding && canManage ? (
        <PriceItemPanel
          item={null}
          onClose={() => pushUrl({ item: "" })}
          onSaved={() => {
            pushUrl({ item: "" });
            refresh();
          }}
        />
      ) : null}
      {actions.dialogs}
      {dialogs}
    </div>
  );
}

function OpenMenu({ row, items }: { row: CrmPriceItem; items: ReturnType<ReturnType<typeof usePriceItemActions>["items"]> }) {
  const router = useRouter();
  return <DashboardRowActionMenu items={[{ id: "open", label: "Open item", onSelect: () => router.push(`/crm/price-list/${row.id}`) }, ...items]} />;
}
