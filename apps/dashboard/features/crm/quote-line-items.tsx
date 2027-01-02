"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardToolbarButton, cn, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { toastApiError, toastInfo } from "@/lib/toast";
import { RecordMenu, RecordPanel, money } from "@/features/records/record-parts";
import { CrmPickModal } from "./crm-action-modals";
import { MUTED, quoteTotals, splitItem, type QuoteLine, type QuoteRates } from "./quote-parts";

const UNITS = { HOUR: ["hour", "hours"], DAY: ["day", "days"], MILE: ["mile", "miles"] } as const;

function quantity(line: QuoteLine) {
  if (line.quantityTyped === false) return <span className="text-[#A1A1AA]">Not given</span>;
  const n = Number(line.quantity);
  return `${n.toLocaleString("en-US")}${line.unit ? ` ${UNITS[line.unit][n === 1 ? 0 : 1]}` : ""}`;
}

function ItemsTable({ lines }: { lines: QuoteLine[] }) {
  return (
    // On a phone each line stacks: the item, then quantity, rate and amount under it.
    <table className="clear-table relative w-full font-sans text-[14px] leading-5">
      <thead className="sr-only sm:not-sr-only">
        <tr className="text-[12px] uppercase">
          <th scope="col" className="rounded-l-md px-3 py-2 text-left">Item</th>
          <th scope="col" className="px-4 py-2 text-right">Quantity</th>
          <th scope="col" className="px-4 py-2 text-right">Rate</th>
          <th scope="col" className="rounded-r-md py-2 pl-4 pr-3 text-right">Amount</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => {
          const { code, name } = splitItem(line.item);
          const byRate = Math.round(Number(line.quantity) * Number(line.rate) * 100) / 100;
          const differs = line.quantityTyped !== false && line.priceTyped !== false && Math.abs(byRate - Number(line.amount)) > 0.009;
          const cell = "text-[13px] text-[#A1A1AA] sm:whitespace-nowrap sm:px-4 sm:py-3 sm:text-right sm:text-[14px] sm:text-[#E4E4E7] tabular-nums";
          return (
            <tr key={line.id} className="flex flex-wrap items-baseline gap-x-2 py-3 align-top sm:table-row">
              <td data-strong className="w-full [overflow-wrap:anywhere] sm:w-auto sm:py-3 sm:pl-3 sm:pr-4">
                {name}
                {code ? <span className="ml-2 whitespace-nowrap text-[12px] text-[#A1A1AA]">{code}</span> : null}
                {line.note ? <p className={cn("mt-1 whitespace-pre-line", MUTED)}>{line.note}</p> : null}
                {differs ? <p className={cn("mt-1", MUTED)}>Amount as written on the quote; quantity times rate is {money(byRate)}.</p> : null}
              </td>
              <td className={cell}>{quantity(line)}</td>
              <td className={cell}>
                {line.priceTyped === false ? (
                  "Not given"
                ) : (
                  <>
                    <span aria-hidden className="sm:hidden">× </span>
                    {money(Number(line.rate))}
                  </>
                )}
              </td>
              <td data-strong className="ml-auto whitespace-nowrap text-right tabular-nums sm:py-3 sm:pl-4 sm:pr-3">{money(Number(line.amount))}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Totals({ amount, lines, rates }: { amount: string | number; lines: QuoteLine[]; rates: QuoteRates }) {
  const { items, discount, other, tax, total } = quoteTotals(amount, lines, rates);
  const parts = [
    discount ? { label: `Discount (${rates.discount}%)`, value: -discount } : null,
    other ? { label: other > 0 ? "Other charges in the total" : "Taken off the total", value: other } : null,
    tax ? { label: `Tax (${+(rates.tax * 100).toFixed(3)}%)`, value: tax } : null,
  ].filter((p) => p !== null);
  return (
    <div className="mt-1 flex justify-end border-t-[0.5px] border-[#27272A] pt-3 font-sans">
      <dl className="w-full space-y-1.5 text-[14px] leading-5 tabular-nums sm:w-auto sm:min-w-[260px]">
        {parts.length ? (
          <div className="flex justify-between gap-8 text-[#A1A1AA]">
            <dt>Items</dt>
            <dd>{money(items)}</dd>
          </div>
        ) : null}
        {parts.map(({ label, value }) => (
          <div key={label} className="flex justify-between gap-8 text-[#A1A1AA]">
            <dt>{label}</dt>
            <dd>{money(value)}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-8 text-[#E4E4E7]">
          <dt>Total</dt>
          <dd className="text-[18px] font-[590] leading-6">{money(total)}</dd>
        </div>
        {other ? <p className="max-w-[34ch] text-[13px] text-[#A1A1AA]">The quote&apos;s own total is not the sum of its items. The quote&apos;s total is kept.</p> : null}
      </dl>
    </div>
  );
}

export type EditedLine = { item: string; quantity: number; rate: number };
type Draft = { key: number; item: string; quantity: string; rate: string };
let nextKey = 0;
const draftOf = (item: string, qty: string | number, rate: string | number): Draft => ({ key: ++nextKey, item, quantity: String(Number(qty)), rate: String(Number(rate)) });
const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));
const problem = (line: Draft) =>
  !line.item.trim() ? "Name the item" : !isNumber(line.quantity) || Number(line.quantity) <= 0 ? "Quantity must be above 0" : !isNumber(line.rate) ? "Rate must be a number" : null;

const input = "h-9 w-full min-w-0 rounded-md border-[0.5px] border-[#3F3F46] bg-[#18181B] px-2.5 font-sans text-[14px] text-[#E4E4E7] outline-none focus:border-[#A1A1AA]";
const iconButton = "inline-flex h-9 w-7 items-center justify-center rounded-md text-[15px] text-[#A1A1AA] hover:bg-[#27272A] hover:text-[#E4E4E7] disabled:cursor-not-allowed disabled:opacity-30";

type Template = { value: string; label: string; hint?: string; lines: Draft[] };

/** Items as input boxes. Nothing is saved until "Save items", then once, as one new version of the quote. */
function ItemsEditor({ quoteId, customerId, lines, onSave, onClose }: { quoteId: string; customerId?: string; lines: QuoteLine[]; onSave: (lines: EditedLine[]) => Promise<boolean>; onClose: () => void }) {
  const [draft, setDraft] = React.useState<Draft[]>(() => lines.map((l) => draftOf(l.item, l.quantity, l.rate)));
  const [saving, setSaving] = React.useState(false);
  const [checked, setChecked] = React.useState(false);
  const [templates, setTemplates] = React.useState<Template[] | null>(null);
  const [quotes, setQuotes] = React.useState<{ value: string; label: string; hint?: string }[] | null>(null);

  const change = (key: number, part: Partial<Draft>) => setDraft((all) => all.map((l) => (l.key === key ? { ...l, ...part } : l)));
  const add = (more: Draft[]) => setDraft((all) => [...all, ...more]);
  const move = (index: number, by: -1 | 1) =>
    setDraft((all) => {
      const next = [...all];
      [next[index], next[index + by]] = [next[index + by]!, next[index]!];
      return next;
    });

  /** The customer's agreed prices; undefined after telling why there are none. */
  const customerPrices = async () => {
    if (!customerId) return void toastInfo("No customer on this quote");
    try {
      const res = await crmApi.listPricingRules({ customerId, pageSize: 100, status: "ACTIVE" });
      const rules = (res.data.items ?? []).filter((r) => (r.approvalStatus ?? "").toUpperCase() === "APPROVED");
      if (!rules.length) return void toastInfo("No active prices for this customer");
      return rules.map((r) => ({ id: r.id, line: draftOf(r.serviceItem, 1, Number(r.rate) || 0) }));
    } catch (err) {
      return void toastApiError(err);
    }
  };
  const pickPrice = async () => {
    const prices = await customerPrices();
    if (prices) setTemplates(prices.map(({ id, line }) => ({ value: id, label: line.item, hint: money(Number(line.rate)), lines: [line] })));
  };
  const pickQuote = async () => {
    if (!customerId) return toastInfo("No customer on this quote");
    try {
      const res = await crmApi.listQuotes({ customerId, pageSize: 25 });
      const others = (res.data.items ?? []).filter((q) => q.id !== quoteId);
      if (!others.length) return toastInfo("No other quotes for this customer");
      setQuotes(others.map((q) => ({ value: q.id, label: q.quoteNumber, hint: money(Number(q.amount)) })));
    } catch (err) {
      toastApiError(err);
    }
  };
  const copyFrom = async (id: string) => {
    try {
      const { data } = await crmApi.getQuote(id);
      if (!data.lineItems?.length) return toastInfo("That quote has no items");
      add(data.lineItems.map((l) => draftOf(l.item, l.quantity, l.rate)));
    } catch (err) {
      toastApiError(err);
    }
  };
  const save = async () => {
    setChecked(true);
    if (draft.some(problem)) return;
    setSaving(true);
    const saved = await onSave(draft.map((l) => ({ item: l.item.trim(), quantity: Number(l.quantity), rate: Number(l.rate) })));
    setSaving(false);
    if (saved) onClose();
  };
  const sum = draft.reduce((total, l) => total + (problem(l) ? 0 : Number(l.quantity) * Number(l.rate)), 0);

  return (
    <div className="font-sans">
      <ul className="divide-y-[0.5px] divide-[#27272A]">
        {draft.map((line, index) => {
          const wrong = checked ? problem(line) : null;
          return (
            <li key={line.key} className="grid grid-cols-2 items-end gap-2 py-3 first:pt-0 sm:grid-cols-[minmax(0,1fr)_72px_84px_92px_auto]">
              <label className="col-span-2 min-w-0 sm:col-span-1">
                <span className="mb-1 block text-[12px] uppercase text-[#A1A1AA]">Item</span>
                <input className={input} value={line.item} onChange={(e) => change(line.key, { item: e.target.value })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] uppercase text-[#A1A1AA]">Quantity</span>
                <input className={cn(input, "text-right")} inputMode="decimal" value={line.quantity} onChange={(e) => change(line.key, { quantity: e.target.value })} />
              </label>
              <label>
                <span className="mb-1 block text-[12px] uppercase text-[#A1A1AA]">Rate</span>
                <input className={cn(input, "text-right")} inputMode="decimal" value={line.rate} onChange={(e) => change(line.key, { rate: e.target.value })} />
              </label>
              <p className="flex h-9 items-center text-[14px] tabular-nums text-[#E4E4E7] sm:justify-end">{problem(line) ? null : money(Number(line.quantity) * Number(line.rate))}</p>
              <div className="flex justify-end">
                <button type="button" className={iconButton} aria-label={`Move item ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                <button type="button" className={iconButton} aria-label={`Move item ${index + 1} down`} title="Move down" disabled={index === draft.length - 1} onClick={() => move(index, 1)}>↓</button>
                <button
                  type="button"
                  className={iconButton}
                  aria-label={`Copy item ${index + 1}`}
                  title="Copy"
                  onClick={() => setDraft((all) => [...all.slice(0, index + 1), { ...line, key: ++nextKey }, ...all.slice(index + 1)])}
                >
                  ⧉
                </button>
                <button type="button" className={iconButton} aria-label={`Remove item ${index + 1}`} title="Remove" onClick={() => setDraft((all) => all.filter((l) => l.key !== line.key))}>×</button>
              </div>
              {wrong ? <p role="alert" className="col-span-full text-[13px] text-[#FF6467]">{wrong}</p> : null}
            </li>
          );
        })}
      </ul>
      {draft.length ? null : <p className={MUTED}>No items. Saving now leaves the quote empty.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <DashboardToolbarButton onClick={() => add([{ key: ++nextKey, item: "", quantity: "1", rate: "" }])}>Add item</DashboardToolbarButton>
        <RecordMenu
          items={[
            { id: "price", label: "Add one of this customer's prices", onSelect: () => void pickPrice() },
            { id: "prices", label: "Add all of this customer's prices", onSelect: () => void customerPrices().then((prices) => prices && add(prices.map((p) => p.line))) },
            { id: "import", label: "Copy items from another quote", onSelect: () => void pickQuote() },
            { id: "clear", label: "Remove all items", destructive: true, onSelect: () => setDraft([]) },
          ]}
        />
        <Link href={`/crm/quotes/${quoteId}/edit`} className={cn("page-link", MUTED)}>
          Open the full form
        </Link>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t-[0.5px] border-[#27272A] pt-3">
        <p className="text-[14px] text-[#E4E4E7]">
          Items: <span className="tabular-nums">{money(sum)}</span>
        </p>
        <div className="flex gap-2">
          <DashboardToolbarButton disabled={saving} onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save items"}</DashboardToolbarButton>
        </div>
      </div>
      <CrmPickModal
        open={templates !== null}
        title="Add a price"
        label="Price"
        confirmLabel="Add item"
        options={templates ?? []}
        onClose={() => setTemplates(null)}
        onConfirm={(value) => add(templates?.find((t) => t.value === value)?.lines ?? [])}
      />
      <CrmPickModal open={quotes !== null} title="Copy items from another quote" label="Quote" confirmLabel="Copy items" options={quotes ?? []} onClose={() => setQuotes(null)} onConfirm={copyFrom} />
    </div>
  );
}

export function LineItems({
  quoteId,
  customerId,
  amount,
  lines,
  rates,
  canEdit,
  onSave,
}: {
  quoteId: string;
  customerId?: string;
  amount: string | number;
  lines: QuoteLine[];
  rates: QuoteRates;
  /** Only for quotes made here: the client's own quotes are history. */
  canEdit: boolean;
  onSave: (lines: EditedLine[]) => Promise<boolean>;
}) {
  const [editing, setEditing] = React.useState(false);
  return (
    <RecordPanel
      title={editing ? "Edit items" : `Items · ${lines.length}`}
      icon="clipboard"
      trailing={canEdit && !editing ? <DashboardToolbarButton onClick={() => setEditing(true)}>{lines.length ? "Edit items" : "Add items"}</DashboardToolbarButton> : null}
    >
      {editing ? (
        <ItemsEditor quoteId={quoteId} customerId={customerId} lines={lines} onSave={onSave} onClose={() => setEditing(false)} />
      ) : lines.length ? (
        <>
          <ItemsTable lines={lines} />
          <Totals amount={amount} lines={lines} rates={rates} />
        </>
      ) : (
        <p className={cn("font-sans", MUTED)}>No items yet{canEdit ? ". Add what you are quoting, with a quantity and a rate." : "."}</p>
      )}
    </RecordPanel>
  );
}

/** For the "same items" reasons: the item without its code, in normal case. */
export const shortItem = (item: string) => sentenceCase(splitItem(item).name.replace(/\s*\([^)]*\)/g, "").trim());
