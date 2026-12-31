import type { PrismaService } from '../../prisma/prisma.service';

/** The PO answer on a ticket's sales ticket forms: the first real PO, "NOT REQUIRED" when every form said no, else null. */
export function pickTicketPo(rows: Array<{ po: string | null; required: string | null }>): string | null {
  // Techs type "." or "N/A" to get past a required field.
  const po = rows.map((r) => (r.po ?? '').trim()).find((v) => v && !/^(\.+|-+|n\/?a|none)$/i.test(v));
  if (po) return po;
  return rows.length && rows.every((r) => (r.required ?? '').trim().toUpperCase() === 'NO') ? 'NOT REQUIRED' : null;
}

/** PO number from the client's sales ticket forms (supp_sales_ticket_extras), matched by the ticket's form numbers. */
export async function ticketPoNumber(prisma: PrismaService, submissionNumber: string | null | undefined) {
  const numbers = (submissionNumber ?? '').split(/,\s*/).filter(Boolean);
  if (!numbers.length) return null;
  const rows = await prisma.$queryRaw<Array<{ po: string | null; required: string | null }>>`
    SELECT payload->'fields'->>'PURCHASE ORDER (IF APPLICABLE)' po, payload->'fields'->>'IS THERE A PO, AFE OR COST CODE?' required
    FROM "HandoffRecord"
    WHERE dataset = 'supp_sales_ticket_extras' AND substring(payload->>'submission_number' from '([0-9]+)-ST$') = ANY(${numbers})`;
  return pickTicketPo(rows);
}

/** First clock-in and last clock-out of a ticket's linked time ("YYYY-MM-DD HH:MM"), or null when none. */
export function jobSpan(entries: Array<{ workDate: Date; clockIn: string | null; clockOut: string | null }>) {
  const day = (d: Date, plus = 0) => new Date(d.getTime() + plus * 86_400_000).toISOString().slice(0, 10);
  // "HH:MM" pads to sort as text; a clock-out before the clock-in is an overnight shift ending the next day.
  const pad = (t: string) => t.trim().padStart(5, '0');
  const stamp = (e: { workDate: Date; clockIn: string | null }, t: string | null, end = false) =>
    t ? `${day(e.workDate, end && e.clockIn && pad(t) < pad(e.clockIn) ? 1 : 0)} ${pad(t)}` : null;
  // "YYYY-MM-DD HH:MM" sorts as text.
  const starts = entries.map((e) => stamp(e, e.clockIn)).filter((s): s is string => !!s).sort();
  const ends = entries.map((e) => stamp(e, e.clockOut, true)).filter((s): s is string => !!s).sort();
  return { start: starts[0] ?? null, end: ends[ends.length - 1] ?? null };
}
