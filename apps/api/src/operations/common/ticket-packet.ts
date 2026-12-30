import type { Prisma } from '@prisma/client';

type PacketRow = { detailPacket: Prisma.JsonValue | null };

export type TicketLine = {
  item: string;
  qty: number;
  rate: number;
  amount: number;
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
}): TicketLine {
  return {
    item: l.item,
    qty: l.hours,
    rate: l.rate,
    amount: cents(l.hours * l.rate),
  };
}

export type BillUnit = 'HOUR' | 'DAY' | 'MILE';

/** Read from the item's name (the lines carry no unit); null when the name states none. */
export function lineUnit(item: string): BillUnit | null {
  if (/PER HOUR|HOURLY|TECH TIME|HRS|\/HR/i.test(item)) return 'HOUR';
  if (/PER DAY|DAY RATE|DAILY|PER SHIFT/i.test(item)) return 'DAY';
  if (/MILEAGE|PER MILE|MILES/i.test(item)) return 'MILE';
  return null;
}

/** The ticket's hours and hourly rate. Miles and days are priced per item, so they are never hours. */
export function hourly(lines: TicketLine[]) {
  const timed = lines.filter((l) => !['MILE', 'DAY'].includes(lineUnit(l.item) ?? ''));
  return {
    hours: +timed.reduce((sum, l) => sum + l.qty, 0).toFixed(1),
    rate: timed[0]?.rate ?? 0,
  };
}

export function linesTotal(lines: TicketLine[]) {
  return cents(lines.reduce((sum, l) => sum + l.amount, 0));
}

/** The lines stored on a ticket, or null. Mobile tickets saved before `lineItems` kept them raw under `lines`. */
export function ticketLines(
  packet: Record<string, unknown>,
): TicketLine[] | null {
  if (Array.isArray(packet.lineItems)) return packet.lineItems as TicketLine[];
  if (Array.isArray(packet.lines))
    return (packet.lines as Parameters<typeof fieldLine>[0][]).map(fieldLine);
  return null;
}
