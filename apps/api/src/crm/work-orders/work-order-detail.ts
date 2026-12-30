import type { Prisma, SalesTicketOfficeLine, SalesTicketStatus } from '@prisma/client';
import { recordFormId } from '../../forms/form-records';
import { OFFICE_LINES, officeLinesOf, packetOf, ticketLines, ticketValue, type OfficeLine, type TicketLine } from '../../operations/common/ticket-packet';

type Row = Record<string, unknown>;

const rows = (value: unknown): Row[] =>
  Array.isArray(value)
    ? value.filter((v): v is Row => !!v && typeof v === 'object')
    : [];
const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const cents = (n: number) => Math.round(n * 100) / 100;

export type BillUnit = 'HOUR' | 'DAY' | 'MILE';

export type BillLine = {
  item: string;
  quantity: number | null;
  /** Read from the item's name (the client's lines carry no unit); null when the name states none. */
  unit: BillUnit | null;
  unitPrice: number | null;
  total: number | null;
  /** Put on by the office, not by the technician: which line, why, who and when. */
  office?: Omit<OfficeLine, 'label' | 'amount'>;
};

export type BillDocument = {
  /** OTHER: a cash sale, customer field ticket or PO request. Its amount is never called "invoiced". */
  kind: 'TICKET' | 'OTHER';
  name: string;
  number: string | null;
  date: string | null;
  /** The app's sales ticket page, when the ticket has one. */
  ticketId: string | null;
  /** Tickets made in the app only: the client's own are all settled history. */
  status: SalesTicketStatus | null;
  lines: BillLine[];
  linesTotal: number | null;
  /** Before any discount. */
  ticketTotal: number | null;
  /** The headline figure: the invoiced total, else the ticket total, else the sum of its lines. */
  total: number | null;
  /** The lines are on file and do not add up to the ticket's own total. */
  linesDiffer: boolean;
};

export function lineUnit(item: string): BillUnit | null {
  if (/PER HOUR|HOURLY|TECH TIME|HRS|\/HR/i.test(item)) return 'HOUR';
  if (/PER DAY|DAY RATE|DAILY|PER SHIFT/i.test(item)) return 'DAY';
  if (/MILEAGE|PER MILE|MILES/i.test(item)) return 'MILE';
  return null;
}

const billLine = (
  item: unknown,
  quantity: unknown,
  unitPrice: unknown,
  total: unknown,
): BillLine => {
  const name = text(item) ?? 'Item not named';
  return {
    item: name,
    quantity: num(quantity),
    unit: lineUnit(name),
    unitPrice: num(unitPrice),
    total: num(total),
  };
};

const clientLine = (l: Row) =>
  billLine(l.item, l.quantity, l.unit_price, l.line_total);

function document(
  base: Omit<BillDocument, 'linesTotal' | 'linesDiffer' | 'ticketTotal'>,
  ownTotal: number | null,
): BillDocument {
  const linesTotal = base.lines.length
    ? cents(base.lines.reduce((sum, l) => sum + (l.total ?? 0), 0))
    : null;
  const ticketTotal = ownTotal ?? linesTotal;
  return {
    ...base,
    linesTotal,
    ticketTotal,
    total: base.total ?? ticketTotal,
    linesDiffer:
      linesTotal != null &&
      ticketTotal != null &&
      cents(linesTotal - ticketTotal) !== 0,
  };
}

/** What the client's work order row says was billed. */
export type ClientBilling = {
  ticketNumbers: unknown;
  ticketTotals: unknown;
  lines: unknown;
  otherDocuments: unknown;
  otherLines: unknown;
};

/** What a query has to read of a ticket for jobCharges. */
export const CHARGED_TICKET = {
  id: true, code: true, status: true, submissionNumber: true, submittedValue: true, adjustedValue: true, detailPacket: true, createdAt: true, officeLines: OFFICE_LINES,
} satisfies Prisma.SalesTicketSelect;

/** The technician's lines, then the office's own. */
const appLines = (lines: TicketLine[], office: OfficeLine[]): BillLine[] => [
  ...lines.map((l) => billLine(l.item, l.qty, l.rate, l.amount)),
  ...office.map(({ label, amount, ...line }) => ({ item: label, quantity: null, unit: null, unitPrice: null, total: amount, office: line })),
];

/** A ticket made in the app, as it is now or as it was in an earlier version. */
export const appDocument = (
  t: { id: string; code: string; status: SalesTicketStatus | null; date: Date },
  lines: TicketLine[],
  office: OfficeLine[],
  value: number,
) =>
  document(
    { kind: 'TICKET', name: 'Sales ticket', number: t.code, date: t.date.toISOString(), ticketId: t.id, status: t.status, lines: appLines(lines, office), total: null },
    value,
  );

