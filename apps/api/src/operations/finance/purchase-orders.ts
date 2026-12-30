import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { r2ObjectUrl } from '../../common/r2-media';
import {
  PO_APPROVAL_THRESHOLD,
  poLineAmounts,
  poTotal,
  type PoLine,
} from '../common/po-total';

/** The PO a client line belongs to: its PO number, else its submission number, else the row's own key. */
const PO_KEY = Prisma.sql`COALESCE(NULLIF(trim(po."poNumber"), ''), NULLIF(trim(po."submissionNumber"), ''), po.code)`;
// The client's why-not answer, under the two spellings the forms used.
const WHY_NOT = Prisma.sql`NULLIF(trim(COALESCE(s.payload->'fields'->>'WHY WAS THIS NOT BILLED TO THE CUSTOMER?', s.payload->'fields'->>'WHY NOT?')), '')`;

const moneyLabel = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const text = (v: string | null | undefined) => (v ?? '').trim();

/** Stored on SalesTicket.detailPacket.vendorPos.items by the add form. */
export type AppPo = {
  code: string;
  status: string;
  amount?: number;
  vendor?: string;
  type?: string;
  employs?: string;
  employsCompany?: string;
  approvedBy?: string | null;
  received?: boolean;
  billBack?: boolean;
  overThreshold?: boolean;
  workOrderId?: string | null;
  workOrderCode?: string | null;
  orderDate?: string;
  description?: string;
  lineItems?: Array<{
    item: string;
    qty: number;
    unitPrice: number;
    total: number;
  }>;
  notes?: string;
};

export type PoRow = {
  id: string;
  /** What GET /operations/purchase-orders/:key opens. */
  key: string;
  code: string;
  source: 'CLIENT' | 'APP';
  status: string;
  statusLabel: string;
  vendor: string;
  type: string;
  employsName: string;
  employsCompany: string;
  approvedBy: string;
  customerName: string;
  workOrderId: string | null;
  workOrderCode: string | null;
  ticketId: string;
  ticketCode: string;
  amount: number;
  amountLabel: string;
  billedAmount: number;
  /** The client's reason when the PO was not billed back. */
  note: string | null;
  /** null: the client forms have no receipt field. */
  received: boolean | null;
  billBack: boolean;
  overThreshold: boolean;
  dateLabel: string | null;
  itemsLabel: string | null;
};

/** Billed-back answer of a client PO: YES on any line, else NO on any line, else not answered. */
function clientStatus(answers: string[]) {
  if (answers.includes('YES'))
    return { status: 'BILLED_BACK', statusLabel: 'BILLED BACK' };
  if (answers.includes('NO'))
    return { status: 'NOT_BILLED', statusLabel: 'NOT BILLED' };
  return { status: 'NOT_ANSWERED', statusLabel: 'NOT ANSWERED' };
}

type LineJson = {
  q: number | null;
  u: number | null;
  t: number | null;
  b: string | null;
  item: string | null;
};

