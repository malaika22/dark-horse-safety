"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton, nameCase, plainText, sentenceCase } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmPriceItemDetail } from "@/lib/crm-api";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordHeader, RecordLink, RecordMenu, RecordPanel, RecordRows, RelatedRow, money } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { differenceWords, itemWords, priceSince, usePriceItemActions } from "./price-item-panel";

/** One item of the price list: its prices, its NetSuite ID and the customers who pay their own price. */
export function PriceItemPage({ itemId }: { itemId: string }) {
  const router = useRouter();
  const canManage = useCanManage();
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const item = useRecordData(itemId, () =>
    crmApi.getPriceItem(itemId).catch((err: unknown) => {
      setError({ message: err instanceof Error ? err.message : "Could not load this item", missing: err instanceof ApiError && err.status === 404 });
      throw err;
    }),
  );
  const back = listBackHref("/crm/price-list");
  const history = useRecordData(`${itemId}|${item.data?.updatedAt ?? ""}`, () => crmApi.getPriceItemHistory(itemId));
  const actions = usePriceItemActions({
    onChanged: () => {
      item.reload();
      history.reload();
    },
    onArchived: () => router.push(back),
  });
  const words = item.data ? itemWords(item.data.name) : null;
  useSetHeaderBreadcrumb(`CRM / Price List / ${words?.name.replace(/\//g, " ") ?? "Item"}`);

  if (!item.data || !words) {
    const missing = Boolean(error?.missing);
    return (
      <OpsDetailStateGate
        loading={!item.error}
        skeleton={<RecordSkeleton what="the item" facts={5} />}
        error={item.error ? (missing ? "It may have been archived." : item.error) : undefined}
        errorTitle={missing ? "This item is not on the price list" : undefined}
        backHref={missing ? back : undefined}
        onRetry={missing ? undefined : item.reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }
  const row = item.data;
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <RecordHeader
        title={words.name}
        code={words.code ? `Price list item · ${words.code}` : "Price list item"}
        clientRecord={row.imported ? "From the client's records: its name stays, its price and NetSuite ID can be changed" : false}
        problem={
          row.difference
            ? { tone: "warning", text: `The price in NetSuite is ${money(row.netsuitePrice!)}, ${differenceWords(row.difference)} than the list price.` }
            : null
        }
        facts={[
          {
            label: "List price",
            value:
              row.listPrice == null ? (
                "No list price"
              ) : (
                <>
                  {money(row.listPrice)}
                  {row.unit ? ` per ${row.unit.toLowerCase()}` : ""}
                  <span className="block text-[13px] text-[#A1A1AA]">{priceSince(row)}</span>
                </>
              ),
          },
          { label: "Category", value: row.category ? sentenceCase(row.category) : "No category" },
          { label: "NetSuite ID", value: row.netsuiteId ?? "No NetSuite ID" },
          { label: "NetSuite price", value: row.netsuitePrice != null ? money(row.netsuitePrice) : row.netsuiteId ? "No price there" : null },
          { label: "Customers with their own price", value: row.customerCount || "None" },
        ]}
        actions={
          <>
            <RecordMenu items={actions.items(row).filter(({ id }) => id !== "edit")} />
            {canManage ? (
              <DashboardToolbarButton variant="primary" onClick={() => actions.edit(row)}>
                Edit item
              </DashboardToolbarButton>
            ) : null}
          </>
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <CustomerPrices item={row} />
        <div className="min-w-0 space-y-4">
          <Details item={row} />
          {history.data || history.error ? <HistoryTimeline history={history.error ? null : history.data} recorded={[]} onRetry={history.reload} /> : null}
        </div>
      </div>
      {actions.dialogs}
    </div>
  );
}

function CustomerPrices({ item }: { item: CrmPriceItemDetail }) {
  const { customerPrices } = item;
  return (
    <RecordPanel title={customerPrices.length ? `Customer prices · ${customerPrices.length}` : "Customer prices"} icon="chart">
      {customerPrices.length ? (
        <RecordRows
          items={customerPrices}
          getKey={(price) => price.id}
          render={(price) => (
            <RelatedRow
              title={<RecordLink href={`/crm/accounts/${price.customer.id}?tab=rules`}>{nameCase(price.customer.name)}</RecordLink>}
              meta={[
                price.effectiveFrom ? `From ${formatYardDate(price.effectiveFrom)}` : null,
                price.effectiveTo ? `Until ${formatYardDate(price.effectiveTo)}` : null,
                price.minimumCharge != null ? `At least ${money(Number(price.minimumCharge))}` : null,
                price.approvalStatus === "PENDING" ? "Waiting for approval" : price.status !== "ACTIVE" ? sentenceCase(price.status.replace(/_/g, " ")) : null,
                price.notes ? plainText(price.notes) : null,
              ]}
              trailing={
                <>
                  <RecordLink href={`/crm/pricing-rules/${price.id}/edit`}>{money(Number(price.rate))}</RecordLink>
                  {price.unit ? <span className="block text-[13px] text-[#A1A1AA]">per {price.unit.toLowerCase()}</span> : null}
                </>
              }
            />
          )}
        />
      ) : (
        <EmptyLine>{item.listPrice == null ? "No customer has a price of their own" : "Every customer pays the list price"}</EmptyLine>
      )}
    </RecordPanel>
  );
}

function Details({ item }: { item: CrmPriceItemDetail }) {
  return (
    <RecordPanel title="Details" icon="document">
      <Facts
        items={[
          { label: "Name on tickets", value: item.name },
          { label: "Price is per", value: item.unit ? sentenceCase(item.unit) : null },
          { label: "Price counts for", value: item.duration ? sentenceCase(item.duration) : null },
          {
            label: "Same item in NetSuite",
            value: item.sameNetsuiteItem.length
              ? item.sameNetsuiteItem.map((other) => (
                  <span key={other.id} className="block">
                    <RecordLink href={`/crm/price-list/${other.id}`}>{plainText(other.name)}</RecordLink>
                  </span>
                ))
              : null,
          },
          { label: "Last sent to NetSuite", value: item.lastSentAt ? `${formatYardDate(item.lastSentAt)}${item.lastResult ? `, ${sentenceCase(item.lastResult)}` : ""}` : null },
          { label: "NetSuite error", value: item.syncError },
          { label: "NetSuite note", value: item.syncNotes ? sentenceCase(item.syncNotes) : null },
          { label: "Added by", value: item.owner },
          { label: item.imported ? "Loaded from the client's files" : "Added", value: formatYardDate(item.createdAt) },
          { label: "Record codes", value: [item.itemCode, item.priceCode].filter(Boolean).join(", ") },
        ]}
      />
    </RecordPanel>
  );
}
