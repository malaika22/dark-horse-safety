import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { filedForms } from '../common/filed-forms';
import { EXCEPTION_STATUSES, findAllTickets, jobSpan, linkedTicketHours, reconcileTicket, ticketDelta, ticketPoNumber } from '../common/ticket-hours';
import { NOT_STAFF } from '../../hr/employees/staff';

function money(n: Prisma.Decimal | number | null | undefined) {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function hours(n: Prisma.Decimal | number | null | undefined) {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
}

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

function woYear(date: Date | null | undefined) {
  return date ? String(date.getUTCFullYear()) : null;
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


  /** Worked hours (linked time), billed hours, delta and status of a ticket, computed the same way on every billing screen. */
  private ticketHours(
    t: { id: string; workedHours: Prisma.Decimal | null; billedHours: Prisma.Decimal | null; deltaHours: Prisma.Decimal | null; reconciliation: string | null },
    linked: Map<string, number>,
  ) {
    const worked = linked.get(t.id) ?? (t.workedHours != null ? hours(t.workedHours) : null);
    const billed = t.billedHours != null ? hours(t.billedHours) : null;
    return {
      worked,
      billed,
      delta: ticketDelta(t.deltaHours != null ? hours(t.deltaHours) : null, worked, billed),
      recon: reconcileTicket(t.reconciliation, worked, billed),
    };
  }

  async billingOverview() {
    const [tickets, linked] = await Promise.all([
      findAllTickets(this.prisma, {
        where: { archivedAt: null },
        include: {
          customer: { select: { name: true } },
          workOrder: { select: { id: true, code: true, serviceDate: true } },
          employee: { select: { firstName: true, lastName: true } },
        },
      }),
      linkedTicketHours(this.prisma),
    ]);
    tickets.sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime());

    const all = tickets.map((t) => {
      const { worked, billed, delta: knownDelta, recon } = this.ticketHours(t, linked);
      const delta = knownDelta ?? 0;
      const amt = money(t.invoicedTotal ?? t.amount ?? t.submittedValue);
      // No ticket rate = the dollar value of an hours gap is unknown.
      const rate = money(t.submittedRate);
      const issueValue = Math.round(Math.abs(delta) * rate * 100) / 100;
      const tech = techLabel(t.employee);
      const ns =
        recon === 'UNDER_BILLED' || recon === 'OVER_BILLED'
          ? 'NEEDED'
          : recon === 'MATCHED' || recon === 'BILLED'
            ? 'MATCHED'
            : '—';
      return {
        id: t.id,
        code: t.code,
        workOrderId: t.workOrderId,
        workOrderCode: t.workOrder?.code ?? null,
        workOrderYear: woYear(t.workOrder?.serviceDate),
        customerName: t.customer.name,
        locationLabel: t.locationLabel,
        // The technician who filed the ticket; the customer is a separate column.
        submittedBy: tech,
        employs: `${tech} / ${t.customer.name.toUpperCase()}`,
        employsName: tech,
        employsCompany: t.customer.name.toUpperCase(),
        reconciliation: recon,
        reconciliationLabel: recon.replace(/_/g, ' '),
        workedHours: worked,
        billedHours: billed ?? 0,
        deltaHours: delta,
        workedLabel: worked == null ? '—' : `${worked.toFixed(1)}H`,
        billedLabel: billed == null ? '—' : `${billed.toFixed(1)}H`,
        differenceLabel: knownDelta == null ? '—' : `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}H`,
        netsuiteStatus: ns,
        amount: amt,
        amountLabel: moneyLabel(amt),
        issueLabel: t.issueLabel ?? (rate ? moneyLabel(issueValue) : '—'),
        approvalStatus: t.approvalStatus,
        jobDateLabel: t.jobDateLabel ?? t.workOrder?.serviceDate?.toISOString().slice(0, 10) ?? null,
        stMissing: !t.code || recon === 'MISSING_TIME' || recon === 'NOT_BILL',
      };
    });

    const varianceItems = all.filter((i) => EXCEPTION_STATUSES.includes(i.reconciliation));

    const under = all.filter((i) => i.reconciliation === 'UNDER_BILLED');
    const over = all.filter((i) => i.reconciliation === 'OVER_BILLED');
    const missing = all.filter(
      (i) =>
        i.reconciliation === 'MISSING_TIME' ||
        i.reconciliation === 'NOT_BILL' ||
        i.stMissing,
    );
    // Same statuses the rows show: only MATCHED / BILLED tickets count as matched.
    const matched = all.filter(
      (i) => i.reconciliation === 'MATCHED' || i.reconciliation === 'BILLED',
    );
    const underValue = under.reduce((s, i) => {
      const n = Number(String(i.issueLabel).replace(/[^0-9.]/g, ''));
      return s + (Number.isFinite(n) ? n : 0);
    }, 0);
    const underHours = under.reduce((s, i) => s + Math.abs(i.deltaHours), 0);
    const readyForNs = all.filter(
      (t) =>
        t.reconciliation === 'MATCHED' ||
        t.reconciliation === 'BILLED' ||
        t.netsuiteStatus === 'MATCHED',
    );
    const readyValue = readyForNs.reduce((s, i) => s + i.amount, 0);

    return {
      data: {
        kpis: {
          ticketsThisCycle: all.length,
          cycleLabel: 'ALL TIME',
          matched: matched.length,
          matchedPct: all.length
              ? Math.round((matched.length / all.length) * 100)
              : 0,
          needsCorrection: varianceItems.length,
          needsCorrectionMeta: `${under.length} UNDER · ${over.length} OVER · ${missing.length} MISSING DATA`,
          unbilledValue: Math.round(underValue),
          unbilledValueLabel: moneyLabel(
            Math.round(underValue),
          ),
          unbilledMeta: `${underHours.toFixed(1)} H UNDERBILLED`,
          readyForNetsuite: readyForNs.length,
          readyForNetsuiteValueLabel: moneyLabel(
            Math.round(readyValue),
          ),
          // legacy aliases
          variances: varianceItems.length,
          underbilled: under.length,
          overbilled: over.length,
          missing: missing.length,
          underValue: Math.round(underValue),
          underValueLabel: moneyLabel(Math.round(underValue)),
          periodLabel: 'ALL TICKETS',
        },
        items: varianceItems.length > 0 ? varianceItems : all.slice(0, 25),
      },
    };
  }

  async billingDetail(idOrCode: string) {
    const t = await this.prisma.salesTicket.findFirst({
      where: {
        archivedAt: null,
        OR: [
          { id: idOrCode },
          { code: idOrCode },
          { workOrderId: idOrCode },
          { workOrder: { code: idOrCode } },
        ],
      },
      include: {
        customer: { select: { id: true, name: true, email: true, phone: true } },
        workOrder: {
          select: {
            id: true,
            code: true,
            title: true,
            scheduledStart: true,
            scheduledEnd: true,
            serviceDate: true,
            location: { select: { name: true, county: true, city: true } },
          },
        },
        employee: { select: { firstName: true, lastName: true } },
      },
    });
    if (!t) throw new NotFoundException('Billing reconciliation not found');

    const packet = this.packet(t);
    const [linkedEntries, allTickets, linked, formPo] = await Promise.all([
      this.prisma.timeEntry.findMany({
        // a client row that repeats another entry (duplicateOfId) is not listed twice
        where: { salesTicketId: t.id, archivedAt: null, duplicateOfId: null },
        orderBy: [{ workDate: 'asc' }, { clockIn: 'asc' }],
        select: {
          employeeId: true,
          workDate: true,
          clockIn: true,
          clockOut: true,
          hours: true,
          category: true,
          status: true,
          employee: { select: { firstName: true, lastName: true } },
        },
      }),
      findAllTickets(this.prisma, {
        where: { archivedAt: null },
        select: { id: true, updatedAt: true, workedHours: true, billedHours: true, deltaHours: true, reconciliation: true },
      }).then((rows) => rows.sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime())),
      linkedTicketHours(this.prisma),
      packet.locationCard?.poNumber ? null : ticketPoNumber(this.prisma, t.submissionNumber),
    ]);
    const { worked, billed: billedKnown, delta: knownDelta, recon } = this.ticketHours(t, linked);
    const billed = billedKnown ?? 0;
    const delta = knownDelta ?? 0;
    const rate = money(t.submittedRate);
    const unbilled = Math.round(Math.abs(delta) * rate * 100) / 100;
    // Over billed = billed more than worked; otherwise the gap is worked time not billed.
    const varianceWord = delta > 0 ? 'OVER BILLED' : 'UNBILLED';
    const span = jobSpan(linkedEntries);
    // No sample fallbacks: an imported ticket shows its own values or a dash.
    const tech = t.employee
      ? `${t.employee.firstName?.[0] ?? ''}. ${(t.employee.lastName ?? '').toUpperCase()}`
      : '—';
    const jobDate = t.jobDateLabel ?? t.workOrder?.serviceDate?.toISOString().slice(0, 10) ?? '—';
    const location =
      t.locationLabel ??
      t.workOrder?.location?.name ??
      packet.summary?.location ??
      '—';

    // Only real exceptions (the billing list's rule); 0 = this ticket is not one of them.
    const exceptions = allTickets.filter((e) =>
      EXCEPTION_STATUSES.includes(this.ticketHours(e, linked).recon),
    );
    const idx = exceptions.findIndex((e) => e.id === t.id);

    const techTime = linkedEntries.length
      ? linkedEntries.map((e) => ({
          name: techLabel(e.employee),
          date: e.workDate.toISOString().slice(0, 10),
          clockIn: e.clockIn ?? '—',
          clockOut: e.clockOut ?? '—',
          hours: hours(e.hours),
          category: e.category.replace(/_/g, ' '),
          status: e.status,
        }))
      : Array.isArray(packet.techTime)
        ? packet.techTime
        : [];
    const techCount = linkedEntries.length
      ? new Set(linkedEntries.map((e) => e.employeeId)).size
      : techTime.length;

    // Imported tickets carry no packet docs: use the forms filed on the work order (as the WO page lists them).
    const compliance =
      Array.isArray(packet.complianceDocs) && packet.complianceDocs.length
        ? packet.complianceDocs
        : t.workOrder
          ? await filedForms(this.prisma, t.workOrder.id, t.workOrder.code)
          : [];

    const submittedCount = compliance.filter(
      (d: any) => String(d.status).toUpperCase() === 'SUBMITTED',
    ).length;

    return {
      data: {
        id: t.id,
        code: t.code,
        billingFlag: recon.replace(/_/g, ''),
        statusLabel: recon.replace(/_/g, ' '),
        headerBreadcrumb: `RECONCILIATION / ${t.workOrder?.code ?? t.code}`,
        title: 'BILLING RECONCILIATION DETAIL',
        subtitle: `${t.customer.name.toUpperCase()} · ${String(location).toUpperCase()} · ${jobDate}`,
        exceptionIndex: idx + 1,
        exceptionTotal: exceptions.length,
        exceptionIds: exceptions.map((e) => e.id),
        workOrder: {
          id: t.workOrderId,
          code: t.workOrder?.code ?? '—',
          location: [location, t.workOrder?.location?.county, t.workOrder?.location?.city].filter(Boolean).join(' · ').toUpperCase(),
          serviceDate: jobDate,
          customer: t.customer.name.toUpperCase(),
          assigned: [tech],
          // Imported jobs have no schedule: the linked time's first clock-in and last clock-out.
          jobStart: t.workOrder?.scheduledStart ?? span.start ?? '—',
          jobEnd: t.workOrder?.scheduledEnd ?? span.end ?? '—',
        },
        salesTicket: {
          id: t.id,
          code: t.code,
          linkedLabel: `${t.code} LINKED`,
          hoursLabel: `${billed.toFixed(1)} SITE SAFETY HOURS BILLED`,
          source: 'SALES TICKET',
          poNumber: packet.locationCard?.poNumber ?? formPo ?? '—',
          status: recon.replace(/_/g, ' '),
        },
        netsuiteCorrection: {
          status: packet.netsuiteCorrection?.status ?? 'REVIEW',
          type: `${Math.abs(delta).toFixed(1)} H`,
          action: rate
            ? `REVIEW ${Math.abs(delta).toFixed(1)} H ${varianceWord} · ${moneyLabel(unbilled)} AT $${rate}/H`
            : `REVIEW ${Math.abs(delta).toFixed(1)} H ${varianceWord} · NO RATE ON TICKET`,
          reason:
            packet.netsuiteCorrection?.reason ??
            (worked == null
              ? `${t.code} HAS NO LINKED TECHNICIAN TIME TO COMPARE AGAINST.`
              : billedKnown == null
                ? `${t.code} HAS NO BILLED HOURS; ${worked.toFixed(1)} H WORKED.`
                : `${t.code} BILLED ${billed.toFixed(1)} H AGAINST ${worked.toFixed(1)} H WORKED. REVIEW THE ${Math.abs(delta).toFixed(1)} H / ${moneyLabel(unbilled)} VARIANCE.`),
          reference: packet.netsuiteCorrection?.reference ?? '—',
        },
        comparison: {
          deltaLabel: knownDelta == null ? 'Δ —' : `Δ ${delta >= 0 ? '+' : ''}${delta.toFixed(1)} H`,
          workedHours: worked,
          workedLabel: worked == null ? '—' : `${worked.toFixed(1)} H`,
          workedMeta: techCount
            ? `${techCount} TECH${techCount > 1 ? 'S' : ''} · ${jobDate}`
            : 'NO LINKED TECHNICIAN TIME',
          billedHours: billedKnown,
          billedLabel: billedKnown == null ? '—' : `${billed.toFixed(1)} H`,
          billedMeta: `FROM ${t.code}`,
          varianceHours: knownDelta,
          varianceLabel: knownDelta == null ? '—' : `${delta >= 0 ? '+' : ''}${delta.toFixed(1)} H`,
          varianceMeta: knownDelta == null ? '—' : `${moneyLabel(unbilled)} ${varianceWord}`,
        },
        techTime,
        compliance: {
          submittedLabel: `${submittedCount} OF ${compliance.length} SUBMITTED`,
          items: compliance,
        },
        adminNotes: Array.isArray(packet.adminNotes)
          ? packet.adminNotes
          : [],
        auditHistory: Array.isArray(packet.auditNotes)
          ? packet.auditNotes.map((n: any) => ({
              when: n.when ?? '2D AGO',
              title: n.title ?? 'EVENT',
              detail: n.detail ?? '',
            }))
          : [],
        reviewed: !!packet.billingReviewedAt,
      },
    };
  }

  async markBillingReviewed(
    id: string,
    dto: { note?: string; netsuiteRef?: string; markNetsuiteUpdated?: boolean },
  ) {
    const t = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!t) throw new NotFoundException('Ticket not found');
    const packet = this.packet(t);
    packet.billingReviewedAt = new Date().toISOString();
    if (dto.note?.trim()) {
      const notes = Array.isArray(packet.adminNotes) ? packet.adminNotes : [];
      notes.unshift({
        when: new Date().toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        }).toUpperCase(),
        text: asciiSafe(dto.note.trim().toUpperCase()),
      });
      packet.adminNotes = notes;
    }
    if (dto.netsuiteRef != null || dto.markNetsuiteUpdated) {
      packet.netsuiteCorrection = {
        ...(packet.netsuiteCorrection ?? {}),
        ...(dto.netsuiteRef != null
          ? { reference: asciiSafe(dto.netsuiteRef) }
          : {}),
        ...(dto.markNetsuiteUpdated
          ? { status: 'UPDATED' }
          : {}),
      };
    }
    if (dto.markNetsuiteUpdated) {
      await this.prisma.salesTicket.update({
        where: { id: t.id },
        data: {
          detailPacket: packet as Prisma.InputJsonValue,
          netsuiteStatus: 'CORRECTED_NETSUITE',
          workflowStep: 'CORRECTION_NEEDED',
        },
      });
    } else {
      await this.prisma.salesTicket.update({
        where: { id: t.id },
        data: { detailPacket: packet as Prisma.InputJsonValue },
      });
    }
    return this.billingDetail(t.id);
  }

  async purchaseOrdersOverview() {
    const tickets = await this.prisma.salesTicket.findMany({
      where: { archivedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        customer: { select: { name: true } },
        workOrder: { select: { id: true, code: true } },
        employee: { select: { firstName: true, lastName: true } },
      },
    });

    const items: Array<{
      id: string;
      code: string;
      status: string;
      statusLabel: string;
      vendor: string;
      type: string;
      employs: string;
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
      note: string | null;
      // null: the imported POs carry no receipt status
      received: boolean | null;
      billBack: boolean;
      dateLabel?: string | null;
      itemsLabel?: string | null;
      overThreshold: boolean;
    }> = [];

    for (const t of tickets) {
      const packet = this.packet(t);
      const vendorBlock = packet.vendorPos as
        | { items?: PoStored[]; alert?: string }
        | undefined;
      const pos = Array.isArray(vendorBlock?.items) ? vendorBlock!.items! : [];
      const tech = techLabel(t.employee);
      for (const po of pos) {
        // A PO without its own amount has no value (never the ticket's amount).
        const amount = typeof po.amount === 'number' ? po.amount : 0;
        const status = (po.status ?? 'NEEDS_REVIEW').toUpperCase();
        items.push({
          id: `${t.id}:${po.code}`,
          code: po.code,
          status,
          statusLabel: status.replace(/_/g, ' '),
          vendor: (po.vendor ?? 'VENDOR').toUpperCase(),
          type: (po.type ?? 'CONSUMABLES').toUpperCase(),
          employs: `${po.employs ?? tech} / ${(po.employsCompany ?? t.customer.name).toUpperCase()}`,
          employsName: (po.employs ?? tech).toUpperCase(),
          employsCompany: (
            po.employsCompany ?? t.customer.name
          ).toUpperCase(),
          approvedBy: (po.approvedBy ?? t.customer.name).toUpperCase(),
          customerName: t.customer.name,
          workOrderId: po.workOrderId ?? t.workOrderId,
          workOrderCode: po.workOrderCode ?? t.workOrder?.code ?? null,
          ticketId: t.id,
          ticketCode: t.code,
          amount,
          amountLabel: moneyLabel(amount),
          note: vendorBlock?.alert ?? null,
          received: po.received !== false,
          billBack:
            po.billBack === true || status.includes('BILLED'),
          overThreshold: po.overThreshold === true || amount >= 3000,
        });
      }
    }

    const byCode = new Map<string, (typeof items)[0]>();
    for (const row of items) {
      if (!byCode.has(row.code)) byCode.set(row.code, row);
    }
    const unique = Array.from(byCode.values());
    // Handoff POs: the PurchaseOrder table once loaded, else the older supplement forms.
    const handoffPos = await this.tablePurchaseOrders();
    const handoffRows = handoffPos.length ? handoffPos : await this.clientPurchaseOrders();
    for (const row of handoffRows) if (!byCode.has(row.code)) unique.push(row);

    const received = unique.filter((p) => p.received === true).length;
    const awaiting = unique.filter((p) => p.received === false).length;
    const billedBack = unique.filter((p) => p.billBack).length;
    const billedBackAmt = unique
      .filter((p) => p.billBack)
      .reduce((s, p) => s + p.amount, 0);
    const missing = unique.filter(
      (p) =>
        p.status.includes('NOT') ||
        p.status.includes('MISSING') ||
        p.status.includes('NEEDS'),
    ).length;
    const overThreshold = unique.filter((p) => p.overThreshold).length;
    const totalAmount = unique.reduce((s, p) => s + p.amount, 0);

    return {
      data: {
        kpis: {
          total: unique.length,
          totalAmount: Math.round(totalAmount),
          totalAmountLabel: moneyLabel(
            Math.round(totalAmount),
          ),
          received: received,
          awaiting,
          billedBack: billedBack,
          billedBackAmountLabel: moneyLabel(
            Math.round(billedBackAmt),
          ),
          missingBeforeInvoice: missing,
          missingMeta: '',
          overThreshold: overThreshold,
          overThresholdMeta: 'NEED APPROVAL',
          notOnTicket: unique.filter((p) =>
            p.status.includes('NOT'),
          ).length,
        },
        items: unique,
      },
    };
  }

  /** Handoff PO lines (PurchaseOrder table) grouped into one row per PO, newest first. */
  private async tablePurchaseOrders() {
    const lines = await this.prisma.purchaseOrder.findMany({
      orderBy: [{ poDate: 'desc' }, { code: 'asc' }],
      include: {
        customer: { select: { name: true } },
        workOrder: {
          select: {
            id: true,
            code: true,
            customer: { select: { name: true } },
            salesTickets: { where: { archivedAt: null }, select: { id: true, code: true }, take: 1 },
          },
        },
      },
    });
    const text = (value: string | null | undefined) => (value ?? '').trim();
    const byCode = new Map<string, ReturnType<typeof toRow>>();
    function toRow(l: (typeof lines)[0], code: string) {
      const billed = text(l.billedBackToCustomer).toUpperCase() === 'YES';
      const employee = text(l.employeeName).toUpperCase();
      const customer = l.customer?.name ?? l.workOrder?.customer.name ?? '';
      const ticket = l.workOrder?.salesTickets[0];
      return {
        id: `po:${code}`,
        code,
        status: billed ? 'BILLED_BACK' : 'RECORDED',
        statusLabel: billed ? 'BILLED BACK' : 'RECORDED',
        vendor: text(l.vendorName).toUpperCase(),
        type: text(l.purchaseType || l.poKind).toUpperCase(),
        employs: customer ? `${employee} / ${customer.toUpperCase()}` : employee,
        employsName: employee,
        employsCompany: customer.toUpperCase(),
        approvedBy: text(l.approvedBy).toUpperCase(),
        customerName: customer,
        workOrderId: l.workOrder?.id ?? null,
        workOrderCode: l.workOrder?.code ?? null,
        ticketId: ticket?.id ?? '',
        ticketCode: text(l.salesTicketNumber) || ticket?.code || '',
        amount: 0,
        amountLabel: '',
        note: null as string | null,
        received: null as boolean | null,
        billBack: billed,
        overThreshold: false,
        dateLabel: l.poDate?.toISOString().slice(0, 10) ?? null,
        items: [] as string[],
      };
    }
    for (const l of lines) {
      const code = text(l.poNumber) || text(l.submissionNumber) || l.code;
      const row = byCode.get(code) ?? toRow(l, code);
      byCode.set(code, row);
      const item = text(l.itemDescription);
      if (item) row.items.push(l.quantity != null ? `${Number(l.quantity)} × ${item}` : item);
      row.amount +=
        l.lineTotal != null
          ? Number(l.lineTotal)
          : Number(l.quantity ?? 0) * Number(l.unitPrice ?? 0);
    }
    return [...byCode.values()].map(({ items, ...row }) => ({
      ...row,
      itemsLabel: items.join(' · ') || null,
      amount: Math.round(row.amount * 100) / 100,
      amountLabel: moneyLabel(row.amount),
      overThreshold: row.amount >= 3000,
    }));
  }

  /** The client's vendor purchase order forms (supplement v7.11), newest first, one row per submission. */
  private async clientPurchaseOrders() {
    const rows = await this.prisma.$queryRaw<
      Array<{ sub: string; date: string; type: string; f: Record<string, string>; woId: string | null; woCode: string | null; customer: string | null; ticketId: string | null; ticketCode: string | null }>
    >`
      SELECT h.payload->>'submission_number' sub, h.payload->>'submission_date' date, h.payload->>'purchase_type' type,
             h.payload->'fields' f, w.id "woId", w.code "woCode", c.name customer, t.id "ticketId", t.code "ticketCode"
      FROM "HandoffRecord" h
      LEFT JOIN "WorkOrder" w ON w.code = NULLIF(h.payload->>'wo_number', '')
      LEFT JOIN "Customer" c ON c.id = w."customerId"
      LEFT JOIN LATERAL (SELECT id, code FROM "SalesTicket" s WHERE s."workOrderId" = w.id AND s."archivedAt" IS NULL LIMIT 1) t ON true
      WHERE h.dataset = 'supp_vendor_purchase_orders'
      ORDER BY h.payload->>'submission_date' DESC, h.payload->>'submission_number' DESC`;
    const num = (value: unknown) => Number(String(value ?? '').replace(/[$,\s]/g, '')) || 0;
    const text = (value: unknown) => String(value ?? '').trim();
    const byCode = new Map<string, ReturnType<typeof toRow>>();
    function toRow(r: (typeof rows)[0]) {
      const billed = text(r.f['HAS THIS BEEN BILLED BACK TO A CUSTOMER?'] || r.f['HAVE YOU BILLED THIS BACK TO THE CUSTOMER?']).toUpperCase();
      const employee = text(r.f['EMPLOYEE NAME']).toUpperCase();
      const company = (r.customer ?? '').toUpperCase();
      return {
        id: `supp:${r.sub}`,
        code: r.sub,
        status: billed === 'YES' ? 'BILLED_BACK' : 'RECORDED',
        statusLabel: billed === 'YES' ? 'BILLED BACK' : 'RECORDED',
        vendor: text(r.f['VENDOR NAME']).toUpperCase(),
        type: text(r.type).toUpperCase(),
        employs: company ? `${employee} / ${company}` : employee,
        employsName: employee,
        employsCompany: company,
        approvedBy: text(r.f['APPROVED BY:']).toUpperCase(),
        customerName: r.customer ?? '',
        workOrderId: r.woId,
        workOrderCode: r.woCode,
        ticketId: r.ticketId ?? '',
        ticketCode: r.ticketCode ?? '',
        amount: 0,
        amountLabel: '',
        note: text(r.f['WHY WAS THIS NOT BILLED TO THE CUSTOMER?'] || r.f['WHY NOT?'] || r.f['COMMENTS']) || null,
        received: null as boolean | null,
        dateLabel: text(r.date).slice(0, 10) || null,
        billBack: billed === 'YES',
        overThreshold: false,
      };
    }
    for (const r of rows) {
      const row = byCode.get(r.sub) ?? toRow(r);
      byCode.set(r.sub, row);
      // A form row holds up to three priced lines; older forms only have a cost.
      const lines = num(r.f['TOTAL']) + num(r.f['TOTAL.1']) + num(r.f['TOTAL.2']);
      row.amount += lines || num(r.f['COST']) || num(r.f['COST OF ITEM']);
    }
    return [...byCode.values()].map((row) => ({
      ...row,
      amount: Math.round(row.amount * 100) / 100,
      amountLabel: moneyLabel(row.amount),
      overThreshold: row.amount >= 3000,
    }));
  }

  /** App-made PO codes: PO-APP-0001 upward, from POs already stored on tickets. */
  private async nextAppPoCode() {
    const [row] = await this.prisma.$queryRaw<Array<{ n: number }>>`
      SELECT COALESCE(SUM(jsonb_array_length("detailPacket"->'vendorPos'->'items')), 0)::int AS n
      FROM "SalesTicket" WHERE jsonb_typeof("detailPacket"->'vendorPos'->'items') = 'array'`;
    return `PO-APP-${String((row?.n ?? 0) + 1).padStart(4, '0')}`;
  }

  async createPurchaseOrder(dto: {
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
  }) {
    if (!dto.vendor?.trim() || !dto.description?.trim()) {
      throw new BadRequestException('Vendor and description are required');
    }

    let ticket = dto.ticketId
      ? await this.prisma.salesTicket.findFirst({
          where: { id: dto.ticketId, archivedAt: null },
          include: {
            customer: { select: { name: true } },
            workOrder: { select: { id: true, code: true } },
            employee: { select: { firstName: true, lastName: true } },
          },
        })
      : null;

    if (!ticket && dto.workOrderId) {
      ticket = await this.prisma.salesTicket.findFirst({
        where: {
          archivedAt: null,
          OR: [
            { workOrderId: dto.workOrderId },
            { workOrder: { code: dto.workOrderId } },
          ],
        },
        include: {
          customer: { select: { name: true } },
          workOrder: { select: { id: true, code: true } },
          employee: { select: { firstName: true, lastName: true } },
        },
      });
    }

    if (!ticket) {
      ticket = await this.prisma.salesTicket.findFirst({
        where: { archivedAt: null },
        orderBy: { updatedAt: 'desc' },
        include: {
          customer: { select: { name: true } },
          workOrder: { select: { id: true, code: true } },
          employee: { select: { firstName: true, lastName: true } },
        },
      });
    }
    if (!ticket) throw new NotFoundException('No sales ticket available for PO');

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
      qty: Number(l.qty) || 1,
      unitPrice: Number(l.unitPrice) || 0,
      total: Math.round((Number(l.qty) || 1) * (Number(l.unitPrice) || 0) * 100) / 100,
    }));
    const subtotal = lines.reduce((s, l) => s + l.total, 0);
    const markup = dto.markupPct ?? 15;
    const billable =
      Math.round(subtotal * (1 + markup / 100) * 100) / 100;
    const overThreshold = subtotal >= 1000;

    const code = await this.nextAppPoCode();
    const tech = techLabel(ticket.employee);

    const po: PoStored = {
      code,
      status: overThreshold ? 'NEEDS_REVIEW' : 'APPROVED',
      amount: subtotal,
      vendor: asciiSafe(dto.vendor.trim().toUpperCase()),
      type: asciiSafe((dto.category ?? 'CONSUMABLES').toUpperCase()),
      employs: tech,
      employsCompany: ticket.customer.name.toUpperCase(),
      approvedBy: overThreshold
        ? 'NOT SUBMITTED'
        : ticket.customer.name.toUpperCase(),
      received: dto.received !== false,
      billBack: dto.billBack !== false,
      overThreshold,
      workOrderId: ticket.workOrderId,
      workOrderCode: ticket.workOrder?.code ?? null,
      ticketId: ticket.id,
      ticketCode: ticket.code,
      customerName: ticket.customer.name,
      orderDate: dto.orderDate ?? new Date().toISOString().slice(0, 10),
      category: asciiSafe((dto.category ?? 'CONSUMABLES').toUpperCase()),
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
        deliveryLocation: dto.deliveryLocation ?? 'YARD',
        receivedBy: dto.receivedBy ?? tech,
        receivedDate: dto.receivedDate ?? null,
        markupPct: markup,
        billableAmount: billable,
        billableAmountLabel: moneyLabel(billable),
        blocksPayroll: dto.blocksPayroll !== false,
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

  async purchaseOrderFormOptions() {
    const [workOrders, tickets, staff] = await Promise.all([
      this.prisma.workOrder.findMany({
        where: { archivedAt: null },
        take: 40,
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          code: true,
          customer: { select: { name: true } },
        },
      }),
      this.prisma.salesTicket.findMany({
        where: { archivedAt: null },
        take: 40,
        orderBy: { updatedAt: 'desc' },
        select: { id: true, code: true },
      }),
      this.prisma.employee.findMany({
        where: { archivedAt: null, status: 'ACTIVE', NOT: NOT_STAFF },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        select: { firstName: true, lastName: true },
      }),
    ]);

    return {
      data: {
        vendors: [
          'AIRGAS',
          'GRAINGER',
          'INDUSTRIAL SCIENTIFIC',
          'FASTENAL',
          'PRAXAIR',
        ],
        categories: [
          'CONSUMABLES',
          'PPE',
          'CALIBRATION GAS',
          'EQUIPMENT',
          'HARDWARE',
        ],
        deliveryLocations: ['YARD', 'JOB SITE', 'WAREHOUSE'],
        receivers: [...new Set(staff.map((e) => techLabel(e)).filter((v) => v !== '—'))],
        markupOptions: [0, 10, 15, 20],
        workOrders: workOrders.map((w) => ({
          id: w.id,
          code: w.code,
          customerName: w.customer.name,
        })),
        salesTickets: tickets.map((t) => ({ id: t.id, code: t.code })),
        nextPoCode: await this.nextAppPoCode(),
      },
    };
  }

  async netsuiteOverview() {
    const [tickets, linked] = await Promise.all([
      findAllTickets(this.prisma, {
        where: { archivedAt: null },
        include: {
          customer: { select: { name: true } },
          workOrder: { select: { id: true, code: true, serviceDate: true, location: { select: { name: true } } } },
        },
      }),
      linkedTicketHours(this.prisma),
    ]);

    const items = tickets.map((t) => {
      const amount = money(t.invoicedTotal ?? t.amount ?? t.submittedValue);
      const ns = (t.netsuiteStatus ?? 'NOT_SENT').toUpperCase();
      // "NOT_SENT" contains "SENT": only SENT_* statuses mean the ticket was exported.
      const sent = ns.startsWith('SENT');
      const { recon } = this.ticketHours(t, linked);
      const approvedUnsent =
        ns === 'READY_TO_SEND' ||
        (ns === 'NOT_SENT' &&
          (t.status === 'APPROVED' || t.approvalStatus === 'APPROVED'));
      const exportStatus =
        recon === 'NOT_RECONCILED'
          ? 'NOT RECONCILED'
          : recon.includes('UNDER')
            ? 'UNDER BILLED'
            : recon.includes('OVER')
              ? 'OVER BILLED'
              : recon.includes('NOT') || recon.includes('MISSING')
                ? 'NOT BILL'
                : 'BILLED';
      const failed = ns.includes('FAIL') || exportStatus === 'NOT BILL' || exportStatus === 'OVER BILLED';
      // Only a reconciled ticket (billed hours = worked hours) is ready: the billing screen's rule.
      const ready = approvedUnsent && !failed && exportStatus === 'BILLED';
      const action =
        sent
          ? 'CORRECT'
          : ready
            ? 'READY'
            : ns.includes('CORRECT')
              ? 'CORRECT'
              : 'PENDING';
      const loc = t.locationLabel ?? t.workOrder?.location?.name ?? '';
      const locParts = loc.split(/[\/·-]/).map((s) => s.trim()).filter(Boolean);

      return {
        id: t.id,
        code: t.code,
        workOrderId: t.workOrderId,
        workOrderCode: t.workOrder?.code ?? null,
        workOrderYear: woYear(t.workOrder?.serviceDate),
        customerName: t.customer.name,
        locationLabel: t.locationLabel,
        locationWell: locParts[0] ?? (loc || null),
        locationField: locParts[1] ?? '',
        serviceDate: t.jobDateLabel ?? t.workOrder?.serviceDate?.toISOString().slice(0, 10) ?? '—',
        hoursLabel: `${hours(t.billedHours ?? t.submittedHours).toFixed(1)}${
          hours(t.deltaHours)
            ? ` (${hours(t.deltaHours) >= 0 ? '+' : ''}${hours(t.deltaHours).toFixed(1)})`
            : ''
        }`,
        amount,
        amountLabel: moneyLabel(amount),
        // No NetSuite transaction id is stored for tickets yet (nothing exported).
        netsuiteIdLabel: null,
        approvalStatus: t.approvalStatus,
        netsuiteStatus: ns,
        netsuiteLabel: ns
          .replace(/_/g, ' ')
          .replace('SENT INVOICE', 'SENT - INVOICE'),
        exportStatus,
        actionStatus: action,
        workflowStep: t.workflowStep,
        stMissing: recon.includes('MISSING') || recon === 'NOT_BILL',
        ready,
        sent,
        failed,
        serviceTime: t.workOrder?.serviceDate?.getTime() ?? 0,
      };
    });
    // Ready tickets first so they are not buried, then newest WO service date.
    items.sort((x, y) => Number(y.ready) - Number(x.ready) || y.serviceTime - x.serviceTime);

    const ready = items.filter((i) => i.ready);
    const sent = items.filter((i) => i.sent);
    const corrected = items.filter((i) =>
      i.netsuiteStatus.includes('CORRECTED'),
    );
    const failed = items.filter((i) => i.failed);
    const readyValue = ready.reduce((s, i) => s + i.amount, 0);
    const sentValue = sent.reduce((s, i) => s + i.amount, 0);

    return {
      data: {
        kpis: {
          ready: ready.length,
          readyValue: Math.round(readyValue),
          readyValueLabel: moneyLabel(
            Math.round(readyValue),
          ),
          sent: sent.length,
          sentValueLabel: moneyLabel(
            Math.round(sentValue),
          ),
          corrected: corrected.length,
          correctedMeta: 'HELD FROM EXPORT',
          failed: failed.length,
          failedMeta: failed.length ? 'NOT BILL, OVER BILLED OR FAILED' : 'NONE',
        },
        items,
      },
    };
  }

  async markNetsuiteSent(id: string) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');

    const updated = await this.prisma.salesTicket.update({
      where: { id: row.id },
      data: {
        netsuiteStatus: 'SENT_INVOICE',
        workflowStep: 'SENT_TO_NETSUITE',
      },
    });

    return {
      data: {
        id: updated.id,
        code: updated.code,
        netsuiteStatus: updated.netsuiteStatus,
        workflowStep: updated.workflowStep,
      },
    };
  }

  async exportAllReady() {
    const overview = await this.netsuiteOverview();
    const ready = overview.data.items.filter((i) => i.ready);
    let count = 0;
    for (const row of ready.slice(0, 25)) {
      await this.markNetsuiteSent(row.id);
      count += 1;
    }
    return {
      data: {
        exported: count,
        message: `Exported ${count} ticket(s) to NetSuite`,
      },
    };
  }

  async netsuiteError(id: string) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
      include: {
        customer: { select: { name: true } },
        workOrder: { select: { id: true, code: true } },
      },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');

    const packet = this.packet(row);
    const amount = money(row.invoicedTotal ?? row.amount ?? row.submittedValue);
    const digits = row.code.replace(/\D/g, '') || '00000';
    // Only what was recorded on the ticket; nothing filled in.
    const recorded = packet.netsuiteError ?? null;
    const attempts = typeof recorded?.attempts === 'number' ? recorded.attempts : 0;
    const followUp = recorded?.followUp === true;
    const errorCode = recorded?.code ?? '—';
    const message = recorded?.message ?? 'NO NETSUITE ERROR RECORDED';

    return {
      data: {
        id: row.id,
        code: row.code,
        title: `NETSUITE ERROR · ${row.code}`,
        status: recorded ? 'FAILED' : 'NO ERROR',
        occurredLabel: attempts ? `${attempts} ATTEMPT${attempts === 1 ? '' : 'S'}` : '—',
        salesTicket: row.code,
        workOrder: row.workOrder?.code ?? '—',
        workOrderId: row.workOrderId,
        customer: row.customer.name.toUpperCase(),
        errorCode,
        message,
        syncLog: Array.isArray(recorded?.syncLog) ? recorded.syncLog : [],
        affected: {
          invoice: `INV-${digits} - ${moneyLabel(amount)}`,
          lineItems: Array.isArray(packet.lineItems) ? packet.lineItems.length : 0,
          netsuiteResult: 'NOT CREATED',
        },
        resolution: [
          'MAP THE CUSTOMER TO A NETSUITE CUSTOMER ID (SETTINGS - NETSUITE - CUSTOMER SYNC)',
          'VERIFY ITEM MAPPING FOR SITE SAFETY',
          'RETRY THE SEND',
        ],
        followUp,
        attempts,
      },
    };
  }

  async markNetsuiteFollowUp(id: string) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');
    const packet = this.packet(row);
    packet.netsuiteError = {
      ...(packet.netsuiteError ?? {}),
      followUp: true,
    };
    await this.prisma.salesTicket.update({
      where: { id: row.id },
      data: { detailPacket: packet as Prisma.InputJsonValue },
    });
    return this.netsuiteError(row.id);
  }

  async retryNetsuiteSend(id: string) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
      include: { customer: { select: { name: true, netsuiteId: true } } },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');

    const packet = this.packet(row);
    const attempts =
      (typeof packet.netsuiteError?.attempts === 'number'
        ? packet.netsuiteError.attempts
        : 0) + 1;
    const mapped =
      Boolean(row.customer.netsuiteId) || packet.netsuiteError?.customerMapped === true;

    if (!mapped) {
      packet.netsuiteError = {
        ...(packet.netsuiteError ?? {}),
        attempts,
        message: 'CUSTOMER NETSUITE ID NOT MAPPED',
        followUp: packet.netsuiteError?.followUp === true,
        syncLog: [
          {
            when: new Date().toLocaleTimeString('en-US', {
              hour: 'numeric',
              minute: '2-digit',
              hour12: true,
            }).toUpperCase().replace(' ', ''),
            text: `ATTEMPT ${attempts} FAILED · CUSTOMER NOT MAPPED`,
          },
          ...(Array.isArray(packet.netsuiteError?.syncLog)
            ? packet.netsuiteError.syncLog
            : []),
        ],
      };
      await this.prisma.salesTicket.update({
        where: { id: row.id },
        data: {
          detailPacket: packet as Prisma.InputJsonValue,
          netsuiteStatus: 'NOT_SENT',
        },
      });
      const detail = await this.netsuiteError(row.id);
      return {
        data: {
          ...detail.data,
          ok: false,
          message: 'Retry failed - customer has no NetSuite ID',
        },
      };
    }

    await this.markNetsuiteSent(row.id);
    return {
      data: {
        ok: true,
        message: `${row.code} sent to NetSuite`,
        id: row.id,
        code: row.code,
      },
    };
  }
}