/** One row per client PO (lines grouped in SQL), with its total and billed-back answer. */
async function clientRows(prisma: PrismaService): Promise<PoRow[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      key: string;
      date: Date | null;
      vendor: string | null;
      type: string | null;
      employee: string | null;
      approvedBy: string | null;
      stNumber: string | null;
      woId: string | null;
      woCode: string | null;
      customer: string | null;
      ticketId: string | null;
      ticketCode: string | null;
      lines: LineJson[];
      whyNot: string | null;
    }>
  >`
    WITH g AS (
      SELECT ${PO_KEY} AS key, min(po."poDate") date,
        (array_agg(po."vendorName" ORDER BY po.code) FILTER (WHERE trim(po."vendorName") <> ''))[1] vendor,
        (array_agg(COALESCE(NULLIF(trim(po."purchaseType"), ''), po."poKind") ORDER BY po.code))[1] type,
        (array_agg(po."employeeName" ORDER BY po.code) FILTER (WHERE trim(po."employeeName") <> ''))[1] employee,
        (array_agg(po."approvedBy" ORDER BY po.code) FILTER (WHERE trim(po."approvedBy") <> ''))[1] "approvedBy",
        (array_agg(po."salesTicketNumber" ORDER BY po.code) FILTER (WHERE trim(po."salesTicketNumber") <> ''))[1] "stNumber",
        (array_agg(po."workOrderId" ORDER BY po.code) FILTER (WHERE po."workOrderId" IS NOT NULL))[1] "woId",
        (array_agg(po."customerId" ORDER BY po.code) FILTER (WHERE po."customerId" IS NOT NULL))[1] "customerId",
        json_agg(json_build_object('q', po.quantity, 'u', po."unitPrice", 't', po."lineTotal",
          'b', upper(trim(po."billedBackToCustomer")), 'item', NULLIF(trim(po."itemDescription"), '')) ORDER BY length(po.code), po.code) lines,
        string_agg(DISTINCT ${WHY_NOT}, ' / ') "whyNot"
      FROM "PurchaseOrder" po
      LEFT JOIN "HandoffRecord" s ON s.dataset = 'supp_vendor_purchase_orders' AND s."recordKey" = po.code
      GROUP BY 1
    )
    SELECT g.key, g.date, g.vendor, g.type, g.employee, g."approvedBy", g."stNumber", g."woId", w.code "woCode",
      COALESCE(c.name, wc.name) customer, t.id "ticketId", t.code "ticketCode", g.lines, g."whyNot"
    FROM g
    LEFT JOIN "WorkOrder" w ON w.id = g."woId"
    LEFT JOIN "Customer" wc ON wc.id = w."customerId"
    LEFT JOIN "Customer" c ON c.id = g."customerId"
    LEFT JOIN LATERAL (SELECT st.id, st.code FROM "SalesTicket" st WHERE st."workOrderId" = w.id AND st."archivedAt" IS NULL ORDER BY st.code LIMIT 1) t ON true`;

  return rows.map((r) => {
    const lines: PoLine[] = r.lines.map((l) => ({
      quantity: l.q,
      unitPrice: l.u,
      lineTotal: l.t,
    }));
    const answers = r.lines.map((l) => text(l.b));
    const amount = poTotal(lines);
    const perLine = poLineAmounts(lines);
    const billed = clientStatus(answers);
    const customer = text(r.customer);
    return {
      id: `po:${r.key}`,
      key: r.key,
      code: r.key,
      source: 'CLIENT' as const,
      ...billed,
      vendor: text(r.vendor).toUpperCase(),
      type: text(r.type).toUpperCase(),
      employsName: text(r.employee).toUpperCase(),
      employsCompany: customer.toUpperCase(),
      approvedBy: text(r.approvedBy).toUpperCase(),
      customerName: customer,
      workOrderId: r.woId,
      workOrderCode: r.woCode,
      ticketId: r.ticketId ?? '',
      ticketCode: text(r.stNumber) || text(r.ticketCode),
      amount,
      amountLabel: moneyLabel(amount),
      billedAmount: perLine.reduce(
        (s, v, i) => s + (answers[i] === 'YES' ? v : 0),
        0,
      ),
      note: billed.status === 'NOT_BILLED' ? r.whyNot : null,
      received: null,
      billBack: billed.status === 'BILLED_BACK',
      overThreshold: amount >= PO_APPROVAL_THRESHOLD,
      dateLabel: r.date ? r.date.toISOString().slice(0, 10) : null,
      itemsLabel:
        r.lines
          .filter((l) => l.item)
          .map((l) => (l.q != null ? `${Number(l.q)} × ${l.item}` : l.item))
          .join(' · ') || null,
    };
  });
}

const appTicketInclude = {
  customer: { select: { name: true } },
  workOrder: { select: { id: true, code: true } },
} satisfies Prisma.SalesTicketInclude;

export function appPos(packet: unknown): AppPo[] {
  const items = (packet as { vendorPos?: { items?: unknown } } | null)
    ?.vendorPos?.items;
  return Array.isArray(items) ? (items as AppPo[]) : [];
}

