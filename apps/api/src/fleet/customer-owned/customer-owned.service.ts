import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CustomerOwnedStatus, Prisma } from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import {
  yardDayRangeWhere,
  yardTodayYmd,
} from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  asciiSafe,
  buildDueLabel,
  fmtShortDate,
  labelOf,
} from '../common/fleet.util';
import {
  CO_STATUSES,
  coStatusOf,
  coStatusWhere,
  ownedByWhere,
} from './customer-owned-status';
import {
  BulkReviewDto,
  CustomerOwnedListQueryDto,
  SaveCustomerOwnedDto,
} from './dto/customer-owned.dto';

type CustomerExtra = {
  frequency?: string;
  formName?: string;
  notes?: string;
  photoUrl?: string;
  operationalStatus?: string;
};

type EquipmentRow = Prisma.CustomerOwnedEquipmentGetPayload<{
  include: { customer: { select: { name: true } } };
}>;

const OUT_OF_SERVICE = 'OUT OF SERVICE';
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const withCustomer = { customer: { select: { name: true } } } as const;

function customerOwnedStatusTone(status: CustomerOwnedStatus) {
  if (status === 'OVERDUE') return 'danger';
  if (status === 'EXPIRING' || status === 'NEEDS_REVIEW') return 'warning';
  return 'success';
}