type TicketRow = {
  id: string;
  code: string;
  status: SalesTicketStatus;
  submissionNumber: string | null;
  submittedValue: Prisma.Decimal | number;
  adjustedValue: Prisma.Decimal | number | null;
  detailPacket: Prisma.JsonValue | null;
  createdAt: Date;
  officeLines: SalesTicketOfficeLine[];
};

const BILLED: SalesTicketStatus[] = ['APPROVED', 'ADJUSTED'];

/**
 * Everything billed for one job, a document at a time. The app keeps one row per client job, so a job's several client
 * tickets are split back by the number on each line. `invoiced` is the client's own invoiced figure per ticket number.
 */
export function jobCharges(input: {
  client: ClientBilling | null;
  invoiced: Map<string, number>;
  tickets: TicketRow[];
  quoteAmount: number | null;
  /** Job revenue as loaded, for client jobs whose documents carry no total. */
  loadedAmount: number | null;
}) {
  const { client, tickets } = input;
  const documents: BillDocument[] = [];
  if (client) {
    const clientRow = tickets.find((t) => t.submissionNumber);
    const totals = new Map(
      rows(client.ticketTotals).map((t) => [
        text(t.sales_ticket),
        num(t.amount),
      ]),
    );
    const byTicket = new Map<string, BillLine[]>();
    for (const n of Array.isArray(client.ticketNumbers)
      ? client.ticketNumbers
      : []) {
      const number = text(n);
      if (number) byTicket.set(number, []);
    }
    for (const line of rows(client.lines)) {
      const number = text(line.sales_ticket) ?? '';
      byTicket.set(number, [...(byTicket.get(number) ?? []), clientLine(line)]);
    }
    for (const [number, lines] of byTicket) {
      documents.push(
        document(
          {
            kind: 'TICKET',
            name: 'Sales ticket',
            number: number || null,
            date: null,
            ticketId: clientRow?.id ?? null,
            status: null,
            lines,
            total: input.invoiced.get(number) ?? null,
          },
          totals.get(number) ?? null,
        ),
      );
    }
    const otherLines = rows(client.otherLines);
    for (const doc of rows(client.otherDocuments)) {
      const number = text(doc.submission_number);
      documents.push(
        document(
          {
            kind: 'OTHER',
            name: text(doc.form) ?? 'Document',
            number,
            date: text(doc.date)?.slice(0, 10) ?? null,
            ticketId: null,
            status: null,
            lines: otherLines
              .filter((l) => text(l.document) === number)
              .map(clientLine),
            total: null,
          },
          num(doc.amount),
        ),
      );
    }
  }
  // Tickets made in the app: the client's rows are the ones that carry a client number.
  for (const t of tickets) {
    if (client && t.submissionNumber) continue;
    documents.push(
      appDocument({ ...t, date: t.createdAt }, ticketLines(packetOf(t)) ?? [], officeLinesOf(t), ticketValue(t)),
    );
  }
  const sum = (list: BillDocument[]) => {
    const known = list.filter((d) => d.total != null);
    return known.length
      ? cents(known.reduce((total, d) => total + d.total!, 0))
      : null;
  };
  const billed =
    sum(documents.filter((d) => !d.status || BILLED.includes(d.status))) ??
    (client && input.loadedAmount ? input.loadedAmount : null);
  return {
    documents,
    billed,
    /** On app tickets the office has not approved yet. */
    waiting: sum(
      documents.filter(
        (d) =>
          d.status && !BILLED.includes(d.status) && d.status !== 'CANCELLED',
      ),
    ),
    quoted: input.quoteAmount,
  };
}

export type OpenItem = {
  key: 'crew' | 'forms' | 'closeout' | 'ticket' | 'po';
  label: string;
  /** The API refuses to approve the job until this is done. */
  blocks: boolean;
  /** Where it is done: the closeout review or the sales ticket. */
  href: string | null;
};

