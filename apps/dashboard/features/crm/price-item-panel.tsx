"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardDrawer, DashboardSelectField, DashboardTextField, DashboardToolbarButton, plainText, sentenceCase, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { crmApi, type CrmPriceItem, type CrmPriceItemBody } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useRecordData } from "@/features/records/record-list";
import { money } from "@/features/records/record-parts";
import { splitItem } from "@/features/records/ticket-lines";
import { useCrmDialogs } from "./use-crm-dialogs";

/** `code`: the item code the client writes before some names, "300-0002". */
export function itemWords(item: string) {
  const { code, name } = splitItem(item);
  return { code, name: plainText(name) };
}

/** "From the 2023 price list", or since when the price set in the app counts. */
export function priceSince({ priceFrom, priceSince: since }: CrmPriceItem) {
  const [, year] = /^(\d{4}) LIST PRICE$/i.exec(priceFrom ?? "") ?? [];
  if (year) return `From ${year}`;
  return priceFrom ? sentenceCase(priceFrom) : since ? `Set ${formatYardDate(since)}` : null;
}

/** "$20.00 higher": NetSuite's price beside the list price. */
export const differenceWords = (difference: number) => `${money(Math.abs(difference))} ${difference > 0 ? "higher" : "lower"}`;

const UNITS = ["HOUR", "DAY", "MILE", "JOB", "UNIT", "RUN"];
const NO_CATEGORY = "NONE";

type Draft = { name: string; category: string; listPrice: string; unit: string; netsuiteId: string };

const draftOf = (item: CrmPriceItem | null): Draft => ({
  name: item?.name ?? "",
  category: item?.category ?? "",
  listPrice: item?.listPrice != null ? item.listPrice.toFixed(2) : "",
  unit: item?.unit ?? "",
  netsuiteId: item?.netsuiteId ?? "",
});

/** Adds an item, or changes one: name, price, unit, category and NetSuite ID in one place. */
export function PriceItemPanel({ item, onClose, onSaved }: { /** Null: a new item. */ item: CrmPriceItem | null; onClose: () => void; onSaved: () => void }) {
  const [first] = React.useState(() => draftOf(item));
  const [draft, setDraft] = React.useState(first);
  const [busy, setBusy] = React.useState(false);
  const categories = useRecordData("categories", () => crmApi.listPriceList({ page: 1, pageSize: 1 }));
  const set = (key: keyof Draft) => (event: { target: { value: string } }) => setDraft((prev) => ({ ...prev, [key]: event.target.value }));

  const typed = draft.listPrice.replace(/[$,\s]/g, "");
  const priceError = typed && !/^\d+(\.\d{1,2})?$/.test(typed) ? "Enter an amount, like 95.00" : !typed && first.listPrice ? "A list price can be changed, not taken off" : undefined;
  const unitError = draft.unit && draft.unit !== first.unit && !typed ? "Enter a list price first: the unit belongs to it" : undefined;
  const complete = Boolean(draft.name.trim()) && !priceError && !unitError;

  async function save() {
    // Only what was changed, so a unit read from the name is not saved as if somebody had picked it.
    const changed = (key: keyof Draft) => draft[key].trim() !== first[key];
    const body: CrmPriceItemBody = {
      ...(changed("name") ? { name: draft.name.trim() } : {}),
      ...(changed("category") ? { category: draft.category || null } : {}),
      ...(typed && changed("listPrice") ? { listPrice: Number(typed) } : {}),
      ...(changed("unit") ? { unit: draft.unit || null } : {}),
      ...(changed("netsuiteId") ? { netsuiteId: draft.netsuiteId.trim() || null } : {}),
    };
    setBusy(true);
    try {
      await (item ? crmApi.updatePriceItem(item.id, body) : crmApi.createPriceItem(body));
      toastSuccess(item ? "Item saved" : "Item added");
      onSaved();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardDrawer
      open
      onClose={onClose}
      title={item ? "Edit item" : "Add an item"}
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !complete} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </DashboardToolbarButton>
        </div>
      }
    >
      <div className="space-y-4">
        <DashboardTextField
          label="Item"
          value={draft.name}
          disabled={item?.imported}
          hint={item?.imported ? "This name is on the client's tickets, so it can't be changed." : null}
          onChange={set("name")}
        />
        <DashboardTextField label="List price ($)" inputMode="decimal" value={draft.listPrice} error={priceError} placeholder="No list price" onChange={set("listPrice")} />
        <DashboardSelectField
          label="Price is per"
          value={draft.unit}
          error={unitError}
          options={[{ value: "", label: "Not given" }, ...[...new Set([...UNITS, ...(first.unit ? [first.unit] : [])])].map((unit) => ({ value: unit, label: sentenceCase(unit) }))]}
          onChange={set("unit")}
        />
        <DashboardSelectField
          label="Category"
          value={draft.category}
          loading={!categories.data}
          options={[
            { value: "", label: "No category" },
            ...[...new Set([...(categories.data?.figures.categories ?? []).map((one) => one.value).filter((one) => one !== NO_CATEGORY), ...(first.category ? [first.category] : [])])].map((one) => ({
              value: one,
              label: sentenceCase(one),
            })),
          ]}
          onChange={set("category")}
        />
        <DashboardTextField
          label="NetSuite ID"
          value={draft.netsuiteId}
          placeholder="No NetSuite ID"
          hint="The number NetSuite gives the item. It is kept in this app only; nothing is sent to NetSuite."
          onChange={set("netsuiteId")}
        />
      </div>
    </DashboardDrawer>
  );
}

