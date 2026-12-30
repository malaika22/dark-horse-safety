import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CompliancePacket, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  yardDayRangeWhere,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { csvCell } from '../../hr/payroll-review/payroll-review.service';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const PACKET_TYPE = 'Monthly Safety';

export type Actor = { id: string; name: string };
type Period = ReturnType<typeof parsePeriod>;

/** A yard (Texas) month "YYYY-MM": its label, first and last day, and the stored period bounds (UTC midnights). */
export function parsePeriod(
  period: string | undefined,
  todayYmd = yardTodayYmd(),
) {
  const ym = period?.trim() || todayYmd.slice(0, 7);
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym);
  if (!m) throw new BadRequestException('period must be a month, YYYY-MM');
  const year = Number(m[1]);
  const month = Number(m[2]);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  const last = new Date(end.getTime() - 86_400_000).toISOString().slice(0, 10);
  return {
    period: ym,
    label: `${MONTHS[month - 1]} ${year}`,
    first: `${ym}-01`,
    last,
    start,
    end,
    future: ym > todayYmd.slice(0, 7),
  };
}

/** One record a packet lists: a form filed on one of the customer's work orders in the month (as on the WO Forms tab). */
export type PacketLine = {
  workOrder: string;
  serviceDate: string;
  record: string;
  number: string;
  date: string;
};

export type PacketContents = {
  workOrders: number;
  jsas: number;
  permits: number;
  otherForms: number;
  airQualityReports: number;
  siteEquipmentInspections: number;
};

export function countContents(
  workOrders: number,
  lines: PacketLine[],
): PacketContents {
  const c = {
    workOrders,
    jsas: 0,
    permits: 0,
    otherForms: 0,
    airQualityReports: 0,
    siteEquipmentInspections: 0,
  };
  for (const l of lines) {
    if (l.record === 'JOB SAFETY ANALYSIS') c.jsas += 1;
    else if (l.record.startsWith('PERMIT')) c.permits += 1;
    else if (l.record === 'AIR QUALITY REPORT') c.airQualityReports += 1;
    else if (l.record === 'SITE EQUIPMENT INSPECTION')
      c.siteEquipmentInspections += 1;
    else if (l.record !== NO_FORMS) c.otherForms += 1;
  }
  return c;
}

/** The CSV line of a work order with nothing filed, so the packet still shows the work. Not counted as a record. */
export const NO_FORMS = 'NO FORMS FILED';

const when = (by: string | null, at: Date | null) =>
  `by ${by ?? 'a user'} on ${at ? yardYmd(at) : 'an earlier day'}`;