/** Date-only input ("YYYY-MM-DD") as the stored UTC midnight; null when empty or invalid. */
function dayOf(value?: string) {
  const ymd = value?.trim().slice(0, 10);
  if (!ymd || !YMD.test(ymd)) return null;
  const d = new Date(`${ymd}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const siteKey = (row: { customerId: string | null; wellSite: string }) =>
  `${row.customerId}|${(row.wellSite ?? '').trim().toLowerCase()}`;

@Injectable()
export class CustomerOwnedService {
  constructor(private readonly prisma: PrismaService) {}

  private mapRow(
    row: EquipmentRow,
    extra?: CustomerExtra,
    today = yardTodayYmd(),
  ) {
    const operational = extra?.operationalStatus || '';
    const status = coStatusOf(row, today);
    const statusLabel =
      operational === OUT_OF_SERVICE
        ? OUT_OF_SERVICE
        : status === 'CURRENT' && operational === 'ACTIVE'
          ? 'ACTIVE'
          : labelOf(status);
    return {
      id: row.id,
      code: row.code,
      description: row.description,
      customerId: row.customerId,
      // The linked CRM customer; the name typed on the client's form only when there is no link.
      customerName: row.customer?.name ?? row.customerName,
      formCustomerName: row.customerName,
      wellSite: row.wellSite,
      county: row.county,
      lastInspectionResult: row.lastInspectionResult,
      lastInspectionAt: row.lastInspectionAt,
      nextDueAt: row.nextDueAt,
      dateLabel: fmtShortDate(row.lastInspectionAt),
      dueLabel: buildDueLabel(row.nextDueAt),
      status,
      statusLabel,
      statusTone:
        operational === OUT_OF_SERVICE
          ? 'danger'
          : customerOwnedStatusTone(status),
      type: row.type,
      model: row.model,
      serial: row.serial,
      reviewedAt: row.reviewedAt,
      reviewedBy: row.reviewedBy,
      frequency: extra?.frequency ?? '',
      formName: extra?.formName || row.formName || '',
      submissionNumber: row.submissionNumber,
      deviceCount: row.deviceCount,
      notes: extra?.notes ?? '',
      photoUrl: extra?.photoUrl ?? '',
      operationalStatus: operational,
    };
  }

  private async extraMap(ids: string[]) {
    const map = new Map<string, CustomerExtra>();
    if (!ids.length) return map;
    const rows = await this.prisma.$queryRaw<
      Array<{ equipmentId: string; extra: CustomerExtra }>
    >`
      SELECT "equipmentId", extra FROM "FleetCustomerOwnedExtra" WHERE "equipmentId" = ANY(${ids}::text[])`;
    for (const row of rows) map.set(row.equipmentId, row.extra ?? {});
    return map;
  }

  private async writeExtra(id: string, extra: CustomerExtra) {
    await this.prisma.$executeRaw`
      INSERT INTO "FleetCustomerOwnedExtra" ("equipmentId", extra, "updatedAt")
      VALUES (${id}, ${JSON.stringify(extra)}::jsonb, NOW())
      ON CONFLICT ("equipmentId") DO UPDATE SET extra = EXCLUDED.extra, "updatedAt" = NOW()`;
  }

  private async outOfServiceIds() {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "equipmentId" AS id FROM "FleetCustomerOwnedExtra" WHERE extra->>'operationalStatus' = ${OUT_OF_SERVICE}`;
    return rows.map((row) => row.id);
  }

  private async save(dto: SaveCustomerOwnedDto, existing?: EquipmentRow) {
    const up = (value: string) => asciiSafe(value.trim().toUpperCase());
    const name = up(dto.name);
    const customerName = up(dto.customerName);
    const type = up(dto.type ?? '');
    if (!name || !customerName || !type) {
      throw new BadRequestException(
        'Equipment name, type, and customer are required',
      );
    }
    // A re-save of what the form showed keeps the client's own text (letter case, "·", the owner name as typed).
    const norm = (value: string) => up(value).replace(/\s+/g, ' ');
    const keep = (stored: string | null | undefined, typed: string) =>
      existing && stored != null && norm(stored) === norm(typed)
        ? stored
        : typed;
    const serial = dto.serial?.trim() ? up(dto.serial) : null;
    const nextDue = dayOf(dto.nextDue);
    const lastInspected = dayOf(dto.lastInspected);
    const result = dto.lastResult?.trim() ? up(dto.lastResult) : null;
    const sameOwner =
      existing &&
      (dto.customerId || null) === existing.customerId &&
      (norm(existing.customerName) === norm(customerName) ||
        (existing.customer &&
          norm(existing.customer.name) === norm(customerName)));
    const data = {
      description: keep(existing?.description, name),
      type: keep(existing?.type, type),
      customerName: sameOwner ? existing.customerName : customerName,
      customerId: dto.customerId || null,
      serial: serial ? keep(existing?.serial, serial) : null,
      wellSite: dto.location?.trim()
        ? keep(existing?.wellSite, up(dto.location))
        : '',
      lastInspectionAt: lastInspected,
      lastInspectionResult: result,
      nextDueAt: nextDue,
      status: coStatusOf({
        lastInspectionResult: result,
        reviewedAt: null,
        nextDueAt: nextDue,
      }),
      customerOwned: true,
      // A new inspection result or date needs its own review.
      ...(existing &&
      (existing.lastInspectionResult !== result ||
        existing.lastInspectionAt?.getTime() !== lastInspected?.getTime())
        ? { reviewedAt: null, reviewedBy: null }
        : {}),
    };
    const row = existing
      ? await this.prisma.customerOwnedEquipment.update({
          where: { id: existing.id },
          data,
          include: withCustomer,
        })
      : await this.prisma.customerOwnedEquipment.create({
          data: { ...data, code: await this.nextCode() },
          include: withCustomer,
        });
    const extra: CustomerExtra = {
      frequency: dto.frequency ? up(dto.frequency) : '',
      formName: dto.formName ? up(dto.formName) : '',
      notes: dto.notes ? asciiSafe(dto.notes.trim()) : '',
      photoUrl: /^https?:\/\//i.test(dto.photoUrl?.trim() ?? '')
        ? dto.photoUrl!.trim()
        : '',
      operationalStatus:
        up(dto.operationalStatus || 'ACTIVE') === OUT_OF_SERVICE
          ? OUT_OF_SERVICE
          : 'ACTIVE',
    };
    await this.writeExtra(row.id, extra);
    return { data: this.mapRow(row, extra) };
  }

  /** Next COE-0001 style code; the handoff's COE-H-<hash> codes are not numbers. */
  private async nextCode() {
    const [row] = await this.prisma.$queryRaw<Array<{ n: number | null }>>`
      SELECT max(substring(code from 5)::int) AS n FROM "CustomerOwnedEquipment" WHERE code ~ '^COE-[0-9]+$'`;
    return `COE-${String(Number(row?.n ?? 0) + 1).padStart(4, '0')}`;
  }

  private async findRow(id: string) {
    const row = await this.prisma.customerOwnedEquipment.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
      include: withCustomer,
    });
    if (!row) throw new NotFoundException('Customer-owned equipment not found');
    return row;
  }

  async create(dto: SaveCustomerOwnedDto) {
    return this.save(dto);
  }

  async update(id: string, dto: SaveCustomerOwnedDto) {
    return this.save(dto, await this.findRow(id));
  }

  /** Only the operational status changes; the client's fields stay as they are. */
  async markOutOfService(id: string) {
    const row = await this.findRow(id);
    const extra = (await this.extraMap([row.id])).get(row.id) ?? {};
    const next = { ...extra, operationalStatus: OUT_OF_SERVICE };
    if (extra.operationalStatus !== OUT_OF_SERVICE)
      await this.writeExtra(row.id, next);
    return { data: this.mapRow(row, next) };
  }

  async list(query: CustomerOwnedListQueryDto) {
    const { page, pageSize } = parsePage(query.page, query.pageSize);
    const dir = query.direction === 'asc' ? 'asc' : 'desc';
    const q = query.q?.trim();
    const asset = query.asset?.trim();
    const from = query.from?.trim();
    const to = query.to?.trim();
    if ((from && !YMD.test(from)) || (to && !YMD.test(to)))
      throw new BadRequestException('Dates must be YYYY-MM-DD');
    const today = yardTodayYmd();
    // Each filter is its own AND part, so search narrows the other filters instead of replacing them.
    const and: Prisma.CustomerOwnedEquipmentWhereInput[] = [
      { archivedAt: null },
    ];
    if (query.status === 'OUT_OF_SERVICE')
      and.push({ id: { in: await this.outOfServiceIds() } });
    else if (query.status) and.push(coStatusWhere(query.status, today));
    if (asset) {
      and.push({
        OR: [
          { description: { contains: asset, mode: 'insensitive' } },
          { model: { contains: asset, mode: 'insensitive' } },
          { serial: { contains: asset, mode: 'insensitive' } },
        ],
      });
    }
    if (from || to)
      and.push(
        yardDayRangeWhere(
          'nextDueAt',
          from || '1900-01-01',
          to || '2999-12-31',
        ),
      );
    if (query.customerId) {
      and.push(ownedByWhere(query.customerId, query.customerName));
    }
    if (q) {
      and.push({
        OR: [
          { code: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
          { serial: { contains: q, mode: 'insensitive' } },
          { customerName: { contains: q, mode: 'insensitive' } },
          { customer: { name: { contains: q, mode: 'insensitive' } } },
          { wellSite: { contains: q, mode: 'insensitive' } },
          { county: { contains: q, mode: 'insensitive' } },
          { model: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    const where: Prisma.CustomerOwnedEquipmentWhereInput = { AND: and };

    const sort = (query.sort ?? 'nextDueAt').toLowerCase();
    const primary: Prisma.CustomerOwnedEquipmentOrderByWithRelationInput[] =
      sort === 'customer'
        ? [{ customer: { name: dir } }, { customerName: dir }]
        : sort === 'asset'
          ? [{ description: dir }]
          : sort === 'status'
            ? [{ status: dir }]
            : sort === 'lastinspection'
              ? [{ lastInspectionAt: { sort: dir, nulls: 'last' } }]
              : [{ nextDueAt: { sort: dir, nulls: 'last' } }];
    // id tie-break: rows sharing a due date never repeat or go missing across pages.
    const orderBy = [...primary, { id: 'asc' as const }];
    const skip = (page - 1) * pageSize;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.customerOwnedEquipment.count({ where }),
      this.prisma.customerOwnedEquipment.findMany({
        where,
        orderBy,
        skip,
        take: pageSize,
        include: withCustomer,
      }),
    ]);
    const [extras, sites] = await Promise.all([
      this.extraMap(rows.map((row) => row.id)),
      this.siteIds(rows),
    ]);
    return {
      data: paginate(
        rows.map((r) => ({
          ...this.mapRow(r, extras.get(r.id), today),
          locationId: sites.get(siteKey(r)) ?? null,
        })),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** The well or site typed on the form, where it names exactly one site of the same customer. */
  private async siteIds(
    rows: Array<{ customerId: string | null; wellSite: string }>,
  ) {
    const ids = new Map<string, string | null>();
    const named = rows.filter((r) => r.customerId && r.wellSite?.trim());
    if (!named.length) return ids;
    const found = await this.prisma.location.findMany({
      where: {
        archivedAt: null,
        customerId: { in: [...new Set(named.map((r) => r.customerId!))] },
        name: {
          in: [...new Set(named.map((r) => r.wellSite.trim()))],
          mode: 'insensitive',
        },
      },
      select: { id: true, name: true, customerId: true },
    });
    for (const l of found) {
      const key = siteKey({ customerId: l.customerId, wellSite: l.name });
      ids.set(key, ids.has(key) ? null : l.id);
    }
    return ids;
  }

  async kpi() {
    const today = yardTodayYmd();
    const [counts, [owners]] = await Promise.all([
      this.prisma.$transaction(
        CO_STATUSES.map((status) =>
          this.prisma.customerOwnedEquipment.count({
            where: {
              AND: [{ archivedAt: null }, coStatusWhere(status, today)],
            },
          }),
        ),
      ),
      // Owners: the linked CRM customers, plus typed names with no link.
      this.prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(DISTINCT COALESCE("customerId", 'name:' || lower(trim("customerName"))))::int AS n
        FROM "CustomerOwnedEquipment" WHERE "archivedAt" IS NULL`,
    ]);
    const countOf = (status: (typeof CO_STATUSES)[number]) =>
      counts[CO_STATUSES.indexOf(status)] ?? 0;
    const assetCount = counts.reduce((sum, n) => sum + n, 0);

    return {
      data: {
        total: assetCount,
        cells: [
          {
            title: 'Overdue',
            value: String(countOf('OVERDUE')),
            meta: 'PAST INSPECTION DUE DATE',
            filterKey: 'OVERDUE',
          },
          {
            title: 'Expiring Soon',
            value: String(countOf('EXPIRING')),
            meta: 'WITHIN 30 DAYS',
            filterKey: 'EXPIRING',
          },
          {
            title: 'Needs Review',
            value: String(countOf('NEEDS_REVIEW')),
            meta: 'FAILED OR NO DUE DATE',
            filterKey: 'NEEDS_REVIEW',
          },
          {
            title: 'Customers',
            value: String(owners?.n ?? 0),
            meta: `${assetCount} REGISTERED ASSETS`,
          },
        ],
      },
    };
  }

  async bulkMarkReviewed(dto: BulkReviewDto, reviewer: string) {
    if (!dto.ids?.length) throw new BadRequestException('ids required');
    // Reviewing clears "needs review" for a failed inspection; the due date still decides overdue / expiring.
    await this.prisma.customerOwnedEquipment.updateMany({
      where: { id: { in: dto.ids }, archivedAt: null },
      data: { reviewedAt: new Date(), reviewedBy: asciiSafe(reviewer) },
    });
    const rows = await this.prisma.customerOwnedEquipment.findMany({
      where: { id: { in: dto.ids } },
      include: withCustomer,
    });
    const extras = await this.extraMap(rows.map((row) => row.id));
    return {
      data: {
        updated: rows.length,
        items: rows.map((r) => this.mapRow(r, extras.get(r.id))),
      },
    };
  }

  async getById(id: string) {
    const row = await this.findRow(id);
    const [extras, [brand]] = await Promise.all([
      this.extraMap([row.id]),
      // No model on the source forms; the device's brand is on the client's calibration forms, by serial.
      row.model || !row.serial
        ? Promise.resolve([] as Array<{ brand: string }>)
        : this.prisma.$queryRaw<Array<{ brand: string }>>`
            SELECT payload->'fields'->>'BRAND' AS brand FROM "HandoffRecord"
            WHERE dataset = 'supp_calibration_gas_readings'
              AND upper(trim(payload->>'device_serial')) = upper(trim(${row.serial}))
              AND COALESCE(payload->'fields'->>'BRAND', '') <> ''
            ORDER BY payload->>'submission_date' DESC LIMIT 1`,
    ]);
    const data = this.mapRow(row, extras.get(row.id));
    return {
      data: {
        ...data,
        model:
          data.model ??
          (brand ? asciiSafe(brand.brand.trim().toUpperCase()) : null),
      },
    };
  }
}
