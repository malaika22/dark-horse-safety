"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardSelectField,
  DashboardTextField,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import { operationsApi } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useDebouncedValue } from "@/lib/use-url-search";
import { yardTodayYmd } from "@/lib/yard-time";
import { FormSkeleton } from "@/features/loading/skeletons";

function Toggle({
  value,
  onChange,
  label,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="flex items-center gap-2"
    >
      <span
        className={cn(
          "relative h-5 w-9 rounded-full transition",
          value ? "bg-[#52B788]" : "bg-[#27272A]",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-4 w-4 rounded-full bg-white transition",
            value ? "left-4" : "left-0.5",
          )}
        />
      </span>
      {label ? (
        <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
          {label}
        </span>
      ) : null}
    </button>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] p-4 sm:p-5">
      <div className="mb-4 flex items-center gap-2">
        <h2 className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

type Line = { item: string; qty: string; unitPrice: string };
type WoOption = { id: string; code: string; customerName: string; ticketId: string | null; ticketCode: string | null };

const EMPTY_LINE: Line = { item: "", qty: "1", unitPrice: "" };
const cellInput =
  "h-9 rounded border-[0.5px] border-[#27272A] bg-[#18181B] px-2 font-sans text-[13px] text-[#E4E4E7] outline-none";

export function PurchaseOrderFormPage() {
  const router = useRouter();
  const { user } = useSession();
  // Same as the API's ManagerGuard on creating a PO.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [vendors, setVendors] = React.useState<string[]>([]);
  const [categories, setCategories] = React.useState<string[]>([]);
  const [locations, setLocations] = React.useState<string[]>([]);
  const [receivers, setReceivers] = React.useState<string[]>([]);
  const [threshold, setThreshold] = React.useState<number | null>(null);
  const [poCode, setPoCode] = React.useState("");

  const [vendor, setVendor] = React.useState("");
  const [vendorContact, setVendorContact] = React.useState("");
  const [orderDate, setOrderDate] = React.useState(() => yardTodayYmd());
  const [expectedDelivery, setExpectedDelivery] = React.useState("");
  const [woSearch, setWoSearch] = React.useState("");
  const woQuery = useDebouncedValue(woSearch.trim());
  const [woOptions, setWoOptions] = React.useState<WoOption[]>([]);
  const [workOrder, setWorkOrder] = React.useState<WoOption | null>(null);
  const [category, setCategory] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [lines, setLines] = React.useState<Line[]>([EMPTY_LINE]);
  const [deliveryLocation, setDeliveryLocation] = React.useState("");
  const [receivedDate, setReceivedDate] = React.useState("");
  const [received, setReceived] = React.useState(false);
  const [receivedBy, setReceivedBy] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [billBack, setBillBack] = React.useState(false);
  const [markupPct, setMarkupPct] = React.useState("");
  const [blocksPayroll, setBlocksPayroll] = React.useState(false);

  useSetHeaderActions(null, []);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await operationsApi.purchaseOrderOptions();
        if (cancelled) return;
        setVendors(res.data.vendors);
        setCategories(res.data.categories);
        setLocations(res.data.deliveryLocations);
        setReceivers(res.data.receivers);
        setThreshold(res.data.approvalThreshold);
        setPoCode(res.data.nextPoCode);
      } catch (err) {
        if (!cancelled) {
          setError("Failed to load form options");
          toastApiError(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Work orders found on the server by code or customer; nothing is picked until the user picks it.
  React.useEffect(() => {
    let alive = true;
    operationsApi
      .purchaseOrderWorkOrders(woQuery)
      .then((res) => {
        if (alive) setWoOptions(res.data);
      })
      .catch(toastApiError);
    return () => {
      alive = false;
    };
  }, [woQuery]);

  const amounts = lines.map((l) => (Number(l.qty) || 0) * (Number(l.unitPrice) || 0));
  const subtotal = Math.round(amounts.reduce((s, v) => s + v, 0) * 100) / 100;
  const markup = Number(markupPct) || 0;
  const billable = Math.round(subtotal * (1 + markup / 100) * 100) / 100;
  const overThreshold = threshold != null && subtotal >= threshold;

  function money(n: number) {
    return `$${n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function setLine(idx: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  async function submit() {
    const problem = !vendor.trim()
      ? "Vendor is required"
      : !description.trim()
        ? "Description is required"
        : !workOrder
          ? "Pick the work order this PO is for"
          : !workOrder.ticketId
            ? `Work order ${workOrder.code} has no sales ticket to hold the PO yet`
            : lines.some((l) => !l.item.trim() || !(Number(l.qty) > 0) || l.unitPrice === "" || !(Number(l.unitPrice) >= 0))
              ? "Each line needs an item, a quantity above 0 and a price"
              : null;
    if (problem) {
      toastApiError(new Error(problem));
      return;
    }
    setSaving(true);
    try {
      const res = await operationsApi.createPurchaseOrder({
        vendor: vendor.trim(),
        vendorContact: vendorContact.trim() || undefined,
        orderDate: orderDate || undefined,
        expectedDelivery: expectedDelivery || undefined,
        workOrderId: workOrder!.id,
        ticketId: workOrder!.ticketId ?? undefined,
        category: category || undefined,
        description: description.trim(),
        lineItems: lines.map((l) => ({ item: l.item.trim(), qty: Number(l.qty), unitPrice: Number(l.unitPrice) })),
        deliveryLocation: deliveryLocation.trim() || undefined,
        received,
        receivedBy: received ? receivedBy || undefined : undefined,
        receivedDate: received ? receivedDate || undefined : undefined,
        notes: notes.trim() || undefined,
        billBack,
        markupPct: markup,
        blocksPayroll,
      });
      toastSuccess(`Created ${res.data.code}`);
      router.push("/operations/purchase-orders");
    } catch (err) {
      toastApiError(err);
    } finally {
      setSaving(false);
    }
  }

  if (!canManage) {
    return (
      <div className="space-y-3 bg-[#09090B] p-5 font-sans text-[13px] uppercase text-[#C8C8C8]">
        <p>Only admins and supervisors can add purchase orders.</p>
        <Link href="/operations/purchase-orders" className="underline">
          Back to purchase orders
        </Link>
      </div>
    );
  }

  return (
    <OpsDetailStateGate
      loading={loading}
      skeleton={<FormSkeleton what="the purchase order" back={false} icon={false} sections={[10, 4, 4]} />}
      error={error}
      onRetry={() => window.location.reload()}
    >
      <div className="space-y-5 bg-[#09090B] p-5">
        <Section title="Order Details">
          <div className="grid gap-3 sm:grid-cols-2">
            <DashboardTextField
              label="PO Number"
              value={poCode}
              onChange={() => undefined}
              disabled
              hint="Given when the PO is saved"
            />
            <DashboardTextField
              label="Vendor *"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              list="po-vendors"
              placeholder="Type or pick a vendor"
            />
            <datalist id="po-vendors">
              {vendors.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            <DashboardTextField
              label="Vendor Contact"
              value={vendorContact}
              onChange={(e) => setVendorContact(e.target.value)}
            />
            <DashboardTextField
              label="Order Date *"
              required
              type="date"
              value={orderDate}
              onChange={(e) => setOrderDate(e.target.value)}
            />
            <DashboardTextField
              label="Expected Delivery"
              type="date"
              value={expectedDelivery}
              onChange={(e) => setExpectedDelivery(e.target.value)}
            />
            <DashboardTextField
              label="Find Work Order *"
              value={woSearch}
              onChange={(e) => setWoSearch(e.target.value)}
              placeholder="Work order # or customer"
            />
            <DashboardSelectField
              label="Work Order *"
              value={workOrder?.id ?? ""}
              onChange={(e) => setWorkOrder(woOptions.find((w) => w.id === e.target.value) ?? workOrder)}
              placeholder="Select a work order..."
              emptyMessage="No work order matches"
              options={[
                // The picked one stays listed while the search changes.
                ...[...(workOrder && !woOptions.some((w) => w.id === workOrder.id) ? [workOrder] : []), ...woOptions].map((w) => ({
                  value: w.id,
                  label: `${w.code} · ${w.customerName.toUpperCase()}`,
                })),
              ]}
            />
            <DashboardTextField
              label="Customer - From WO"
              value={workOrder?.customerName ?? ""}
              onChange={() => undefined}
              disabled
            />
            <DashboardSelectField
              label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Select a purchase type..."
              options={categories.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <div className="mt-3">
            <DashboardTextField
              label="Description *"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                Line Items
              </p>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, EMPTY_LINE])}
                className="font-sans text-[12px] uppercase text-[#3B82F6]"
              >
                + Add Line Item
              </button>
            </div>
            <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#18181B]">
              <table className="clear-table w-full min-w-[560px] text-left">
                <thead>
                  <tr className="text-[12px] uppercase">
                    <th className="px-3 py-2">Item *</th>
                    <th className="px-3 py-2">Qty *</th>
                    <th className="px-3 py-2">Unit Price *</th>
                    <th className="px-3 py-2">Total</th>
                    <th className="px-3 py-2">
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, idx) => (
                    <tr key={idx}>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Line ${idx + 1} item`}
                          className={cn(cellInput, "w-full uppercase")}
                          value={line.item}
                          onChange={(e) => setLine(idx, { item: e.target.value })}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Line ${idx + 1} quantity`}
                          type="number"
                          min="0"
                          step="any"
                          className={cn(cellInput, "w-20")}
                          value={line.qty}
                          onChange={(e) => setLine(idx, { qty: e.target.value })}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Line ${idx + 1} unit price`}
                          type="number"
                          min="0"
                          step="0.01"
                          className={cn(cellInput, "w-28")}
                          value={line.unitPrice}
                          onChange={(e) => setLine(idx, { unitPrice: e.target.value })}
                        />
                      </td>
                      <td className="px-3 py-2 font-sans text-[13px] uppercase">
                        {money(amounts[idx] ?? 0)}
                      </td>
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          aria-label={`Remove line ${idx + 1}`}
                          disabled={lines.length === 1}
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="font-sans text-[12px] uppercase text-[#E86A6A] disabled:opacity-30"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 space-y-1 text-right font-sans text-[13px] uppercase text-[#E4E4E7]">
              <p>Total: {money(subtotal)}</p>
            </div>
          </div>

          {overThreshold ? (
            <div className="mt-4 rounded-lg border-[0.5px] border-[#6B4E1E] bg-[#2A2418] px-4 py-3 font-sans text-[13px] uppercase text-[#E8C547]">
              ⚠ {money(threshold!)} Or More - Saved As Needs Review Until Approved
            </div>
          ) : null}
        </Section>

        <Section title="Fulfillment">
          <div className="grid gap-3 sm:grid-cols-2">
            <DashboardTextField
              label="Delivery Location"
              value={deliveryLocation}
              onChange={(e) => setDeliveryLocation(e.target.value)}
              list="po-locations"
              placeholder="Yard or job site"
            />
            <datalist id="po-locations">
              {locations.map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
            <div className="space-y-1">
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                Received
              </p>
              <Toggle
                value={received}
                onChange={setReceived}
                label={received ? "Yes" : "No"}
              />
            </div>
            {received ? (
              <>
                <DashboardSelectField
                  label="Received By"
                  value={receivedBy}
                  onChange={(e) => setReceivedBy(e.target.value)}
                  options={[
                    { value: "", label: "Select who received it..." },
                    ...receivers.map((r) => ({ value: r, label: r })),
                  ]}
                />
                <DashboardTextField
                  label="Received Date"
                  type="date"
                  value={receivedDate}
                  onChange={(e) => setReceivedDate(e.target.value)}
                />
              </>
            ) : null}
            <div className="sm:col-span-2">
              <DashboardTextField
                label="Notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
        </Section>

        <Section title="Billing">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                Bill Back To Customer
              </p>
              <Toggle
                value={billBack}
                onChange={setBillBack}
                label={billBack ? "Yes" : "No"}
              />
            </div>
            <DashboardTextField
              label="Markup %"
              type="number"
              min="0"
              step="any"
              value={markupPct}
              onChange={(e) => setMarkupPct(e.target.value)}
              placeholder="0"
            />
            <DashboardTextField
              label="Billable Amount"
              value={money(billable)}
              onChange={() => undefined}
              disabled
            />
            <DashboardTextField
              label="Linked Sales Ticket - From WO"
              value={workOrder ? (workOrder.ticketCode ?? "No sales ticket on this work order") : ""}
              onChange={() => undefined}
              disabled
            />
            <DashboardTextField
              label="Billing Customer"
              value={workOrder?.customerName ?? ""}
              onChange={() => undefined}
              disabled
            />
            <div className="space-y-1 sm:col-span-2">
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                Blocks Payroll If Unresolved
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Toggle
                  value={blocksPayroll}
                  onChange={setBlocksPayroll}
                  label={blocksPayroll ? "Yes" : "No"}
                />
                <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  Until Required Receipt And Billing Link Are Complete
                </span>
              </div>
            </div>
          </div>
        </Section>

        <div className="flex flex-wrap justify-end gap-2">
          <Link href="/operations/purchase-orders">
            <DashboardToolbarButton>Cancel</DashboardToolbarButton>
          </Link>
          <DashboardToolbarButton
            variant="primary"
            disabled={saving}
            onClick={() => void submit()}
          >
            {saving ? "Saving…" : "Add Purchase Order"}
          </DashboardToolbarButton>
        </div>
      </div>
    </OpsDetailStateGate>
  );
}
