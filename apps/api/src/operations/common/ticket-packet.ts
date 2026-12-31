import { Prisma, type SalesTicketOfficeLine } from '@prisma/client';

type PacketRow = { detailPacket: Prisma.JsonValue | null };

export type TicketLine = {
  item: string;
  qty: number;
  rate: number;
  amount: number;
  /** As the phone said it; else it is read from the item's name (lineUnit). */
  unit?: BillUnit | 'EACH';
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** A copy of the ticket's stored packet ({} when it has none). */
export function packetOf(row: PacketRow): Record<string, unknown> {
  return row.detailPacket && typeof row.detailPacket === 'object'
    ? { ...(row.detailPacket as Record<string, unknown>) }
    : {};
}

/** The stored packet with a new audit note on top ("when" is the ISO time; the page shows it in yard time). */
export function withAudit(row: PacketRow, title: string, detail: string) {
  const packet = packetOf(row);
  const audit = Array.isArray(packet.auditNotes)
    ? [...(packet.auditNotes as unknown[])]
    : [];
  audit.unshift({ title, when: new Date().toISOString(), detail });
  return { ...packet, auditNotes: audit } as Record<string, unknown>;
}

/** A line as the mobile app sends it, in the shape every office screen reads. */
export function fieldLine(l: {
  item: string;
  hours: number;
  rate: number;
  unit?: BillUnit | 'EACH';
}): TicketLine {
  return {
    item: l.item,
    qty: l.hours,
    rate: l.rate,
    amount: cents(l.hours * l.rate),
    ...(l.unit ? { unit: l.unit } : {}),
  };
}

export type BillUnit = 'HOUR' | 'DAY' | 'MILE';

/** The unit is read from the item's name (the lines carry none), the first that fits. */
const UNIT_NAMES: Record<BillUnit, RegExp> = {
  HOUR: /PER HOUR|HOURLY|TECH TIME|HRS|\/HR/i,
  DAY: /PER DAY|DAY RATE|DAILY|PER SHIFT/i,
  MILE: /MILEAGE|PER MILE|MILES/i,
};

/** Null when the name states no unit. */
export const lineUnit = (item: string): BillUnit | null =>
  (Object.keys(UNIT_NAMES) as BillUnit[]).find((unit) => UNIT_NAMES[unit].test(item)) ?? null;

/** The same test in a query, on a column `item`. */
export const itemIs = (unit: BillUnit) => Prisma.sql`item ~* ${UNIT_NAMES[unit].source}`;

/** For the app's own lines, which can say their unit (column `unit`). */
export const lineIs = (unit: BillUnit) => Prisma.sql`(CASE WHEN l.unit IS NULL THEN l.${itemIs(unit)} ELSE l.unit = ${unit} END)`;

/** What the ticket form asks besides the lines: stored on the packet as `fieldForm`. */
export type TicketForm = {
  details?: {
    employeeType?: string;
    purchaseType?: string;
    shippingMethod?: string;
    purchaseOrder?: string;
    serviceType?: string;
    serviceStart?: string;
    serviceEnd?: string;
    customerComments?: string;
  } | null;
  locationSignUrl?: string | null;
  signatureUrl?: string | null;
};

export const sentForm = (packet: Record<string, unknown>): TicketForm =>
  packet.fieldForm && typeof packet.fieldForm === 'object' ? packet.fieldForm : {};

/** The ticket's hours and hourly rate. Miles, days and parts are never hours. */
export function hourly(lines: TicketLine[]) {
  const timed = lines.filter((l) => !['MILE', 'DAY', 'EACH'].includes(l.unit ?? lineUnit(l.item) ?? ''));
  return {
    hours: +timed.reduce((sum, l) => sum + l.qty, 0).toFixed(1),
    rate: timed[0]?.rate ?? 0,
  };
}

export function linesTotal(lines: { amount: number }[]) {
  return cents(lines.reduce((sum, l) => sum + l.amount, 0));
}

/** A correction or discount the office put on an app ticket, as every screen shows it. */
export type OfficeLine = {
  id: string;
  kind: 'CORRECTION' | 'DISCOUNT';
  label: string;
  /** Signed: a discount is below zero. */
  amount: number;
  reason: string;
  by: string;
  at: string;
};

/** The office lines that are on the ticket now, for a Prisma `select` or `include`; read them with officeLinesOf. */
export const OFFICE_LINES = {
  where: { removedAt: null },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
} satisfies Prisma.SalesTicket$officeLinesArgs;

export const officeLinesOf = (ticket: { officeLines: SalesTicketOfficeLine[] }): OfficeLine[] =>
  ticket.officeLines.map((line) => ({
    id: line.id,
    kind: line.kind === 'DISCOUNT' ? 'DISCOUNT' : 'CORRECTION',
    label: line.kind === 'DISCOUNT' ? 'Discount' : 'Correction',
    amount: Number(line.amount),
    reason: line.reason,
    by: line.createdByName,
    at: line.createdAt.toISOString(),
  }));

/**
 * What an app ticket comes to: the technician's lines plus the office's (adjustedValue is kept while there are any).
 * The SQL twin that also knows the client's tickets is ticketTotals (crm/common/job-billing).
 */
export const ticketValue = (ticket: { submittedValue: Prisma.Decimal | number; adjustedValue: Prisma.Decimal | number | null }) =>
  cents(Number(ticket.adjustedValue ?? ticket.submittedValue));

/** The value to store in adjustedValue: null when the office has no line on the ticket. */
export const valueWith = (submittedValue: Prisma.Decimal | number, office: { amount: Prisma.Decimal | number }[]) =>
  office.length ? cents(office.reduce((sum, line) => sum + Number(line.amount), Number(submittedValue))) : null;

/** The lines stored on a ticket, or null. Mobile tickets saved before `lineItems` kept them raw under `lines`. */
export function ticketLines(
  packet: Record<string, unknown>,
): TicketLine[] | null {
  if (Array.isArray(packet.lineItems)) return packet.lineItems as TicketLine[];
  if (Array.isArray(packet.lines))
    return (packet.lines as Parameters<typeof fieldLine>[0][]).map(fieldLine);
  return null;
}
