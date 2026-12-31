import { Prisma } from '@prisma/client';
import { ticketAmounts, yardDaySql } from '../../crm/common/job-billing';
import { jobsMissingPo } from '../../crm/work-orders/job-po';
import { itemIs, lineIs } from './ticket-packet';

/*
 * Where a sales ticket stands with billing: the one rule behind the Billing page, the ticket's own page, the sales ticket
 * list and the Operations dashboard. The database decides (so lists filter and page there); the words are below.
 */

/** Every ticket is in exactly one of these. */
export type BillingState = 'approval' | 'po' | 'ready' | 'prepared' | 'sent' | 'history' | 'cancelled';
/**
 * Billed against worked hours. Compared (match, over, under) only when the ticket has an hourly line and time on it.
 * notime: an hourly line without time. noline: time without an hourly line. none: no hourly line and no time, or a client
 * ticket from before the client's timesheets start.
 */
export const HOURS_RESULTS = ['match', 'over', 'under', 'notime', 'noline', 'none'] as const;
export type HoursResult = (typeof HOURS_RESULTS)[number];

export type TicketFacts = {
  id: string;
  /** The day of work, "YYYY-MM-DD". */
  day: string;
  /** From the client's records: read-only, and never work to do. */
  client: boolean;
  status: string;
  state: BillingState;
  hours: HoursResult;
  total: number;
  /** Hours on the lines charged by the hour. */
  billed: number | null;
  /** Hours of the time entries on this ticket. */
  worked: number | null;
  /** Billed minus worked; null when they are not compared. */
  difference: number | null;
  /** How much more (or less) the lines come to than the ticket says, all its documents together; 0 when they add up. */
  gap: number;
  /** What was taken off, above 0. */
  discount: number;
  /** A client ticket without an invoiced total on record. */
  noInvoice: boolean;
  charged: string;
};

/**
 * On an invoice. The one place for this rule, once for a row that is read and once for a query: on an invoice that was not
 * undone, or marked as sent before the app kept invoices. A ticket that went back to the technician is open again.
 */
export const isInvoiced = (ticket: { status: string; netsuiteStatus: string | null; detailPacket: Prisma.JsonValue | null; liveInvoice: object | null }) =>
  ticket.status !== 'RETURNED' &&
  (!!ticket.liveInvoice ||
    (ticket.detailPacket as { invoiceSend?: { status?: string } } | null)?.invoiceSend?.status === 'SENT' ||
    ['SENT_INVOICE', 'CORRECTED_NETSUITE'].includes(ticket.netsuiteStatus ?? ''));
const invoicedSql = Prisma.sql`(t.status <> 'RETURNED' AND (EXISTS (SELECT 1 FROM "InvoiceTicket" i WHERE i."liveTicketId" = t.id) OR t."detailPacket"->'invoiceSend'->>'status' = 'SENT'
  OR t."netsuiteStatus" IN ('SENT_INVOICE', 'CORRECTED_NETSUITE')) IS TRUE)`;
/** On an invoice that is not marked as sent yet. */
const preparedSql = Prisma.sql`EXISTS (SELECT 1 FROM "InvoiceTicket" i JOIN "Invoice" v ON v.id = i."invoiceId" WHERE i."liveTicketId" = t.id AND v."sentOn" IS NULL)`;

/** Approved app tickets whose job still needs its customer PO (poState, the job page's own rule): their jobs. */
export const jobsHeldForPo = async (prisma: Prisma.TransactionClient) => [
  ...(await jobsMissingPo(prisma, { recordKind: null, salesTickets: { some: { status: 'APPROVED', archivedAt: null } } })),
];

const list = (packet: Prisma.Sql) => Prisma.sql`CASE WHEN jsonb_typeof(${packet}) = 'array' THEN ${packet} END`;

/**
 * The facts of each ticket of `where` (aliases t and w, as in ticketAmounts). Lines, ticket totals and other documents of a
 * client ticket are on the client's record; a document's lines are added up on their own, as the ticket page does (jobCharges).
 */
