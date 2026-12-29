import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CloseoutStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { isClientRecord } from '../../common/client-record';
import { JobFlowService } from '../../crm/work-orders/job-flow.service';
import { MobileSettingsLink } from '../../mobile/mobile-settings-link.service';
import { assignmentOf, tell } from '../../mobile/notices';
import { CloseoutDecisionDto, CloseoutListQueryDto } from './dto/closeout.dto';
import {
  PO_APPROVAL_THRESHOLD,
  poLineAmounts,
} from '../../operations/common/po-total';

type FlagItem = { code: string; message: string };
type TimeRow = {
  technician: string;
  clocked: number;
  billable: number | null;
  nonBillable: number | null;
};
type FormItem = { name: string; status: 'SUBMITTED' | 'MISSING' };
type PhotoItem = { label: string; locked?: boolean; url?: string };
type SalesLine = { item: string; hours: number | null; total: number };
type PoItem = {
  code: string;
  label: string;
  amount: number;
  overThreshold: boolean;
};

function money(n: Prisma.Decimal | number | null | undefined) {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function shortName(first?: string | null, last?: string | null) {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (f && l) return `${f[0]!.toUpperCase()}. ${l.toUpperCase()}`;
  return (l || f || '—').toUpperCase();
}

function displayUser(user: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  if (name) return name;
  return user.email?.split('@')[0] ?? 'Admin';
}

function formatAge(d: Date) {
  const hours = Math.max(
    0,
    Math.floor((Date.now() - d.getTime()) / 3_600_000),
  );
  if (hours < 24) return `${hours} HR${hours === 1 ? '' : 'S'} AGO`;
  // Whole days, like the Oldest KPI.
  const days = Math.floor(hours / 24);
  return `${days} DAY${days === 1 ? '' : 'S'} AGO`;
}

function formatServiceDate(d: Date | null | undefined) {
  if (!d) return '—';
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
}

function formatSubmittedAt(d: Date) {
  return (
    d
      .toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'America/Chicago',
      })
      .replace(',', '')
      .toUpperCase() + ' CT'
  );
}

