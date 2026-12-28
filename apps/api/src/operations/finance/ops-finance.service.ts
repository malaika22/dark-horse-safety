import {
  BadRequestException,
  Injectable,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import * as billing from './billing';
import type { BillingListParams } from './billing';
import { currentStaffWhere } from '../../hr/employees/staff';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { PO_APPROVAL_THRESHOLD } from '../common/po-total';
import {
  listPurchaseOrders,
  purchaseOrderDetail,
  type PoListParams,
} from './purchase-orders';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import type { AuthUser } from '../../common/decorators/current-user.decorator';

function moneyLabel(n: number) {
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function asciiSafe(s: string) {
  return s
    .replace(/\uFFFD/g, '')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–−]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
}

type PoStored = {
  code: string;
  status: string;
  tone?: string;
  amount?: number;
  vendor?: string;
  type?: string;
  employs?: string;
  employsCompany?: string;
  approvedBy?: string;
  received?: boolean;
  billBack?: boolean;
  overThreshold?: boolean;
  workOrderId?: string | null;
  workOrderCode?: string | null;
  ticketId?: string;
  ticketCode?: string;
  customerName?: string;
  orderDate?: string;
  category?: string;
  description?: string;
  lineItems?: Array<{
    item: string;
    qty: number;
    unitPrice: number;
    total: number;
  }>;
  notes?: string;
};

const SEEDED_PO_VENDORS = ['INDUSTRIAL SCIENTIFIC', 'GRAINGER', 'AIRGAS', 'FASTENAL', 'PRAXAIR'];
const SEEDED_PO_ALERT = 'PO-7781 ($1,290) is linked to the Work Order but not billed on this ticket.';

function isSeededPo(po: PoStored) {
  if (po.lineItems) return false;
  if (po.code === 'PO-7781') return po.vendor === 'CRANE RENTAL CO';
  return /^PO-44(7\d|8[01])$/.test(po.code) && SEEDED_PO_VENDORS.includes(po.vendor ?? '');
}

function techLabel(e: { firstName: string | null; lastName: string | null } | null) {
  if (!e) return '—';
  const first = e.firstName?.trim();
  const last = (e.lastName ?? '').trim().toUpperCase();
  return [first ? `${first[0]}.` : '', last].filter(Boolean).join(' ') || '—';
}

@Injectable()
export class OpsFinanceService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  private packet(row: { detailPacket: Prisma.JsonValue | null }) {
    return row.detailPacket && typeof row.detailPacket === 'object'
      ? ({ ...(row.detailPacket as Record<string, unknown>) } as Record<
          string,
          any
        >)
      : ({} as Record<string, any>);
  }

  async onModuleInit() {
    try {
      await this.removeSeededPurchaseOrders();
    } catch {
      // table may not be migrated yet during boot
    }
  }

  /** Earlier builds wrote sample POs into real tickets; drop only those (real POs always carry line items). */
  private async removeSeededPurchaseOrders() {
    const rows = await this.prisma.$queryRaw<Array<{ id: string; detailPacket: Record<string, any> }>>`
      SELECT id, "detailPacket" FROM "SalesTicket" WHERE jsonb_typeof("detailPacket"->'vendorPos'->'items') = 'array'
    `;
    for (const row of rows) {
      const vendorPos = row.detailPacket.vendorPos as { items: PoStored[]; alert?: string };
      const kept = vendorPos.items.filter((po) => !isSeededPo(po));
      const seededAlert = vendorPos.alert === SEEDED_PO_ALERT;
      if (kept.length === vendorPos.items.length && !seededAlert) continue;
      vendorPos.items = kept;
      if (seededAlert) delete vendorPos.alert;
      // Raw update so the cleanup doesn't bump updatedAt and reorder "recent" lists.
      await this.prisma.$executeRaw`
        UPDATE "SalesTicket" SET "detailPacket" = ${JSON.stringify(row.detailPacket)}::jsonb WHERE id = ${row.id}
      `;
    }
  }


  /** Billing reconciliation list (billing.ts): one pay cycle, paged, searched and sorted on the server. */
  billingOverview(query: BillingListParams = {}) {
    return billing.billingOverview(this.prisma, query);
  }

  billingDetail(idOrCode: string) {
    return billing.billingDetail(this.prisma, idOrCode);
  }

  markBillingReviewed(
    id: string,
    dto: { note?: string; netsuiteRef?: string; markNetsuiteUpdated?: boolean },
    user: AuthUser,
  ) {
    return billing.markBillingReviewed(this.prisma, id, dto, user);
  }

  /** Client PO forms + app-made POs, paged; `workOrderId` lists one work order's POs (the sales ticket's PO card). */
  purchaseOrdersOverview(params: PoListParams = {}) {
    return listPurchaseOrders(this.prisma, params);
  }

  purchaseOrderDetail(key: string) {
    return purchaseOrderDetail(this.prisma, key);
  }

  /** App-made PO codes: PO-APP-0001 upward, from POs already stored on tickets. */
  private async nextAppPoCode() {
    const [row] = await this.prisma.$queryRaw<Array<{ n: number }>>`
      SELECT COALESCE(SUM(jsonb_array_length("detailPacket"->'vendorPos'->'items')), 0)::int AS n
      FROM "SalesTicket" WHERE jsonb_typeof("detailPacket"->'vendorPos'->'items') = 'array'`;
    return `PO-APP-${String((row?.n ?? 0) + 1).padStart(4, '0')}`;
  }

  async createPurchaseOrder(
    dto: {
      vendor: string;
      vendorContact?: string;
      orderDate?: string;
      expectedDelivery?: string;
      workOrderId?: string;
      category?: string;
      description: string;
      lineItems?: Array<{
        item: string;
        qty: number;
        unitPrice: number;
      }>;
      deliveryLocation?: string;
      received?: boolean;
      receivedBy?: string;
      receivedDate?: string;
      notes?: string;
      billBack?: boolean;
      markupPct?: number;
      blocksPayroll?: boolean;
      ticketId?: string;
    },
    user: AuthUser,
  ) {
    if (!dto.vendor?.trim() || !dto.description?.trim()) {
      throw new BadRequestException('Vendor and description are required');
    }
    if (!dto.workOrderId && !dto.ticketId) {
      throw new BadRequestException('Pick the work order this PO is for');
    }

    // The PO is kept on the work order's sales ticket; a ticket given with a work order must be that ticket.
    const include = {
      customer: { select: { name: true } },
      workOrder: { select: { id: true, code: true } },
    } as const;
    const ticket = await this.prisma.salesTicket.findFirst({
      where: {
        archivedAt: null,
        ...(dto.ticketId ? { id: dto.ticketId } : {}),
        ...(dto.workOrderId ? { workOrderId: dto.workOrderId } : {}),
      },
      orderBy: { code: 'asc' },
      include,
    });
    if (!ticket) {
      throw new BadRequestException(
        dto.workOrderId && dto.ticketId
          ? 'That sales ticket is not on this work order'
          : dto.workOrderId
            ? 'This work order has no sales ticket to hold the PO yet'
            : 'Sales ticket not found',
      );
    }

    const lines = (dto.lineItems?.length
      ? dto.lineItems
      : [
          {
            item: dto.description,
            qty: 1,
            unitPrice: 0,
          },
        ]
    ).map((l) => ({
      item: asciiSafe(l.item.toUpperCase()),
      qty: Number(l.qty),
      unitPrice: Number(l.unitPrice),
      total: Math.round(Number(l.qty) * Number(l.unitPrice) * 100) / 100,
    }));
    if (
      lines.some((l) => !(l.qty > 0) || !(l.unitPrice >= 0) || !l.item.trim())
    ) {
      throw new BadRequestException(
        'Each line needs an item, a quantity above 0 and a price of 0 or more',
      );
    }
    const subtotal =
      Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100;
    const markup = dto.markupPct ?? 0;
    const billable = Math.round(subtotal * (1 + markup / 100) * 100) / 100;
    const overThreshold = subtotal >= PO_APPROVAL_THRESHOLD;

    const code = await this.nextAppPoCode();
    const actor = asciiSafe(await actorName(this.prisma, user));
    const category = dto.category?.trim()
      ? asciiSafe(dto.category.trim().toUpperCase())
      : undefined;

    // Filed by the signed-in manager; under the threshold that is also the approval.
    const po: PoStored = {
      code,
      status: overThreshold ? 'NEEDS_REVIEW' : 'APPROVED',
      amount: subtotal,
      vendor: asciiSafe(dto.vendor.trim().toUpperCase()),
      type: category,
      employs: actor,
      employsCompany: ticket.customer.name.toUpperCase(),
      approvedBy: overThreshold ? undefined : actor,
      received: dto.received === true,
      billBack: dto.billBack === true,
      overThreshold,
      workOrderId: ticket.workOrderId,
      workOrderCode: ticket.workOrder?.code ?? null,
      ticketId: ticket.id,
      ticketCode: ticket.code,
      customerName: ticket.customer.name,
      orderDate: dto.orderDate ?? yardTodayYmd(),
      category,
      description: asciiSafe(dto.description.trim().toUpperCase()),
      lineItems: lines,
      notes: dto.notes ? asciiSafe(dto.notes.toUpperCase()) : undefined,
    };

    const packet = this.packet(ticket);
    const vendorPos = (packet.vendorPos ?? {}) as {
      items?: PoStored[];
      alert?: string;
    };
    const items = Array.isArray(vendorPos.items) ? vendorPos.items : [];
    items.unshift(po);
    packet.vendorPos = {
      ...vendorPos,
      items,
      lastCreated: {
        ...po,
        vendorContact: dto.vendorContact
          ? asciiSafe(dto.vendorContact.toUpperCase())
          : null,
        expectedDelivery: dto.expectedDelivery ?? null,
        deliveryLocation: dto.deliveryLocation || null,
        receivedBy: dto.receivedBy || null,
        receivedDate: dto.receivedDate || null,
        markupPct: markup,
        billableAmount: billable,
        billableAmountLabel: moneyLabel(billable),
        blocksPayroll: dto.blocksPayroll === true,
      },
    };

    await this.prisma.salesTicket.update({
      where: { id: ticket.id },
      data: { detailPacket: packet as Prisma.InputJsonValue },
    });

    return {
      data: {
        id: `${ticket.id}:${code}`,
        code,
        status: po.status,
        statusLabel: po.status.replace(/_/g, ' '),
        amount: subtotal,
        amountLabel: moneyLabel(subtotal),
        billableAmount: billable,
        billableAmountLabel: moneyLabel(billable),
        overThreshold,
        ticketId: ticket.id,
        workOrderId: ticket.workOrderId,
        customerName: ticket.customer.name,
      },
    };
  }

  /** Pick lists from the client's data: the vendors and purchase types on its PO forms, its yards and current staff. */
  async purchaseOrderFormOptions() {
    const [vendors, categories, yards, staff] = await Promise.all([
      this.prisma.$queryRaw<Array<{ v: string }>>`
        SELECT DISTINCT upper(trim("vendorName")) v FROM "PurchaseOrder" WHERE trim("vendorName") <> '' ORDER BY 1`,
      this.prisma.$queryRaw<Array<{ v: string }>>`
        SELECT DISTINCT upper(trim("purchaseType")) v FROM "PurchaseOrder" WHERE trim("purchaseType") <> '' ORDER BY 1`,
      this.prisma.fleetLocation.findMany({
        select: { name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: await currentStaffWhere(this.prisma),
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        select: { firstName: true, lastName: true },
      }),
    ]);

    return {
      data: {
        vendors: vendors.map((r) => r.v),
        categories: categories.map((r) => r.v),
        deliveryLocations: yards.map((y) => y.name.toUpperCase()),
        receivers: [
          ...new Set(staff.map((e) => techLabel(e)).filter((v) => v !== '—')),
        ],
        approvalThreshold: PO_APPROVAL_THRESHOLD,
        nextPoCode: await this.nextAppPoCode(),
      },
    };
  }

  /** Work order picker of the add form: code or customer match, with the sales ticket the PO will go on. */
  async purchaseOrderWorkOrders(q?: string) {
    const needle = q?.trim();
    const rows = await this.prisma.workOrder.findMany({
      where: {
        archivedAt: null,
        ...(needle
          ? {
              OR: [
                { code: { contains: needle, mode: 'insensitive' } },
                {
                  customer: { name: { contains: needle, mode: 'insensitive' } },
                },
              ],
            }
          : {}),
      },
      take: 20,
      orderBy: [{ serviceDate: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        code: true,
        customer: { select: { name: true } },
        salesTickets: {
          where: { archivedAt: null },
          orderBy: { code: 'asc' },
          take: 1,
          select: { id: true, code: true },
        },
      },
    });
    return {
      data: rows.map((w) => ({
        id: w.id,
        code: w.code,
        customerName: w.customer.name,
        ticketId: w.salesTickets[0]?.id ?? null,
        ticketCode: w.salesTickets[0]?.code ?? null,
      })),
    };
  }

  /** NetSuite handoff (billing.ts). There is no NetSuite connection: send, export and retry are refused. */
  netsuiteOverview(query: BillingListParams = {}) {
    return billing.netsuiteOverview(this.prisma, query);
  }

  markNetsuiteSent(id: string) {
    return billing.sendToNetsuite(this.prisma, id);
  }

  exportAllReady() {
    return billing.exportReadyToNetsuite();
  }

  netsuiteError(id: string) {
    return billing.netsuiteError(this.prisma, id);
  }

  markNetsuiteFollowUp(id: string, user: AuthUser) {
    return billing.markNetsuiteFollowUp(this.prisma, id, user);
  }

  retryNetsuiteSend(id: string) {
    return billing.retryNetsuiteSend(this.prisma, id);
  }
}