@Injectable()
export class CompliancePacketsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Work orders of the period (yard days; imported date-only service dates keep their day). */
  private workOrderWhere(
    p: Period,
    customerId?: string,
  ): Prisma.WorkOrderWhereInput {
    return {
      archivedAt: null,
      ...(customerId ? { customerId } : {}),
      ...yardDayRangeWhere('serviceDate', p.first, p.last),
    };
  }

  private async contactEmails(customerIds: string[]) {
    const links = await this.prisma.contactCustomer.findMany({
      where: {
        customerId: { in: customerIds },
        contact: { email: { not: null } },
      },
      orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
      select: { customerId: true, contact: { select: { email: true } } },
    });
    const out = new Map<string, string>();
    for (const l of links)
      if (l.contact.email && !out.has(l.customerId))
        out.set(l.customerId, l.contact.email);
    return out;
  }

  /**
   * Read only: one row per customer with work orders in the month, plus packets generated for the month. Without a
   * month it is the last one that has work orders.
   * Never-generated packets of customers with no work that month (the empty ones the old list created) are left out.
   */
  async list(query: {
    q?: string;
    status?: string;
    period?: string;
    page?: string;
    pageSize?: string;
  }) {
    // Jobs planned for a later month do not make it the latest.
    const latest = await this.prisma.workOrder.aggregate({
      where: {
        archivedAt: null,
        ...yardDayRangeWhere('serviceDate', '2000-01-01', parsePeriod(undefined).last),
      },
      _max: { serviceDate: true },
    });
    const latestPeriod = latest._max.serviceDate
      ? yardYmd(latest._max.serviceDate).slice(0, 7)
      : null;
    const p = parsePeriod(query.period || (latestPeriod ?? undefined));
    const [byCustomer, packets] = await Promise.all([
      this.prisma.workOrder.groupBy({
        by: ['customerId'],
        where: this.workOrderWhere(p),
        _count: { _all: true },
      }),
      this.prisma.compliancePacket.findMany({
        where: { packetType: PACKET_TYPE, periodLabel: p.label },
      }),
    ]);
    const woCount = new Map(
      byCustomer.map((g) => [g.customerId, g._count._all]),
    );
    const packetOf = new Map(packets.map((pk) => [pk.customerId, pk]));
    const ids = [
      ...new Set([
        ...woCount.keys(),
        ...packets.filter((pk) => pk.generatedAt).map((pk) => pk.customerId),
      ]),
    ];
    const [customers, emails] = await Promise.all([
      this.prisma.customer.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.contactEmails(ids),
    ]);
    const needle = query.q?.trim().toLowerCase();
    let items = customers
      .filter((c) => !needle || c.name.toLowerCase().includes(needle))
      .map((c) =>
        this.present(
          c.id,
          c.name,
          p,
          woCount.get(c.id) ?? 0,
          packetOf.get(c.id),
          emails.get(c.id) ?? null,
        ),
      )
      .sort(
        (a, b) =>
          a.customerName.localeCompare(b.customerName) ||
          a.customerId.localeCompare(b.customerId),
      );
    const kpi = {
      customers: items.length,
      notGenerated: items.filter((i) => i.status === 'NOT_GENERATED').length,
      ready: items.filter((i) => i.status === 'READY').length,
      sent: items.filter((i) => i.status === 'SENT').length,
    };
    if (query.status)
      items = items.filter((i) => i.status === query.status!.toUpperCase());
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 24));
    const page = Math.max(1, Number(query.page) || 1);
    return {
      data: {
        period: p.period,
        periodLabel: p.label,
        latestPeriod,
        kpi,
        total: items.length,
        page,
        pageSize,
        items: items.slice((page - 1) * pageSize, page * pageSize),
        syncedAt: new Date().toISOString(),
      },
    };
  }

  private present(
    customerId: string,
    customerName: string,
    p: Period,
    workOrders: number,
    pk: CompliancePacket | null | undefined,
    contactEmail: string | null,
  ) {
    const generated = pk?.generatedAt ? pk : null;
    const status: 'NOT_GENERATED' | 'READY' | 'SENT' = !generated
      ? 'NOT_GENERATED'
      : generated.status === 'SENT'
        ? 'SENT'
        : 'READY';
    return {
      id: generated?.id ?? null,
      customerId,
      customerName,
      packetType: PACKET_TYPE,
      period: p.period,
      periodLabel: p.label,
      workOrders,
      status,
      itemCount: generated?.itemCount ?? null,
      contents: (generated?.contents ?? null) as PacketContents | null,
      format: generated ? 'CSV' : null,
      contactEmail,
      generatedAt: generated?.generatedAt ?? null,
      generatedBy: generated?.generatedBy ?? null,
      sentAt: generated?.sentAt ?? null,
      sentBy: generated?.sentBy ?? null,
    };
  }

  /** Every record filed on the customer's work orders in the month (non-draft safety forms, air reports, site inspections). */
  private async lines(customerId: string, p: Period) {
    const orders = await this.prisma.workOrder.findMany({
      where: this.workOrderWhere(p, customerId),
      select: { id: true, code: true, serviceDate: true },
      orderBy: [{ serviceDate: 'asc' }, { code: 'asc' }],
    });
    if (!orders.length) return { orders, lines: [] as PacketLine[] };
    type FormRow = {
      workOrderId: string;
      code: string;
      submissionNumber: string | null;
      title: string;
      kind: string | null;
      permitType: string | null;
      submittedAt: Date | null;
    };
    const [forms, site] = await Promise.all([
      // meta can hold signatures: read only the two keys used here. A form back with the technician is left out.
      this.prisma.$queryRaw<FormRow[]>`
        SELECT s."workOrderId", s.code, s."submissionNumber", f.title, s.meta->>'kind' AS kind,
          s.meta->>'permitType' AS "permitType", s."submittedAt"
        FROM "SafetyFormSubmission" s JOIN "SafetyForm" f ON f.id = s."formId"
        WHERE s."workOrderId" = ANY(${orders.map((o) => o.id)}) AND s.status <> 'DRAFT'
          AND NOT EXISTS (SELECT 1 FROM "FormReview" r WHERE r."submissionId" = s.id AND r.decision = 'RETURNED' AND r."endedAt" IS NULL)
        ORDER BY s."submittedAt" ASC NULLS LAST, s.code ASC`,
      this.prisma.$queryRaw<
        Array<{
          dataset: string;
          wo: string;
          num: string | null;
          d: string | null;
        }>
      >`
        SELECT dataset, payload->>'wo_number' AS wo, COALESCE(payload->>'report_id', payload->>'inspection_id') AS num,
          payload->>'date' AS d
        FROM "HandoffRecord"
        WHERE dataset IN ('air_report', 'equipment_inspection') AND payload->>'wo_number' = ANY(${orders.map((o) => o.code)})
        ORDER BY payload->>'date' ASC NULLS LAST, id ASC`,
    ]);
    const lines: PacketLine[] = [];
    for (const o of orders) {
      const serviceDate = o.serviceDate ? yardYmd(o.serviceDate) : '';
      const before = lines.length;
      for (const f of forms) {
        if (f.workOrderId !== o.id) continue;
        const record =
          f.kind === 'JSA'
            ? 'JOB SAFETY ANALYSIS'
            : f.kind === 'PERMIT'
              ? `PERMIT · ${(f.permitType ?? 'WORK PERMIT').replace(/_/g, ' ')}`.toUpperCase()
              : f.title.toUpperCase();
        lines.push({
          workOrder: o.code,
          serviceDate,
          record,
          number: f.submissionNumber ?? f.code,
          date: f.submittedAt ? yardYmd(f.submittedAt) : '',
        });
      }
      for (const s of site) {
        if (s.wo !== o.code) continue;
        const record =
          s.dataset === 'air_report'
            ? 'AIR QUALITY REPORT'
            : 'SITE EQUIPMENT INSPECTION';
        lines.push({
          workOrder: o.code,
          serviceDate,
          record,
          number: s.num ?? '',
          date: s.d ?? '',
        });
      }
      if (lines.length === before)
        lines.push({
          workOrder: o.code,
          serviceDate,
          record: NO_FORMS,
          number: '',
          date: '',
        });
    }
    return { orders, lines };
  }

  /** Builds the month's packet for a customer from the records on file (admins and supervisors). */
  async generate(body: { customerId?: string; period?: string }, actor: Actor) {
    if (!body?.customerId)
      throw new BadRequestException('customerId is required');
    const p = parsePeriod(body.period);
    if (p.future)
      throw new ConflictException(
        `${p.label} has not started; there is nothing to put in its packet`,
      );
    const customer = await this.prisma.customer.findUnique({
      where: { id: body.customerId },
      select: { id: true, name: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    const key = {
      customerId_packetType_periodLabel: {
        customerId: customer.id,
        packetType: PACKET_TYPE,
        periodLabel: p.label,
      },
    };
    const existing = await this.prisma.compliancePacket.findUnique({
      where: key,
    });
    if (existing?.status === 'SENT') {
      throw new ConflictException(
        `This packet was marked as sent ${when(existing.sentBy, existing.sentAt)}; a sent packet is not regenerated`,
      );
    }
    const { orders, lines } = await this.lines(customer.id, p);
    if (!orders.length)
      throw new ConflictException(
        `${customer.name} has no work orders in ${p.label}; there is nothing to put in a packet`,
      );
    const emails = await this.contactEmails([customer.id]);
    const data = {
      customerName: customer.name,
      periodStart: p.start,
      periodEnd: p.end,
      itemCount: lines.filter((l) => l.record !== NO_FORMS).length,
      contents: countContents(orders.length, lines),
      format: 'CSV',
      status: 'READY',
      recipientEmail: emails.get(customer.id) ?? null,
      generatedAt: new Date(),
      generatedById: actor.id,
      generatedBy: actor.name,
    };
    const row = await this.prisma.compliancePacket.upsert({
      where: key,
      create: {
        customerId: customer.id,
        packetType: PACKET_TYPE,
        periodLabel: p.label,
        ...data,
      },
      update: data,
    });
    return {
      data: this.present(
        customer.id,
        customer.name,
        p,
        orders.length,
        row,
        data.recipientEmail,
      ),
    };
  }

  /** The packet's records as CSV, read from what is on file now. */
  async export(id: string) {
    const pk = await this.prisma.compliancePacket.findUnique({ where: { id } });
    if (!pk || !pk.generatedAt) throw new NotFoundException('Packet not found');
    const p = parsePeriod(pk.periodStart.toISOString().slice(0, 7));
    const { lines } = await this.lines(pk.customerId, p);
    const csv = [
      [
        'Customer',
        'Period',
        'Work order',
        'Service date',
        'Record',
        'Record number',
        'Record date',
      ].join(','),
      ...lines.map((l) =>
        [
          pk.customerName,
          p.label,
          l.workOrder,
          l.serviceDate,
          l.record,
          l.number,
          l.date,
        ]
          .map(csvCell)
          .join(','),
      ),
    ].join('\n');
    const slug =
      pk.customerName
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase() || 'customer';
    return {
      data: { csv, filename: `compliance-packet-${slug}-${p.period}.csv` },
    };
  }

  /** Records that someone sent the packet outside the app. No email is sent here. */
  async markSent(id: string, actor: Actor) {
    const pk = await this.prisma.compliancePacket.findUnique({ where: { id } });
    if (!pk) throw new NotFoundException('Packet not found');
    if (!pk.generatedAt)
      throw new ConflictException('Generate the packet before marking it sent');
    const done = () =>
      new ConflictException(
        `Already marked as sent ${when(pk.sentBy, pk.sentAt)}`,
      );
    if (pk.status === 'SENT') throw done();
    // Conditional update: of two clicks at once, only one marks it.
    const { count } = await this.prisma.compliancePacket.updateMany({
      where: { id, status: { not: 'SENT' } },
      data: {
        status: 'SENT',
        sentAt: new Date(),
        sentById: actor.id,
        sentBy: actor.name,
      },
    });
    if (!count) throw done();
    const row = await this.prisma.compliancePacket.findUniqueOrThrow({
      where: { id },
    });
    const p = parsePeriod(pk.periodStart.toISOString().slice(0, 7));
    const workOrders = await this.prisma.workOrder.count({
      where: this.workOrderWhere(p, pk.customerId),
    });
    return {
      data: this.present(
        pk.customerId,
        pk.customerName,
        p,
        workOrders,
        row,
        pk.recipientEmail,
      ),
    };
  }
}
