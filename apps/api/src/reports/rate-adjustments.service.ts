import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { yardDayRangeWhere, yardYmd } from '../common/utils/yard-time.util';
import { PrismaService } from '../prisma/prisma.service';
import { ExportService } from '../common/services/export.service';
import { RateAdjustmentsQueryDto } from './dto/rate-adjustments.dto';

function money(n: Prisma.Decimal | number | null | undefined) {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function moneySigned(n: number) {
  const abs = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n > 0) return `+$${abs}`;
  if (n < 0) return `-$${abs}`;
  return `$${abs}`;
}

function shortName(first?: string | null, last?: string | null) {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (f && l) return `${f[0]!.toUpperCase()}. ${l.toUpperCase()}`;
  return (l || f || '—').toUpperCase();
}

const ROW = {
  salesTicket: {
    select: {
      id: true, code: true,
      customer: { select: { id: true, name: true } },
      employee: { select: { firstName: true, lastName: true } },
    },
  },
} satisfies Prisma.SalesTicketOfficeLineInclude;
type Row = Prisma.SalesTicketOfficeLineGetPayload<{ include: typeof ROW }>;

@Injectable()
export class RateAdjustmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly exportService: ExportService,
  ) {}

  private buildWhere(query: RateAdjustmentsQueryDto): Prisma.SalesTicketOfficeLineWhereInput {
    const q = query.q?.trim() ? { contains: query.q.trim(), mode: 'insensitive' as const } : null;
    return {
      AND: query.from || query.to ? yardDayRangeWhere('createdAt', query.from?.slice(0, 10) || '1900-01-01', query.to?.slice(0, 10) || '2999-12-31') : [],
      createdById: query.adjustedById?.trim() || undefined,
      salesTicket: { archivedAt: null, customerId: query.customerId?.trim() || undefined },
      ...(q
        ? {
            OR: [
              { reason: q },
              { createdByName: q },
              { salesTicket: { OR: [{ code: q }, { serviceItem: q }, { customer: { name: q } }, { employee: { OR: [{ firstName: q }, { lastName: q }] } }] } },
            ],
          }
        : {}),
    };
  }

  private mapRow(row: Row) {
    const { salesTicket: ticket } = row;
    const delta = money(row.amount);
    return {
      id: row.id,
      ticketId: ticket.id,
      date: row.createdAt.toISOString(),
      dateLabel: yardYmd(row.createdAt),
      ticketCode: ticket.code,
      customerId: ticket.customer.id,
      customerName: ticket.customer.name,
      technician: ticket.employee
        ? shortName(ticket.employee.firstName, ticket.employee.lastName)
        : '—',
      kind: row.kind === 'DISCOUNT' ? 'Discount' : 'Correction',
      delta,
      deltaLabel: moneySigned(delta),
      deltaTone: delta < 0 ? 'neg' : delta > 0 ? 'pos' : 'neutral',
      reason: row.reason,
      adjustedBy: row.createdByName,
      adjustedById: row.createdById,
      /** When it was taken off again; it no longer counts in the ticket. */
      takenOffAt: row.removedAt?.toISOString() ?? null,
      takenOffBy: row.removedByName,
    };
  }

  async options() {
    const [customers, adjusters] = await Promise.all([
      this.prisma.customer.findMany({
        where: {
          archivedAt: null,
          salesTickets: { some: { officeLines: { some: {} } } },
        },
        orderBy: { name: 'asc' },
        take: 200,
        select: { id: true, name: true },
      }),
      this.prisma.salesTicketOfficeLine.findMany({
        where: { createdById: { not: null }, salesTicket: { archivedAt: null } },
        distinct: ['createdById'],
        select: { createdById: true, createdByName: true },
      }),
    ]);

    const adjusterOpts = adjusters
      .map((a) => ({ value: a.createdById!, label: a.createdByName.toUpperCase() }))
      .sort((a, b) => a.label.localeCompare(b.label));

    return {
      data: {
        customers: [
          { value: '', label: 'Any' },
          ...customers.map((c) => ({
            value: c.id,
            label: c.name.toUpperCase(),
          })),
        ],
        adjustedBy: [{ value: '', label: 'Any' }, ...adjusterOpts],
        deltaThresholds: [
          { value: '', label: 'Any' },
          { value: '100', label: '$100+' },
          { value: '250', label: '$250+' },
          { value: '500', label: '$500+' },
          { value: '1000', label: '$1,000+' },
        ],
      },
    };
  }

  /** Every correction and discount the office put on a ticket. Ones taken off again are listed, but not counted. */
  async report(query: RateAdjustmentsQueryDto) {
    const rowsRaw = await this.prisma.salesTicketOfficeLine.findMany({ where: this.buildWhere(query), include: ROW });

    let rows = rowsRaw.map((r) => this.mapRow(r));

    const threshold =
      query.deltaThreshold != null && Number.isFinite(query.deltaThreshold)
        ? Math.abs(Number(query.deltaThreshold))
        : 0;
    if (threshold > 0) {
      rows = rows.filter((r) => Math.abs(r.delta) >= threshold);
    }

    const sort = query.sort ?? 'date';
    const dir = query.direction === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sort === 'delta') return (a.delta - b.delta) * dir;
      if (sort === 'customer')
        return a.customerName.localeCompare(b.customerName) * dir;
      if (sort === 'ticket')
        return a.ticketCode.localeCompare(b.ticketCode) * dir;
      return a.date.localeCompare(b.date) * dir;
    });

    const live = rows.filter((r) => !r.takenOffAt);
    const count = live.length;
    const tickets = new Set(live.map((r) => r.ticketId)).size;
    const netImpact = Math.round(live.reduce((s, r) => s + r.delta, 0) * 100) / 100;
    const largest = live.reduce<(typeof rows)[0] | null>((best, r) => {
      if (!best) return r;
      return Math.abs(r.delta) > Math.abs(best.delta) ? r : best;
    }, null);

    const byAdjuster = new Map<string, number>();
    for (const r of live) {
      byAdjuster.set(r.adjustedBy, (byAdjuster.get(r.adjustedBy) ?? 0) + 1);
    }
    let topAdjuster = '—';
    let topCount = 0;
    for (const [name, c] of byAdjuster) {
      if (c > topCount) {
        topCount = c;
        topAdjuster = name;
      }
    }

    return {
      data: {
        kpis: {
          adjustmentsThisCycle: count,
          adjustmentsMeta: rows.length > count ? `${rows.length - count} more taken off again` : 'On tickets now',
          totalDollarImpact: netImpact,
          totalDollarImpactLabel: moneySigned(netImpact),
          totalDollarImpactMeta: `Net across ${tickets} ticket${tickets === 1 ? '' : 's'}`,
          largestAdjustment: largest?.delta ?? 0,
          largestAdjustmentLabel: largest
            ? moneySigned(largest.delta)
            : '$0.00',
          largestAdjustmentMeta: largest?.ticketCode ?? '—',
          mostAdjustmentsBy: topAdjuster,
          mostAdjustmentsMeta: `${topCount} adjustment${topCount === 1 ? '' : 's'}`,
        },
        rows,
        total: rows.length,
      },
    };
  }

  async exportCsv(query: RateAdjustmentsQueryDto) {
    const { data } = await this.report(query);
    const csv = this.exportService.toCsv(data.rows, [
      { key: 'date', header: 'Date', value: (r) => r.dateLabel },
      { key: 'ticket', header: 'Ticket', value: (r) => r.ticketCode },
      { key: 'customer', header: 'Customer', value: (r) => r.customerName },
      { key: 'tech', header: 'Technician', value: (r) => r.technician },
      { key: 'kind', header: 'Type', value: (r) => r.kind },
      { key: 'delta', header: 'Amount', value: (r) => r.deltaLabel },
      { key: 'reason', header: 'Reason', value: (r) => r.reason },
      { key: 'by', header: 'By', value: (r) => r.adjustedBy },
      { key: 'off', header: 'Taken off', value: (r) => r.takenOffAt },
      { key: 'offBy', header: 'Taken off by', value: (r) => r.takenOffBy },
    ]);
    return {
      data: {
        csv,
        filename: `ticket-adjustments-${new Date().toISOString().slice(0, 10)}.csv`,
      },
    };
  }
}
