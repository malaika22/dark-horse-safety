"use client";

import * as React from "react";
import { DashboardModal, DashboardTextField, DashboardToolbarButton, useConfirm } from "@dark-horse-safety/ui";
import { crmApi, type CrmPaymentCard } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";

/** The company cards on file: correct one that was typed wrong, or take off one that is no longer used. */
export function ManageCardsModal({ cards, onClose, onChanged }: { cards: CrmPaymentCard[]; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const [confirm, confirmDialog] = useConfirm();
  const [editing, setEditing] = React.useState<{ id: string; brand: string; last4: string } | null>(null);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  async function send(step: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await step();
      toastSuccess(done);
      setEditing(null);
      await onChanged();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (!editing) return;
    setTried(true);
    if (!editing.brand.trim() || !/^\d{4}$/.test(editing.last4)) return;
    void send(() => crmApi.updatePaymentCard(editing.id, { brand: editing.brand.trim(), last4: editing.last4 }), "Card saved");
  }
  async function remove(card: CrmPaymentCard) {
    if (!(await confirm(`Remove ${card.label}? Its past reconciliations stay.`, { confirmLabel: "Remove card", destructive: true }))) return;
    await send(() => crmApi.archivePaymentCard(card.id), "Card removed");
  }

  return (
    <DashboardModal open onClose={onClose} title="Payment cards" widthClassName="max-w-[520px]" footer={<DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>}>
      {confirmDialog}
      {cards.length ? null : <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">No cards on file.</p>}
      <ul className="divide-y divide-[#27272A]">
        {cards.map((card) => (
          <li key={card.id} className="py-3">
            {editing?.id === card.id ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <DashboardTextField label="Brand" value={editing.brand} maxLength={40} error={tried && !editing.brand.trim() ? "Enter the brand" : null} onChange={(e) => setEditing({ ...editing, brand: e.target.value })} />
                  <DashboardTextField label="Last 4" inputMode="numeric" value={editing.last4} error={tried && editing.last4.length !== 4 ? "Enter 4 digits" : null} onChange={(e) => setEditing({ ...editing, last4: e.target.value.replace(/\D/g, "").slice(0, 4) })} />
                </div>
                <div className="flex justify-end gap-2">
                  <DashboardToolbarButton onClick={() => setEditing(null)}>Cancel</DashboardToolbarButton>
                  <DashboardToolbarButton variant="primary" disabled={busy} onClick={save}>Save card</DashboardToolbarButton>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{card.label}</span>
                <span className="flex gap-2">
                  <DashboardToolbarButton
                    disabled={busy}
                    onClick={() => {
                      setTried(false);
                      setEditing({ id: card.id, brand: card.brand, last4: card.last4 });
                    }}
                  >
                    Edit
                  </DashboardToolbarButton>
                  <DashboardToolbarButton disabled={busy} onClick={() => void remove(card)}>Remove</DashboardToolbarButton>
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </DashboardModal>
  );
}