export const ticketFacts = (heldForPo: string[], where: Prisma.Sql) => Prisma.sql`
  SELECT *, CASE WHEN hours IN ('match', 'over', 'under') THEN billed - worked END AS difference FROM (
    SELECT *,
      CASE WHEN billed IS NULL THEN CASE WHEN worked IS NULL THEN 'none' ELSE 'noline' END
           WHEN worked IS NULL THEN CASE WHEN NOT client OR (day BETWEEN sheets_from AND sheets_to) IS TRUE THEN 'notime' ELSE 'none' END
           WHEN billed = worked THEN 'match' WHEN billed > worked THEN 'over' ELSE 'under' END AS hours
    FROM (
      SELECT t.id, t.code, t."customerId", t."workOrderId", t.status::text AS status, a.total, a.client, ${yardDaySql(Prisma.sql`a.at`)} AS day,
        s.first AS sheets_from, s.last AS sheets_to,
        CASE WHEN a.client THEN 'history' WHEN t.status = 'CANCELLED' THEN 'cancelled' WHEN ${invoicedSql} THEN CASE WHEN ${preparedSql} THEN 'prepared' ELSE 'sent' END
             WHEN t.status <> 'APPROVED' THEN 'approval' WHEN t."workOrderId" = ANY(${heldForPo}::text[]) THEN 'po' ELSE 'ready' END AS state,
        CASE WHEN a.client THEN t."billedHours" WHEN own.hourly > 0 THEN round(own.hours, 1) END AS billed,
        CASE WHEN t."workedHours" IS NOT NULL OR e.hours IS NOT NULL THEN round(COALESCE(t."workedHours", 0) + COALESCE(e.hours, 0), 1) END AS worked,
        CASE WHEN a.client THEN theirs.gap WHEN own.lines + office.lines > 0 THEN round(own.amount + office.amount - a.total, 2) ELSE 0 END AS gap,
        CASE WHEN a.client THEN GREATEST(COALESCE(t.amount - a.other - t."invoicedTotal", 0), 0) ELSE office.discount END AS discount,
        a.client AND t."invoicedTotal" IS NULL AS "noInvoice",
        CASE WHEN a.client AND theirs.lines = 0 AND theirs.others > 0 THEN 'other:' || COALESCE(t."formName", '')
             WHEN COALESCE(theirs.lines, own.lines) = 0 THEN 'total'
             WHEN COALESCE(theirs.hourly, own.hourly) = COALESCE(theirs.lines, own.lines) THEN 'hourly'
             WHEN COALESCE(theirs.hourly, own.hourly) > 0 THEN 'mixed'
             WHEN COALESCE(theirs.daily, own.daily) > 0 THEN 'day' ELSE 'items' END AS charged
      FROM (SELECT ta.*, st."netsuiteStatus" IS NOT DISTINCT FROM 'PRE_PLATFORM' AS client FROM (${ticketAmounts(where, true)}) ta JOIN "SalesTicket" st USING (id)) a
      JOIN "SalesTicket" t ON t.id = a.id
      LEFT JOIN "WorkOrder" w ON w.id = t."workOrderId"
      LEFT JOIN "HandoffRecord" h ON a.client AND h.dataset = 'work_order' AND h."recordKey" = w."submissionNumber"
      CROSS JOIN (SELECT min("workDate")::text AS first, max("workDate")::text AS last FROM "TimeEntry" WHERE "archivedAt" IS NULL AND source = 'IMPORTED') s
      LEFT JOIN (
        -- App time only: the client's own hours are on the ticket already.
        SELECT "salesTicketId" AS id, sum(te.hours) AS hours FROM "TimeEntry" te
        WHERE "archivedAt" IS NULL AND "duplicateOfId" IS NULL AND source <> 'IMPORTED' AND billable AND category IN ('REGULAR', 'OVERTIME') AND "salesTicketId" IS NOT NULL
        GROUP BY 1
      ) e ON e.id = t.id
      CROSS JOIN LATERAL (
        SELECT count(*) AS lines, COALESCE(sum(o.amount), 0) AS amount, COALESCE(-sum(o.amount) FILTER (WHERE o.kind = 'DISCOUNT'), 0) AS discount
        FROM "SalesTicketOfficeLine" o WHERE NOT a.client AND o."salesTicketId" = t.id AND o."removedAt" IS NULL
      ) office
      LEFT JOIN LATERAL (
        SELECT count(*) AS lines, COALESCE(sum(COALESCE(l.amount, round(l.hours * l.rate, 2))), 0) AS amount,
          count(*) FILTER (WHERE ${lineIs('HOUR')}) AS hourly, sum(COALESCE(l.qty, l.hours)) FILTER (WHERE ${lineIs('HOUR')}) AS hours,
          count(*) FILTER (WHERE ${lineIs('DAY')}) AS daily
        FROM jsonb_to_recordset(COALESCE(${list(Prisma.sql`t."detailPacket"->'lineItems'`)}, ${list(Prisma.sql`t."detailPacket"->'lines'`)}))
          AS l(item text, qty numeric, hours numeric, rate numeric, amount numeric, unit text)
      ) own ON NOT a.client
      LEFT JOIN LATERAL jsonb_to_record(h.payload) AS p(sales_line_items jsonb, sales_ticket_totals jsonb, other_revenue_line_items jsonb, other_revenue_documents jsonb) ON a.client
      LEFT JOIN LATERAL (
        SELECT COALESCE(sum(n) FILTER (WHERE doc LIKE 'S%'), 0) AS lines, COALESCE(sum(n) FILTER (WHERE doc LIKE 'O%'), 0) AS others,
          sum(d.hourly) AS hourly, sum(d.daily) AS daily, COALESCE(sum(round(d.amount - said.amount, 2)), 0) AS gap
        FROM (
          SELECT doc, count(*) AS n, count(*) FILTER (WHERE ${itemIs('HOUR')} AND doc LIKE 'S%') AS hourly, count(*) FILTER (WHERE ${itemIs('DAY')} AND doc LIKE 'S%') AS daily, sum(amount) AS amount
          FROM (
            SELECT 'S' || COALESCE(sales_ticket, '') AS doc, item, COALESCE(line_total, 0) AS amount FROM jsonb_to_recordset(p.sales_line_items) AS x(sales_ticket text, item text, line_total numeric)
            UNION ALL
            SELECT 'O' || COALESCE(document, ''), item, COALESCE(line_total, 0) FROM jsonb_to_recordset(p.other_revenue_line_items) AS x(document text, item text, line_total numeric)
          ) l GROUP BY doc
        ) d
        LEFT JOIN (
          SELECT 'S' || sales_ticket AS doc, amount FROM jsonb_to_recordset(p.sales_ticket_totals) AS x(sales_ticket text, amount numeric)
          UNION ALL SELECT 'O' || submission_number, amount FROM jsonb_to_recordset(p.other_revenue_documents) AS x(submission_number text, amount numeric)
        ) said USING (doc)
      ) theirs ON a.client
    ) facts
  ) compared`;

