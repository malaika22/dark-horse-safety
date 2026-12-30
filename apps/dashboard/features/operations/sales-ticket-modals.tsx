"use client";

import * as React from "react";
import { DashboardDateInput, DashboardSelect } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type SalesTicketCorrectionField,
  type SalesTicketDetail,
} from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { yardDateTimeToIso, yardTodayYmd } from "@/lib/yard-time";
import { ReasonDialog } from "@/features/forms/form-review";
import { money } from "@/features/records/record-parts";

const FIELD = "mt-2 h-10 w-full rounded-md border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 font-sans text-[14px] normal-case leading-5 text-[#E4E4E7]";
const LABEL = "block font-sans text-[14px] normal-case leading-5 text-[#E4E4E7]";

/** The technician's own lines: the office's are not the technician's to correct. */
const sentLines = (ticket: SalesTicketDetail) =>
  ticket.detail.documents.filter((doc) => doc.kind === "TICKET").flatMap((doc) => doc.lines.filter((line) => !line.office));

const CHANGES = {
  DISCOUNT: { label: "Discount", kind: "DISCOUNT", sign: -1 },
  LESS: { label: "Correction: charge less", kind: "CORRECTION", sign: -1 },
  MORE: { label: "Correction: charge more", kind: "CORRECTION", sign: 1 },
} as const;

/** A line of the office on the ticket. The technician's own lines stay as they were sent. */
export function OfficeLineDialog({ ticket, onClose, onDone }: { ticket: SalesTicketDetail; onClose: () => void; onDone: () => void }) {
  const [change, setChange] = React.useState<keyof typeof CHANGES>("DISCOUNT");
  const [amount, setAmount] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const { kind, sign } = CHANGES[change];
  const valid = /^\d{1,9}(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) > 0;
  const total = Math.round((ticket.detail.total + sign * Number(amount)) * 100) / 100;

  const send = async (reason: string) => {
    setBusy(true);
    try {
      await operationsApi.addTicketOfficeLine(ticket.id, { kind, amount: sign * Number(amount), reason });
      toastSuccess("Office line added");
      onDone();
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ReasonDialog
      title="Add an office line"
      label="Why?"
      hint="The line is marked as made by the office, with your name and the time. The technician reads the reason on the phone. The customer's invoice shows the line without it. You can take the line off until the ticket is approved."
      confirm="Add line"
      busy={busy}
      ready={valid && total >= 0}
      onClose={onClose}
      onSend={(reason) => void send(reason)}
    >
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <label className={LABEL}>
          What is it?
          <DashboardSelect className={FIELD} value={change} onChange={(event) => setChange(event.target.value as keyof typeof CHANGES)}>
            {Object.entries(CHANGES).map(([value, { label }]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </DashboardSelect>
        </label>
        <label className={LABEL}>
          Amount in dollars
          <input className={FIELD} inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </label>
        <p aria-live="polite" className="font-sans text-[14px] normal-case leading-5 text-[#A1A1AA] sm:col-span-2">
          {!amount.trim()
            ? `The ticket comes to ${money(ticket.detail.total)} now.`
            : !valid
              ? "Enter an amount above zero, like 25 or 25.50."
              : total < 0
                ? `That is more than the ticket comes to (${money(ticket.detail.total)}).`
                : `The ticket will come to ${money(total)} instead of ${money(ticket.detail.total)}.`}
        </p>
      </div>
    </ReasonDialog>
  );
}

/** Sends the ticket back to its technician: what has to be fixed, why, and by when. */
export function ReturnTicketDialog({ ticket, fields, onClose, onDone }: { ticket: SalesTicketDetail; fields: SalesTicketCorrectionField[]; onClose: () => void; onDone: () => void }) {
  // Ticked choices, each with what it should be. A key is "line:<place>" or "field:<code>".
  const [ticked, setTicked] = React.useState<Record<string, string>>({});
  const [due, setDue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const lines = sentLines(ticket).map((line, index) => ({ key: `line:${index}`, label: line.item, hint: line.total == null ? null : money(line.total), sent: { field: "LINE", issue: line.item } }));
  const others = fields.map((field) => ({ key: `field:${field.value}`, label: field.label, hint: null, sent: { field: field.value } }));
  const chosen = [...lines, ...others].filter((choice) => choice.key in ticked);

  const send = async (note: string) => {
    setBusy(true);
    try {
      await operationsApi.returnSalesTicket(ticket.id, {
        corrections: chosen.map((choice) => ({ ...choice.sent, expected: ticked[choice.key]?.trim() || undefined })),
        note,
        // The whole of that day at the yard.
        dueBackBy: due ? yardDateTimeToIso(`${due}T23:59`) || undefined : undefined,
      });
      toastSuccess("Ticket returned to the technician");
      onDone();
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(false);
    }
  };

  const group = (title: string, choices: typeof chosen) =>
    choices.length ? (
      <fieldset className="mb-4 font-sans text-[14px] normal-case leading-5 text-[#E4E4E7]">
        <legend className="mb-1 text-[13px] text-[#A1A1AA]">{title}</legend>
        {choices.map(({ key, label, hint }) => (
          <div key={key} className="py-1">
            <label className="flex items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={key in ticked}
                onChange={() => setTicked(({ [key]: was, ...rest }) => (was === undefined ? { ...rest, [key]: "" } : rest))}
              />
              <span className="min-w-0 flex-1 break-words">{label}</span>
              {hint ? <span className="tabular-nums text-[#A1A1AA]">{hint}</span> : null}
            </label>
            {key in ticked ? (
              <input
                aria-label={`What should it be: ${label}`}
                placeholder="What should it be? (optional)"
                className={FIELD}
                maxLength={300}
                value={ticked[key]}
                onChange={(event) => setTicked((now) => ({ ...now, [key]: event.target.value }))}
              />
            ) : null}
          </div>
        ))}
      </fieldset>
    ) : null;

  return (
    <ReasonDialog
      title="Return this ticket"
      label="Why does it go back?"
      hint={`${ticket.employeeName || "The technician"} reads this on the phone, corrects the ticket and sends it again. No email or text is sent. This version stays in the ticket's history.`}
      confirm="Return to the technician"
      busy={busy}
      ready={chosen.length > 0}
      onClose={onClose}
      onSend={(note) => void send(note)}
    >
      <p className="mb-3 font-sans text-[14px] normal-case leading-5 text-[#A1A1AA]">Tick at least one thing that has to be fixed.</p>
      {group("Lines on the ticket", lines)}
      {group("Something else", others)}
      <label className={`${LABEL} mb-4`}>
        Back by (optional)
        <DashboardDateInput type="date" className={FIELD} min={yardTodayYmd()} value={due} onChange={(event) => setDue(event.target.value)} />
      </label>
    </ReasonDialog>
  );
}