function relativeActionedAgo(d: Date | null | undefined) {
  if (!d) return 'just now';
  const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60_000));
  if (mins < 1) return 'just now';
  if (mins === 1) return '1 minute ago';
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours === 1) return '1 hour ago';
  if (hours < 48) return `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

@Injectable()
export class CloseoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly link: MobileSettingsLink,
    private readonly flow: JobFlowService,
  ) {}

  private include = {
    customer: { select: { id: true, name: true } },
    workOrder: {
      select: {
        id: true,
        code: true,
        title: true,
        category: true,
        amount: true,
        location: { select: { name: true } },
      },
    },
    submittedBy: {
      select: { id: true, firstName: true, lastName: true },
    },
  } as const;

  private mapList(row: {
    id: string;
    flagCount: number;
    submittedAt: Date;
    status: CloseoutStatus;
    locationLabel: string | null;
    customer: { name: string };
    workOrder: { code: string };
    submittedBy: { firstName: string; lastName: string } | null;
  }) {
    const customerShort = row.customer.name
      .replace(/\s+(Energy|Well Services|Co\.|LLC|Inc\.?)$/i, '')
      .trim()
      .toUpperCase();
    return {
      id: row.id,
      workOrderCode: row.workOrder.code,
      customerShort,
      customerName: row.customer.name,
      technician: row.submittedBy
        ? shortName(row.submittedBy.firstName, row.submittedBy.lastName)
        : '—',
      ageLabel: formatAge(row.submittedAt),
      flagCount: row.flagCount,
      status: row.status,
      locationLabel: row.locationLabel,
    };
  }

  private mapDetail(
    row: {
      id: string;
      workOrderId: string;
      customerId: string;
      submittedById: string | null;
      submittedAt: Date;
      serviceDate: Date | null;
      status: CloseoutStatus;
      locationLabel: string | null;
      flagCount: number;
      flags: unknown;
      avgDistanceMi: Prisma.Decimal | null;
      timeRows: unknown;
      forms: unknown;
      photos: unknown;
      salesLines: unknown;
      salesTotal: Prisma.Decimal | null;
      purchaseOrders: unknown;
      salesTicketId: string | null;
      submissionNote: string | null;
      decisionNote: string | null;
      decidedAt: Date | null;
      decidedByName: string | null;
      customer: { id: string; name: string };
      workOrder: {
        id: string;
        code: string;
        title: string | null;
        category: string | null;
        amount: Prisma.Decimal | null;
        location: { name: string } | null;
      };
      submittedBy: { id: string; firstName: string; lastName: string } | null;
    },
  ) {
    const flags = asArray<FlagItem>(row.flags);
    const timeRows = asArray<TimeRow>(row.timeRows);
    const forms = asArray<FormItem>(row.forms);
    const photos = asArray<PhotoItem>(row.photos);
    const salesLines = asArray<SalesLine>(row.salesLines);
    const purchaseOrders = asArray<PoItem>(row.purchaseOrders);
    const tech = row.submittedBy
      ? shortName(row.submittedBy.firstName, row.submittedBy.lastName)
      : '—';
    const location =
      row.locationLabel ||
      row.workOrder.location?.name ||
      row.workOrder.title ||
      '—';

    return {
      id: row.id,
      workOrderId: row.workOrderId,
      workOrderCode: row.workOrder.code,
      customerId: row.customerId,
      customerName: row.customer.name,
      locationLabel: location,
      headerLabel: `${row.workOrder.code} · ${row.customer.name} · ${location}`,
      serviceDateLabel: formatServiceDate(row.serviceDate),
      submittedBy: tech,
      submittedAtLabel: formatSubmittedAt(row.submittedAt),
      status: row.status,
      flagCount: row.flagCount,
      flags,
      avgDistanceMi: row.avgDistanceMi != null ? money(row.avgDistanceMi) : null,
      timeRows,
      forms,
      photos,
      salesLines: salesLines.map((l) => ({
        ...l,
        totalLabel: `$${l.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        hoursLabel: l.hours == null ? '—' : l.hours.toFixed(1),
      })),
      salesTotal: money(row.salesTotal),
      salesTotalLabel: `$${money(row.salesTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      purchaseOrders: purchaseOrders.map((p) => ({
        ...p,
        amountLabel: `$${p.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      })),
      salesTicketId: row.salesTicketId,
      submissionNote: row.submissionNote,
      decisionNote: row.decisionNote,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decidedByName: row.decidedByName,
      actionedAgo:
        row.status !== CloseoutStatus.PENDING
          ? relativeActionedAgo(row.decidedAt)
          : null,
    };
  }

  /**
   * Flags and packet sections from this work order's own records only: its time entries, its sales ticket, its
   * purchase orders and its required forms. A section with no records stays empty; nothing is filled in.
   */
  buildPacket(input: {
    ticket: {
      id: string;
      submittedHours: Prisma.Decimal;
      submittedValue: Prisma.Decimal;
      serviceItem: string;
      adjustedValue: Prisma.Decimal | null;
    } | null;
    timeEntries: Array<{
      hours: Prisma.Decimal;
      billableHours: Prisma.Decimal | null;
      nonBillableHours: Prisma.Decimal | null;
      employee: { firstName: string; lastName: string };
      clockInDistanceMi: number | null;
    }>;
    purchaseOrders: Array<{
      code: string;
      poNumber: string | null;
      vendorName: string | null;
      itemDescription: string | null;
      lineTotal: Prisma.Decimal | null;
      quantity?: Prisma.Decimal | null;
      unitPrice?: Prisma.Decimal | null;
    }>;
    requiredForms: string[];
    missingForms: string[];
  }) {
    const flags: FlagItem[] = [];
    const workedHours = input.timeEntries.reduce((s, e) => s + money(e.hours), 0);
    if (input.ticket && input.timeEntries.length) {
      const ticketHours = money(input.ticket.submittedHours);
      if (Math.abs(workedHours - ticketHours) >= 0.5) {
        const delta = Math.round((ticketHours - workedHours) * 10) / 10;
        flags.push({
          code: 'HOURS_VARIANCE',
          message: `Hours variance: ${workedHours.toFixed(1)} H worked vs ${ticketHours.toFixed(1)} H on ticket (${delta >= 0 ? '+' : ''}${delta.toFixed(1)} H)`,
        });
      }
    }

    // Same threshold as the PO list and form. shortcut: not a client setting yet (client question); move it to Settings when it is.
    const poThreshold = PO_APPROVAL_THRESHOLD;
    // Old client forms repeat the whole PO total on every item row: each row's own money, per PO.
    const byPo = new Map<string, typeof input.purchaseOrders>();
    for (const po of input.purchaseOrders) byPo.set(po.poNumber || po.code, [...(byPo.get(po.poNumber || po.code) ?? []), po]);
    const lineAmount = new Map<(typeof input.purchaseOrders)[number], number>();
    for (const rows of byPo.values()) poLineAmounts(rows).forEach((v, i) => lineAmount.set(rows[i], Math.round(v * 100) / 100));
    const purchaseOrders: PoItem[] = input.purchaseOrders.map((po) => {
      const amount = lineAmount.get(po) ?? money(po.lineTotal);
      const over = amount > poThreshold;
      return {
        code: po.poNumber || po.code,
        label: `${po.vendorName || po.itemDescription || '—'}${over ? ' (Over Threshold)' : ''}`.toUpperCase(),
        amount,
        overThreshold: over,
      };
    });
    for (const po of purchaseOrders) {
      if (po.overThreshold) {
        flags.push({
          code: 'PO_OVER_THRESHOLD',
          message: `PO over threshold: ${po.code} $${po.amount.toLocaleString('en-US')} exceeds the $${poThreshold.toLocaleString('en-US')} limit`,
        });
      }
    }
    for (const name of input.missingForms) {
      flags.push({ code: 'FORM_MISSING', message: `${name} not submitted` });
    }

    const timeRows: TimeRow[] = input.timeEntries.map((e) => ({
      technician: shortName(e.employee.firstName, e.employee.lastName),
      clocked: money(e.hours),
      billable: e.billableHours != null ? money(e.billableHours) : null,
      nonBillable: e.nonBillableHours != null ? money(e.nonBillableHours) : null,
    }));

    const distances = input.timeEntries
      .map((e) => e.clockInDistanceMi)
      .filter((d): d is number => d != null && Number.isFinite(d));
    const avgDistanceMi = distances.length
      ? Math.round((distances.reduce((a, b) => a + b, 0) / distances.length) * 10) / 10
      : null;

    const forms: FormItem[] = input.requiredForms.map((name) => ({
      name,
      status: input.missingForms.includes(name) ? 'MISSING' : 'SUBMITTED',
    }));

    // The ticket is one service line; the app stores no line split.
    const salesLines: SalesLine[] = input.ticket
      ? [
          {
            item: input.ticket.serviceItem,
            hours: money(input.ticket.submittedHours),
            total: money(input.ticket.adjustedValue ?? input.ticket.submittedValue),
          },
        ]
      : [];

    return {
      flags,
      flagCount: flags.length,
      avgDistanceMi,
      timeRows,
      forms,
      salesLines,
      purchaseOrders,
      salesTicketId: input.ticket?.id ?? null,
    };
  }

  /** One queue per status (Pending by default; Held and Returned stay open on the HR dashboard too). */
  async overview(query: CloseoutListQueryDto = {}) {
    const status = query.status ?? CloseoutStatus.PENDING;
    const [rows, grouped] = await Promise.all([
      this.prisma.closeoutReview.findMany({
        where: { status },
        orderBy: { submittedAt: 'asc' },
        include: this.include,
        take: 200,
      }),
      this.prisma.closeoutReview.groupBy({
        by: ['status'],
        where: { status: { in: [CloseoutStatus.PENDING, CloseoutStatus.HELD, CloseoutStatus.RETURNED] } },
        _count: { _all: true },
      }),
    ]);
    const counts = Object.fromEntries(grouped.map((g) => [g.status, g._count._all]));

    const openFlags = rows.reduce((s, r) => s + r.flagCount, 0);
    const distances = rows
      .map((r) => (r.avgDistanceMi != null ? money(r.avgDistanceMi) : null))
      .filter((d): d is number => d != null);
    const avgDistance = distances.length
      ? `${(Math.round((distances.reduce((a, b) => a + b, 0) / distances.length) * 10) / 10).toFixed(1)} MI`
      : '—';
    const oldest = rows[0];
    const oldestDays = oldest
      ? Math.max(0, Math.floor((Date.now() - oldest.submittedAt.getTime()) / 86_400_000))
      : 0;

    return {
      data: {
        status,
        kpis: {
          openFlags,
          openMeta: 'Unresolved',
          avgDistance,
          avgMeta: distances.length ? 'Clock-in from job site' : 'No GPS distance recorded',
          oldestFlag: `${oldestDays}D`,
          oldestMeta: 'Awaiting review',
        },
        pending: rows.map((r) => this.mapList(r)),
        pendingCount: counts[CloseoutStatus.PENDING] ?? 0,
        counts: {
          PENDING: counts[CloseoutStatus.PENDING] ?? 0,
          HELD: counts[CloseoutStatus.HELD] ?? 0,
          RETURNED: counts[CloseoutStatus.RETURNED] ?? 0,
        },
      },
    };
  }

  async getOne(id: string) {
    const row = await this.prisma.closeoutReview.findUnique({
      where: { id },
      include: this.include,
    });
    if (!row) throw new NotFoundException('Closeout not found');
    // Every time it was sent and every answer, with the reason: a corrected closeout keeps what was returned and why.
    return { data: { ...this.mapDetail(row), rounds: await this.flow.closeoutRounds(this.prisma, row.workOrderId) } };
  }

  async refreshFlags() {
    const pending = await this.prisma.closeoutReview.findMany({
      where: { status: CloseoutStatus.PENDING },
      include: {
        workOrder: {
          include: {
            salesTickets: {
              where: { archivedAt: null },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    let updated = 0;
    for (const row of pending) {
      const wo = row.workOrder;
      const [timeEntries, purchaseOrders, requiredForms, missingForms] = await Promise.all([
        // Only this job's time, never the technician's other jobs.
        this.prisma.timeEntry.findMany({
          where: { archivedAt: null, duplicateOfId: null, workOrderCode: wo.code },
          orderBy: [{ workDate: 'asc' }, { id: 'asc' }],
          take: 100,
          include: { employee: { select: { firstName: true, lastName: true } } },
        }),
        this.prisma.purchaseOrder.findMany({
          where: { workOrderId: wo.id },
          orderBy: [{ poDate: 'asc' }, { code: 'asc' }],
          take: 50,
        }),
        this.link.requiredFormNames(wo.id, row.customerId),
        this.link.missingFormNames(wo.id, row.customerId),
      ]);
      const packet = this.buildPacket({
        ticket: wo.salesTickets[0] ?? null,
        timeEntries,
        purchaseOrders,
        requiredForms,
        missingForms,
      });

      // The technician's photos, sales total, notes and location stay as submitted.
      await this.prisma.closeoutReview.update({
        where: { id: row.id },
        data: {
          flagCount: packet.flagCount,
          flags: packet.flags,
          avgDistanceMi: packet.avgDistanceMi,
          timeRows: packet.timeRows,
          forms: packet.forms,
          salesLines: packet.salesLines,
          purchaseOrders: packet.purchaseOrders,
          salesTicketId: packet.salesTicketId,
        },
      });
      updated += 1;
    }

    return {
      data: {
        updated,
        message: `Refreshed flags on ${updated} closeout${updated === 1 ? '' : 's'}`,
      },
    };
  }

  async decide(id: string, dto: CloseoutDecisionDto, user: AuthUser) {
    const row = await this.prisma.closeoutReview.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Closeout not found');
    const note = dto.note?.trim() || null;
    if (dto.decision === 'RETURN' && !note) {
      throw new BadRequestException('Give the technician a reason for the return');
    }

    const status =
      dto.decision === 'ACCEPT'
        ? CloseoutStatus.ACCEPTED
        : dto.decision === 'RETURN'
          ? CloseoutStatus.RETURNED
          : CloseoutStatus.HELD;

    const actor = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });

    // The decision, its line in the job's history and, if it was the last thing missing, the job completing: saved together.
    const count = await this.flow.run(async (tx) => {
      await this.flow.lock(tx, row.workOrderId);
      const before = await tx.closeoutReview.findUnique({ where: { id }, select: { status: true, decisionNote: true, submittedById: true, workOrder: { select: { code: true, recordKind: true } } } });
      const decidedAt = new Date();
      // Pending and held closeouts can be decided; the status check and the write are one query.
      const decided = await tx.closeoutReview.updateMany({
        where: { id, status: { in: [CloseoutStatus.PENDING, CloseoutStatus.HELD] } },
        data: {
          status,
          decisionNote: note,
          decidedAt,
          decidedById: user.id,
          decidedByName: actor ? displayUser(actor) : user.email,
        },
      });
      if (!decided.count) return 0;
      const sent = (await this.flow.closeoutRounds(tx, row.workOrderId)).filter((step) => step.action === 'CLOSEOUT_SENT').length;
      await this.flow.note(tx, row.workOrderId, `CLOSEOUT_${status}`, user, { reason: note, new: { round: sent || 1 } });
      // Holding a held closeout again for the same reason is no news.
      const news = before && !(before.status === status && before.decisionNote === note);
      if (news && !isClientRecord('JOB', before.workOrder)) await this.tellSender(tx, user, { id, workOrderId: row.workOrderId, submittedById: before.submittedById, code: before.workOrder.code }, status, note, decidedAt);
      if (status === CloseoutStatus.ACCEPTED) await this.flow.completeIfDone(tx, row.workOrderId, 'CLOSEOUT_ACCEPTED', user);
      return decided.count;
    });
    if (!count) {
      const now = await this.prisma.closeoutReview.findUnique({ where: { id } });
      const who = now?.decidedByName?.trim() || 'Someone';
      const when = relativeActionedAgo(now?.decidedAt);
      throw new BadRequestException({
        code: 'ALREADY_ACTIONED',
        message: `${who} actioned this closeout ${when}.`,
        details: {
          actionedBy: [who],
          actionedAgo: [when],
        },
      });
    }
    return this.getOne(id);
  }

  /** The technician who sent the closeout is told what the office answered. */
  private async tellSender(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    closeout: { id: string; workOrderId: string; submittedById: string | null; code: string },
    status: 'ACCEPTED' | 'RETURNED' | 'HELD',
    note: string | null,
    at: Date,
  ) {
    const { id, workOrderId, submittedById, code } = closeout;
    if (!submittedById) return;
    const text = {
      ACCEPTED: { type: 'CLOSEOUT_ACCEPTED', title: 'Closeout accepted', body: `Your closeout for ${code} was accepted.` },
      RETURNED: { type: 'CLOSEOUT_NEEDS_REVIEW', title: 'Closeout returned', body: `Your closeout for ${code} came back: ${note}`, actionLabel: 'Review' },
      HELD: { type: 'CLOSEOUT_HELD', title: 'Closeout on hold', body: `The office is holding your closeout for ${code}${note ? `: ${note}` : '.'}` },
    }[status];
    const reference = { type: 'CLOSEOUT', id: workOrderId, workOrderId, assignmentId: await assignmentOf(tx, submittedById, workOrderId) };
    await tell(tx, user.id, [{ to: submittedById, thread: `co:${id}`, at, ...text, reference }]);
  }
}