/** What an unfinished job still needs, from the checks the API makes today; empty once it is complete or cancelled. */
export function openItems(job: {
  status: string;
  crew: number;
  formsDone: boolean;
  missingForms: string[];
  /** Sent back to the technician and not sent again yet. */
  returnedForms: string[];
  closeout: { id: string; status: string } | null;
  tickets: Array<{ id: string; code: string; status: string }>;
  poMissing: boolean;
}): OpenItem[] {
  if (job.status === 'COMPLETE' || job.status === 'ARCHIVED') return [];
  const items: OpenItem[] = [];
  const add = (
    key: OpenItem['key'],
    label: string,
    href: string | null = null,
    blocks = false,
  ) => items.push({ key, label, blocks, href });
  if (!job.crew) add('crew', 'No technicians assigned');
  if (!job.formsDone) {
    const { missingForms, returnedForms } = job;
    if (missingForms.length) add('forms', `Missing forms: ${missingForms.join(', ')}`, null, true);
    if (returnedForms.length) add('forms', `Returned to the technician: ${returnedForms.join(', ')}`, null, true);
    if (!missingForms.length && !returnedForms.length) add('forms', 'A form on the closeout is not sent yet', null, true);
  }
  if (job.closeout && job.closeout.status !== 'ACCEPTED') {
    const state: Record<string, string> = {
      RETURNED: 'Closeout returned to the technician',
      HELD: 'Closeout on hold',
    };
    add(
      'closeout',
      state[job.closeout.status] ?? 'Closeout waiting for review',
      `/operations/review/closeouts/${job.closeout.id}`,
    );
  }
  const live = job.tickets.filter((t) => t.status !== 'CANCELLED');
  if (!live.length) add('ticket', 'No sales ticket yet');
  for (const t of live) {
    const href = `/operations/sales-tickets/${t.id}`;
    if (t.status === 'RETURNED')
      add('ticket', `Sales ticket ${t.code} returned for correction`, href);
    else if (t.status === 'SUBMITTED' || t.status === 'UNDER_REVIEW')
      add('ticket', `Sales ticket ${t.code} waiting for approval`, href);
  }
  if (job.poMissing) add('po', 'Customer PO required, none on file');
  return items;
}

export type FiledForm = {
  kind:
    | 'JSA'
    | 'PERMIT'
    | 'AIR'
    | 'SITE'
    | 'ASSET'
    | 'SUBMITTAL'
    | 'CALIBRATION'
    | 'AUDIT'
    | 'OTHER';
  /** What the form is opened with on the job page and at /forms/<id>; null for a draft. */
  id: string | null;
  name: string;
  number: string | null;
  date: string | null;
  by: string | null;
  draft: boolean;
  /** Sent back by the office and not sent again yet: it does not count as filed. */
  returned?: boolean;
  /** Null when the app has no page for this form. */
  href: string | null;
  /** Asset inspections: one page per asset on the form. */
  assets?: Array<{ code: string; result: string; href: string }>;
  /** Calibration reports: how many devices the form lists. */
  devices?: number;
};

/** One form per submission: the client files one inspection form for many assets, and the app keeps a row per asset. */
export function assetForms(
  inspections: Array<{
    id: string;
    assetCode: string;
    result: string;
    formName: string | null;
    type: string | null;
    submissionNumber: string | null;
    inspectorName: string;
    inspectedAt: Date | null;
  }>,
): FiledForm[] {
  const forms = new Map<string, FiledForm>();
  for (const i of inspections) {
    const key = `${i.formName ?? ''}|${i.submissionNumber ?? i.id}`;
    const form = forms.get(key) ?? {
      kind: 'ASSET',
      id: i.submissionNumber ? recordFormId('asset', i.submissionNumber) : null,
      name: i.formName ?? i.type ?? 'Asset inspection',
      number: i.submissionNumber,
      date: i.inspectedAt?.toISOString() ?? null,
      by: i.inspectorName,
      draft: false,
      href: null,
      assets: [],
    };
    form.assets!.push({
      code: i.assetCode,
      result: i.result,
      href: `/fleet/inspections/${i.id}`,
    });
    forms.set(key, form);
  }
  return [...forms.values()].map((f) => ({
    ...f,
    href: f.assets!.length === 1 ? f.assets![0].href : null,
  }));
}

/** One line per form: a calibration report can be on the work order row and among its own readings. The first one stays. */
export const uniqueForms = (forms: FiledForm[]) =>
  forms.filter((form, i) => !form.id || forms.findIndex((other) => other.id === form.id) === i);

/** The client's monitor and calibration reports, kept on the work order row. The app has no page for them. */
export function calibrationForms(services: unknown): FiledForm[] {
  return rows(services).map((s) => ({
    kind: 'CALIBRATION',
    id: text(s.submission_number) ? recordFormId('calibration', text(s.submission_number)!) : null,
    name: text(s.form) ?? 'Calibration report',
    number: text(s.submission_number),
    date: text(s.date)?.slice(0, 10) ?? null,
    by: null,
    draft: false,
    href: null,
    devices: rows(s.devices).length,
  }));
}