/** The columns of TicketFacts, as a query of ticketFacts reads them. */
export const FACT_COLUMNS = Prisma.sql`id, day, client, status, state, hours, total::float8 AS total, billed::float8 AS billed, worked::float8 AS worked,
  difference::float8 AS difference, gap::float8 AS gap, discount::float8 AS discount, "noInvoice", charged`;

/** The billing facts of these tickets, by id. */
export async function ticketBilling(prisma: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return new Map<string, TicketFacts>();
  const rows = await prisma.$queryRaw<TicketFacts[]>(Prisma.sql`
    SELECT ${FACT_COLUMNS} FROM (${ticketFacts(await jobsHeldForPo(prisma), Prisma.sql`t.id = ANY(${ids})`)}) f`);
  return new Map(rows.map((row) => [row.id, row]));
}

const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hourWords = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} h`;

/** A state in a word or two, and one sentence: where the ticket stands and what to do next. */
export function standing(f: Pick<TicketFacts, 'state' | 'status' | 'noInvoice'>): { label: string; next: string } {
  switch (f.state) {
    case 'approval':
      return f.status === 'RETURNED'
        ? { label: 'With the technician', next: 'It went back to the technician; it comes here again for approval once it is corrected.' }
        : { label: 'Not approved yet', next: 'Not approved yet: check the lines, then accept the ticket or return it to the technician.' };
    case 'po':
      return { label: 'Held for a PO', next: 'Approved, but the job needs a customer PO and none is on file: add the PO on the job, then it can be invoiced.' };
    case 'ready':
      return { label: 'Ready to invoice', next: 'Approved and ready to invoice: put it on an invoice, alone or with other tickets of this customer.' };
    case 'prepared':
      return { label: 'On an invoice', next: 'It is on an invoice that is not marked as sent yet: print the invoice, send it to the customer, then mark it as sent.' };
    case 'sent':
      return { label: 'Marked as sent', next: 'Already invoiced: the invoice was marked as sent, so nothing is left to do.' };
    case 'cancelled':
      return { label: 'Cancelled', next: 'This ticket is cancelled, so there is nothing to invoice.' };
    case 'history':
      return f.noInvoice
        ? { label: 'Client history', next: "From the client's records, with no invoiced total on file: nothing to do here." }
        : { label: 'Invoiced before this app', next: "Already invoiced before this app, as the client's records say: nothing to do here." };
  }
}

/** What there is to look at on the ticket, in plain words; empty when nothing is off. A cancelled ticket is not checked. */
export function thingsToCheck(f: Pick<TicketFacts, 'state' | 'gap' | 'hours' | 'difference' | 'discount'>) {
  if (f.state === 'cancelled') return [];
  return [
    f.gap ? `The lines come to ${usd(Math.abs(f.gap))} ${f.gap > 0 ? 'more' : 'less'} than the ticket says` : null,
    f.hours === 'over' || f.hours === 'under' ? hoursWords(f) : null,
    f.discount > 0 ? `${usd(f.discount)} discount` : null,
  ].filter((words): words is string => words !== null);
}

/** Billed against worked hours in words, also when they are not compared. */
export function hoursWords(f: Pick<TicketFacts, 'hours' | 'difference'> & { billed?: number | null }) {
  switch (f.hours) {
    case 'match':
      return 'Billed and worked hours are the same';
    case 'over':
    case 'under':
      return `${hourWords(Math.abs(f.difference ?? 0))} ${f.hours === 'over' ? 'more' : 'less'} billed than worked`;
    case 'notime':
      return 'Billed by the hour, but no time entry is on this ticket, so there is nothing to compare';
    case 'noline':
      return 'There is time on this ticket, but no line is charged by the hour, so hours are not compared';
    case 'none':
      return f.billed == null
        ? 'No line is charged by the hour, so there are no hours to compare'
        : "Billed by the hour, on a day the client's timesheets don't cover, so there is nothing to compare";
  }
}

/** The words every page shows about a ticket's billing. */
export const billingWords = (fact: TicketFacts) => ({ state: fact.state, ...standing(fact), checks: thingsToCheck(fact) });

const CHARGED: Record<string, string> = { hourly: 'Hourly', mixed: 'Hourly and other', day: 'Day rate or rental', items: 'Items', total: 'Total only' };
/** How the ticket was charged, read from the names of its items; or the name of the document it is. */
export const chargedWords = (charged: string) => {
  if (!charged.startsWith('other:')) return CHARGED[charged];
  const name = charged.slice(6).toLowerCase().replace(/^po\b/, 'PO');
  return name ? name[0].toUpperCase() + name.slice(1) : 'Other document';
};