/** POs made with the add form (kept on their sales ticket), from every ticket that has one. */
async function appRows(prisma: PrismaService): Promise<PoRow[]> {
  const ids = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "SalesTicket"
    WHERE "archivedAt" IS NULL AND jsonb_typeof("detailPacket"->'vendorPos'->'items') = 'array'
      AND jsonb_array_length("detailPacket"->'vendorPos'->'items') > 0`;
  if (!ids.length) return [];
  const tickets = await prisma.salesTicket.findMany({
    where: { id: { in: ids.map((r) => r.id) } },
    include: appTicketInclude,
  });
  return tickets.flatMap((t) =>
    appPos(t.detailPacket).map((po) => {
      const amount = typeof po.amount === 'number' ? po.amount : 0;
      const status = text(po.status).toUpperCase() || 'NEEDS_REVIEW';
      return {
        id: `${t.id}:${po.code}`,
        key: po.code,
        code: po.code,
        source: 'APP' as const,
        status,
        statusLabel: status.replace(/_/g, ' '),
        vendor: text(po.vendor).toUpperCase(),
        type: text(po.type).toUpperCase(),
        employsName: text(po.employs).toUpperCase(),
        employsCompany: text(
          po.employsCompany || t.customer.name,
        ).toUpperCase(),
        approvedBy: text(po.approvedBy).toUpperCase(),
        customerName: t.customer.name,
        workOrderId: po.workOrderId ?? t.workOrderId,
        workOrderCode: po.workOrderCode ?? t.workOrder?.code ?? null,
        ticketId: t.id,
        ticketCode: t.code,
        amount,
        amountLabel: moneyLabel(amount),
        billedAmount: po.billBack ? amount : 0,
        note: po.notes ?? null,
        received: typeof po.received === 'boolean' ? po.received : null,
        billBack: po.billBack === true,
        overThreshold: amount >= PO_APPROVAL_THRESHOLD,
        dateLabel: /^\d{4}-\d{2}-\d{2}/.exec(text(po.orderDate))?.[0] ?? null,
        itemsLabel:
          (po.lineItems ?? []).map((l) => `${l.qty} × ${l.item}`).join(' · ') ||
          null,
      };
    }),
  );
}

export type PoListParams = {
  q?: string;
  status?: string;
  workOrderId?: string;
  sort?: string;
  direction?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
};

const SORTS: Record<string, (r: PoRow) => string | number> = {
  date: (r) => r.dateLabel ?? '',
  code: (r) => r.code,
  vendor: (r) => r.vendor,
  amount: (r) => r.amount,
};

function compare(a: string | number, b: string | number) {
  return typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true });
}

/**
 * Every PO (client forms + app-made), one row each: KPIs over all of them, then search AND status AND work order,
 * sorted (ties by key) and paged. 847 grouped rows today; the lines are grouped in SQL.
 */
export async function listPurchaseOrders(
  prisma: PrismaService,
  params: PoListParams,
) {
  const all = [...(await appRows(prisma)), ...(await clientRows(prisma))];

  // One cancelled with its job stays in the list, and in no figure: nobody waits for it or pays it.
  const live = all.filter((p) => p.status !== 'CANCELLED');
  const over = live.filter((p) => p.overThreshold);
  const app = live.filter((p) => p.source === 'APP');
  const billed = live.filter((p) => p.billBack);
  const totalAmount = live.reduce((s, p) => s + p.amount, 0);
  const counts = new Map<
    string,
    { id: string; label: string; count: number }
  >();
  for (const p of all) {
    const entry = counts.get(p.status) ?? {
      id: p.status,
      label: p.statusLabel,
      count: 0,
    };
    entry.count += 1;
    counts.set(p.status, entry);
  }
  const needApproval = over.filter((p) => !p.approvedBy).length;
  const kpis = {
    total: live.length,
    totalAmount: Math.round(totalAmount * 100) / 100,
    totalAmountLabel: moneyLabel(totalAmount),
    // Only app-made POs have a receipt or invoice-check status; the client forms have neither (null shows "—").
    received: app.length ? app.filter((p) => p.received === true).length : null,
    awaiting: app.length
      ? app.filter((p) => p.received === false).length
      : null,
    billedBack: billed.length,
    billedBackAmountLabel: moneyLabel(
      billed.reduce((s, p) => s + p.billedAmount, 0),
    ),
    notBilled: counts.get('NOT_BILLED')?.count ?? 0,
    missingBeforeInvoice: app.length
      ? app.filter((p) => /NOT|MISSING|NEEDS/.test(p.status)).length
      : null,
    overThreshold: over.length,
    overThresholdLabel: moneyLabel(PO_APPROVAL_THRESHOLD),
    needApproval,
  };

  const needle = text(params.q).toLowerCase();
  const matched = all.filter(
    (r) =>
      (!params.status || r.status === params.status) &&
      (!params.workOrderId || r.workOrderId === params.workOrderId) &&
      (!needle ||
        [
          r.code,
          r.vendor,
          r.customerName,
          r.type,
          r.employsName,
          r.itemsLabel,
          r.ticketCode,
          r.workOrderCode,
        ].some((v) => (v ?? '').toLowerCase().includes(needle))),
  );
  const key = SORTS[params.sort ?? ''] ?? SORTS.date;
  const dir = params.direction === 'asc' ? 1 : -1;
  matched.sort(
    (a, b) => dir * (compare(key(a), key(b)) || compare(a.key, b.key)),
  );

  const pageSize = params.pageSize ?? 25;
  const page = params.page ?? 1;
  return {
    data: {
      kpis,
      statuses: [...counts.values()].sort((a, b) =>
        a.label.localeCompare(b.label),
      ),
      items: matched.slice((page - 1) * pageSize, page * pageSize),
      total: matched.length,
      page,
      pageSize,
    },
  };
}

const distinct = (values: Array<string | null | undefined>) => [
  ...new Set(values.map(text).filter(Boolean)),
];

/** One PO with its lines and the client's form answers (invoice, asset, shipping, why not billed, photos). */
export async function purchaseOrderDetail(prisma: PrismaService, key: string) {
  const lines = await prisma.$queryRaw<
    Array<{
      code: string;
      poDate: Date | null;
      vendorName: string | null;
      purchaseType: string | null;
      poKind: string | null;
      itemDescription: string | null;
      quantity: Prisma.Decimal | null;
      unitPrice: Prisma.Decimal | null;
      lineTotal: Prisma.Decimal | null;
      invoiceOrSalesOrder: string | null;
      approvedBy: string | null;
      billedBackToCustomer: string | null;
      salesTicketNumber: string | null;
      assetNumber: string | null;
      employeeName: string | null;
      woId: string | null;
      woCode: string | null;
      customer: string | null;
      ticketId: string | null;
      ticketCode: string | null;
      f: Record<string, string> | null;
      photos: string[] | null;
    }>
  >`
    SELECT po.code, po."poDate", po."vendorName", po."purchaseType", po."poKind", po."itemDescription", po.quantity,
      po."unitPrice", po."lineTotal", po."invoiceOrSalesOrder", po."approvedBy", po."billedBackToCustomer",
      po."salesTicketNumber", po."assetNumber", po."employeeName", w.id "woId", w.code "woCode",
      COALESCE(c.name, wc.name) customer, t.id "ticketId", t.code "ticketCode", s.payload->'fields' f,
      v.payload->'photo_storage_keys' photos
    FROM "PurchaseOrder" po
    LEFT JOIN "HandoffRecord" s ON s.dataset = 'supp_vendor_purchase_orders' AND s."recordKey" = po.code
    LEFT JOIN "HandoffRecord" v ON v.dataset = 'supp_purchase_orders_v8' AND v."recordKey" = po.code
    LEFT JOIN "WorkOrder" w ON w.id = po."workOrderId"
    LEFT JOIN "Customer" wc ON wc.id = w."customerId"
    LEFT JOIN "Customer" c ON c.id = po."customerId"
    LEFT JOIN LATERAL (SELECT st.id, st.code FROM "SalesTicket" st WHERE st."workOrderId" = w.id AND st."archivedAt" IS NULL ORDER BY st.code LIMIT 1) t ON true
    WHERE ${PO_KEY} = ${key}
    ORDER BY length(po.code), po.code`;

  if (!lines.length) return appDetail(prisma, key);

  const first = lines[0];
  const field = (name: string) => distinct(lines.map((l) => l.f?.[name]));
  const amount = poTotal(lines);
  const perLine = poLineAmounts(lines);
  const status = clientStatus(
    lines.map((l) => text(l.billedBackToCustomer).toUpperCase()),
  );
  const linked = lines.find((l) => l.woId) ?? first;
  const photos = distinct(
    lines.flatMap((l) => (Array.isArray(l.photos) ? l.photos : [])),
  )
    .map((k) => r2ObjectUrl(k))
    .filter((u): u is string => Boolean(u));
  return {
    data: {
      key,
      code: key,
      source: 'CLIENT' as const,
      ...status,
      dateLabel: first.poDate ? first.poDate.toISOString().slice(0, 10) : null,
      vendor: text(
        lines.find((l) => text(l.vendorName))?.vendorName,
      ).toUpperCase(),
      type: text(first.purchaseType || first.poKind).toUpperCase(),
      employeeName: text(
        lines.find((l) => text(l.employeeName))?.employeeName,
      ).toUpperCase(),
      approvedBy: text(
        lines.find((l) => text(l.approvedBy))?.approvedBy,
      ).toUpperCase(),
      customerName: text(linked.customer),
      workOrderId: linked.woId,
      workOrderCode: linked.woCode,
      ticketId: linked.ticketId,
      ticketCode: linked.ticketCode,
      clientTicketNumbers: distinct(lines.map((l) => l.salesTicketNumber)),
      invoiceNumbers: distinct(lines.map((l) => l.invoiceOrSalesOrder)),
      assetNumbers: distinct(lines.map((l) => l.assetNumber)),
      shippingMethods: field('SHIPPING METHOD'),
      inspected: field('HAVE YOU INSPECTED ITEM FOR ANY DEFECTS?'),
      notBilledReasons: distinct(
        lines.map(
          (l) =>
            l.f?.['WHY WAS THIS NOT BILLED TO THE CUSTOMER?'] ||
            l.f?.['WHY NOT?'],
        ),
      ),
      comments: field('COMMENTS'),
      amount,
      amountLabel: moneyLabel(amount),
      // A line's own money: old forms repeat the PO total on each row, so those lines show their price (poLineAmounts).
      lines: lines
        .map((l, i) => ({ l, total: perLine[i] }))
        .filter(
          ({ l }) =>
            l.itemDescription || l.lineTotal != null || l.unitPrice != null,
        )
        .map(({ l, total }) => ({
          section: text(l.f?.['Section Name']).toUpperCase() || null,
          item: text(l.itemDescription) || null,
          qty: l.quantity == null ? null : Number(l.quantity),
          unitPrice: l.unitPrice == null ? null : Number(l.unitPrice),
          total:
            l.lineTotal == null && l.unitPrice == null
              ? null
              : Math.round(total * 100) / 100,
          billedBack: text(l.billedBackToCustomer).toUpperCase() || null,
        })),
      photos,
    },
  };
}

async function appDetail(prisma: PrismaService, code: string) {
  const [hit] = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "SalesTicket"
    WHERE "detailPacket"->'vendorPos'->'items' @> jsonb_build_array(jsonb_build_object('code', ${code}::text)) LIMIT 1`;
  const ticket = hit
    ? await prisma.salesTicket.findUnique({
        where: { id: hit.id },
        include: appTicketInclude,
      })
    : null;
  const po = ticket
    ? appPos(ticket.detailPacket).find((p) => p.code === code)
    : null;
  if (!ticket || !po) throw new NotFoundException('Purchase order not found');
  const amount = typeof po.amount === 'number' ? po.amount : 0;
  const status = text(po.status).toUpperCase() || 'NEEDS_REVIEW';
  return {
    data: {
      key: code,
      code,
      source: 'APP' as const,
      status,
      statusLabel: status.replace(/_/g, ' '),
      dateLabel: /^\d{4}-\d{2}-\d{2}/.exec(text(po.orderDate))?.[0] ?? null,
      vendor: text(po.vendor).toUpperCase(),
      type: text(po.type).toUpperCase(),
      employeeName: text(po.employs).toUpperCase(),
      approvedBy: text(po.approvedBy).toUpperCase(),
      customerName: ticket.customer.name,
      workOrderId: po.workOrderId ?? ticket.workOrderId,
      workOrderCode: po.workOrderCode ?? ticket.workOrder?.code ?? null,
      ticketId: ticket.id,
      ticketCode: ticket.code,
      clientTicketNumbers: [] as string[],
      invoiceNumbers: [] as string[],
      assetNumbers: [] as string[],
      shippingMethods: [] as string[],
      inspected: [] as string[],
      notBilledReasons: [] as string[],
      comments: distinct([po.notes]),
      amount,
      amountLabel: moneyLabel(amount),
      lines: (po.lineItems ?? []).map((l) => ({
        section: null,
        item: l.item,
        qty: l.qty,
        unitPrice: l.unitPrice,
        total: l.total,
        billedBack: po.billBack ? 'YES' : 'NO',
      })),
      photos: [] as string[],
    },
  };
}