/** What can be done with an item, the same on the list and on its page. */
export function usePriceItemActions({ onChanged, onArchived = onChanged }: { onChanged: () => void; onArchived?: () => void }) {
  const router = useRouter();
  const canManage = useCanManage();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [editing, setEditing] = React.useState<CrmPriceItem | null>(null);

  const run = async (question: Parameters<typeof askConfirm>[0], action: () => Promise<unknown>, done: string, after: () => void) => {
    if (!(await askConfirm(question))) return;
    try {
      await action();
      toastSuccess(done);
      after();
    } catch (err) {
      toastApiError(err);
    }
  };
  const items = (item: CrmPriceItem): DashboardMenuItem[] => {
    const { name } = itemWords(item.name);
    return [
      ...(canManage ? [{ id: "edit", label: "Edit item", onSelect: () => setEditing(item) }] : []),
      ...(canManage && item.netsuitePrice != null && item.compared !== "SAME" && item.netsuitePrice >= 0
        ? [
            {
              id: "use-netsuite",
              label: "Use the NetSuite price",
              onSelect: () =>
                void run(
                  {
                    title: "Use the NetSuite price?",
                    description: `The list price of ${name} becomes ${money(item.netsuitePrice!)}${item.listPrice == null ? "" : ` instead of ${money(item.listPrice)}`}. Customers with their own price keep it.`,
                    confirmLabel: "Use it",
                  },
                  () => crmApi.updatePriceItem(item.id, { useNetsuitePrice: true }),
                  "List price changed",
                  onChanged,
                ),
            },
          ]
        : []),
      { id: "customer-price", label: "Add customer price", onSelect: () => router.push(`/crm/pricing-rules/new?serviceItem=${encodeURIComponent(item.name)}`) },
      ...(canManage && !item.imported
        ? [
            {
              id: "archive",
              label: "Archive item",
              destructive: true,
              onSelect: () =>
                void run(
                  { title: "Archive item", description: `Take ${name} off the price list? Its record and history are kept.`, confirmLabel: "Archive", destructive: true },
                  () => crmApi.archivePriceItem(item.id),
                  "Item archived",
                  onArchived,
                ),
            },
          ]
        : []),
    ];
  };
  return {
    items,
    edit: setEditing,
    dialogs: (
      <>
        {editing ? (
          <PriceItemPanel
            item={editing}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              onChanged();
            }}
          />
        ) : null}
        {dialogs}
      </>
    ),
  };
}
