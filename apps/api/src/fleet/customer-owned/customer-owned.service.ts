import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CustomerOwnedStatus, Prisma } from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import {
  yardDayRangeWhere,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { isRealDay } from '../../common/validators/day.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import {
  asciiSafe,
  buildDueLabel,
  fmtShortDate,
  labelOf,
} from '../common/fleet.util';
import {
  coStatusOf,
  isFailResult,
  latestChecks,
  ownedByWhere,
} from './customer-owned-status';
import {
  BulkReviewDto,
  CustomerOwnedListQueryDto,
  NewCheckDto,
  SaveCustomerOwnedDto,
} from './dto/customer-owned.dto';
import { nextCode } from '../../common/services/next-code';
import { isClientRecord } from '../../common/client-record';
import { recordFormId } from '../../forms/form-records';
import { listView } from '../common/list-view';

type CustomerExtra = {
  notes?: string;
  photoUrl?: string;
  operationalStatus?: string;
  /** On a check added in the app: the first row of its device. */
  deviceId?: string;
  /** Who did the check, where it was added in the app. */
  checkedBy?: string;
};

type EquipmentRow = Prisma.CustomerOwnedEquipmentGetPayload<{
  include: { customer: { select: { name: true } } };
}>;

const OUT_OF_SERVICE = 'OUT OF SERVICE';
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const up = (value: string) => asciiSafe(value.trim().toUpperCase());
/** For comparing what was typed with what is stored. */
const plain = (value: string | null) => up(value ?? '').replace(/\s+/g, ' ');

/** The same day a year later; Feb 29 becomes Feb 28. */
function yearAfter(ymd: string) {
  const year = Number(ymd.slice(0, 4)) + 1;
  return ymd.endsWith('-02-29') ? `${year}-02-28` : `${year}${ymd.slice(4)}`;
}
const withCustomer = { customer: { select: { name: true } } } as const;

function customerOwnedStatusTone(status: CustomerOwnedStatus) {
  if (status === 'OVERDUE') return 'danger';
  if (status === 'EXPIRING' || status === 'NEEDS_REVIEW') return 'warning';
  return 'success';
}

/** Date-only input ("YYYY-MM-DD") as the stored UTC midnight; null when empty or invalid. */
function dayOf(value?: string) {
  const ymd = value?.trim().slice(0, 10);
  if (!ymd) return null;
  // Refused, not dropped: a mistyped date was saved as "no date".
  if (!isRealDay(ymd)) throw new BadRequestException(`${ymd} is not a real date (YYYY-MM-DD)`);
  return new Date(`${ymd}T00:00:00.000Z`);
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
      formName: row.formName ?? '',
      submissionNumber: row.submissionNumber,
      deviceCount: row.deviceCount,
      notes: extra?.notes ?? '',
      photoUrl: extra?.photoUrl ?? '',
      operationalStatus: operational,
      checkedBy: extra?.checkedBy ?? '',
      /** From the client's files: only its customer, notes, picture and service state can be set beside it. */
      clientRecord: isClientRecord('DEVICE', row),
      // All 896 of the client's device rows come from its calibration forms.
      formHref:
        row.submissionNumber && isClientRecord('DEVICE', row)
          ? `/forms/${encodeURIComponent(recordFormId('calibration', row.submissionNumber))}`
          : null,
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

  private extraOf(dto: SaveCustomerOwnedDto, before: CustomerExtra = {}): CustomerExtra {
    return {
      ...before,
      notes: dto.notes ? asciiSafe(dto.notes.trim()) : '',
      photoUrl: /^https?:\/\//i.test(dto.photoUrl?.trim() ?? '')
        ? dto.photoUrl!.trim()
        : '',
      operationalStatus:
        up(dto.operationalStatus || 'ACTIVE') === OUT_OF_SERVICE
          ? OUT_OF_SERVICE
          : 'ACTIVE',
    };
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

  /** A device nobody has on file yet, with its first check when one was done. */
  async create(dto: SaveCustomerOwnedDto) {
    const [description, customerName] = [up(dto.name), up(dto.customerName)];
    if (!description || !customerName)
      throw new BadRequestException('The device and its customer are required');
    const lastInspectionAt = dayOf(dto.lastInspected);
    const lastInspectionResult = up(dto.lastResult ?? '') || null;
    const nextDueAt = dayOf(dto.nextDue || (dto.lastInspected && yearAfter(dto.lastInspected)));
    const row = await this.prisma.customerOwnedEquipment.create({
      data: {
        code: await nextCode(this.prisma, 'customerOwned'),
        description,
        type: up(dto.type ?? '') || null,
        customerName,
        customerId: dto.customerId || null,
        serial: up(dto.serial ?? '') || null,
        wellSite: up(dto.location ?? ''),
        lastInspectionAt,
        lastInspectionResult,
        nextDueAt,
        status: coStatusOf({ lastInspectionResult, reviewedAt: null, nextDueAt }),
        customerOwned: true,
      },
      include: withCustomer,
    });
    const extra = this.extraOf(dto);
    await this.writeExtra(row.id, extra);
    return { data: this.mapRow(row, extra) };
  }

  /**
   * Corrects what a device is and whose it is. What a check found is never changed here: a new check is a record of its
   * own (`addCheck`). On a row from the client's files only the customer link, notes, picture and service state change.
   */
  async update(id: string, dto: SaveCustomerOwnedDto) {
    const row = await this.findRow(id);
    const typed = {
      description: up(dto.name),
      type: dto.type === undefined ? null : up(dto.type),
      serial: up(dto.serial ?? ''),
      wellSite: up(dto.location ?? ''),
    };
    const customerName = up(dto.customerName);
    if (!typed.description || !customerName)
      throw new BadRequestException('The device and its customer are required');
    const differs = (was: string | null, now: string) => plain(was) !== plain(now);
    const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? '';
    if (
      (dto.lastInspected !== undefined && dto.lastInspected !== day(row.lastInspectionAt)) ||
      (dto.nextDue !== undefined && dto.nextDue !== day(row.nextDueAt)) ||
      (dto.lastResult !== undefined && differs(row.lastInspectionResult, dto.lastResult))
    )
      throw new ConflictException('A check is never changed. Add a new check instead');
    // A re-save of what the form showed keeps the text as it was typed (letter case, "·", the owner's name).
    const changed = (Object.keys(typed) as Array<keyof typeof typed>).filter(
      (key) => typed[key] !== null && differs(row[key], typed[key]!),
    );
    if (changed.length && isClientRecord('DEVICE', row))
      throw new ConflictException({
        code: 'CLIENT_RECORD',
        message: "This device came from the client's forms: its name, type, serial and site stay as they were written",
      });
    const sameOwner =
      (dto.customerId || null) === row.customerId &&
      (!differs(row.customerName, customerName) ||
        (row.customer !== null && !differs(row.customer.name, customerName)));
    const data: Prisma.CustomerOwnedEquipmentUncheckedUpdateInput = {
      ...Object.fromEntries(changed.map((key) => [key, typed[key] || (key === 'wellSite' ? '' : null)])),
      ...(sameOwner
        ? {}
        : {
            customerId: dto.customerId || null,
            // The name written on the client's form stays on its row; the link says whose it is.
            ...(isClientRecord('DEVICE', row) ? {} : { customerName }),
          }),
    };
    const updated = Object.keys(data).length
      ? await this.prisma.customerOwnedEquipment.update({ where: { id: row.id }, data, include: withCustomer })
      : row;
    const extra = this.extraOf(dto, (await this.extraMap([row.id])).get(row.id));
    await this.writeExtra(row.id, extra);
    return { data: this.mapRow(updated, extra) };
  }

  /** A new check of a device: a new row beside the older ones, which stay as they are. */
  async addCheck(id: string, dto: NewCheckDto, by: string) {
    const row = await this.findRow(id);
    if (dto.date > yardTodayYmd()) throw new BadRequestException('The check date is still to come');
    if (dto.nextDue && dto.nextDue <= dto.date)
      throw new BadRequestException('The next check must be after this one');
    const before = (await this.extraMap([row.id])).get(row.id) ?? {};
    const lastInspectionAt = dayOf(dto.date);
    // Yearly, as the client's own devices were loaded, unless another day is given.
    const nextDueAt = dayOf(dto.nextDue || yearAfter(dto.date));
    const check = await this.prisma.customerOwnedEquipment.create({
      data: {
        code: await nextCode(this.prisma, 'customerOwned'),
        description: row.description,
        type: row.type,
        model: row.model,
        serial: row.serial,
        customerId: row.customerId,
        customerName: row.customerName,
        wellSite: dto.location === undefined ? row.wellSite : up(dto.location),
        county: row.county,
        customerOwned: true,
        lastInspectionAt,
        lastInspectionResult: dto.result,
        nextDueAt,
        status: coStatusOf({ lastInspectionResult: dto.result, reviewedAt: null, nextDueAt }),
      },
      include: withCustomer,
    });
    const extra: CustomerExtra = {
      deviceId: before.deviceId ?? row.id,
      checkedBy: asciiSafe(by),
      notes: asciiSafe((dto.notes ?? '').trim()),
      photoUrl: before.photoUrl ?? '',
      operationalStatus: before.operationalStatus ?? 'ACTIVE',
    };
    await this.writeExtra(check.id, extra);
    return { data: this.mapRow(check, extra) };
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
      await latestChecks(this.prisma),
    ];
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
    // A customer's own page also takes devices typed with its name and linked to nobody.
    if (query.customerId && query.customerName)
      and.push(ownedByWhere(query.customerId, query.customerName));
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
          { submissionNumber: { contains: q, mode: 'insensitive' } },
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
    // The status depends on today, so the filters run over a few columns of every device that fits the search.
    const [found, outOfService] = await Promise.all([
      this.prisma.customerOwnedEquipment.findMany({
        where,
        orderBy,
        select: {
          id: true, customerId: true, customerName: true, customer: { select: { name: true } }, formName: true,
          lastInspectionAt: true, lastInspectionResult: true, nextDueAt: true, reviewedAt: true,
        },
      }),
      this.outOfServiceIds().then((ids) => new Set(ids)),
    ]);
    const { rows: fitting, choices } = listView(
      found,
      { ...query, customer: query.customerName ? undefined : query.customerId },
      {
        status: (row) => [coStatusOf(row, today), ...(outOfService.has(row.id) ? ['OUT_OF_SERVICE'] : [])],
        customer: (row) => [
          row.customerId
            ? { value: row.customerId, label: row.customer?.name ?? row.customerName }
            : { value: 'NONE', label: 'NOT LINKED' },
        ],
        result: (row) => [!row.lastInspectionResult ? 'NONE' : isFailResult(row.lastInspectionResult) ? 'FAIL' : 'PASS'],
        year: (row) => [row.lastInspectionAt ? yardYmd(row.lastInspectionAt).slice(0, 4) : 'NONE'],
        form: (row) => [row.formName || 'NONE'],
      },
    );
    const ids = fitting.slice((page - 1) * pageSize, page * pageSize).map((row) => row.id);
    const full = new Map(
      (await this.prisma.customerOwnedEquipment.findMany({ where: { id: { in: ids } }, include: withCustomer })).map((row) => [row.id, row]),
    );
    const rows = ids.flatMap((id) => full.get(id) ?? []);
    const total = fitting.length;
    const [extras, sites] = await Promise.all([
      this.extraMap(rows.map((row) => row.id)),
      this.siteIds(rows),
    ]);
    return {
      data: {
        ...paginate(
          rows.map((r) => ({
            ...this.mapRow(r, extras.get(r.id), today),
            locationId: sites.get(siteKey(r)) ?? null,
          })),
          total,
          page,
          pageSize,
        ),
        choices,
      },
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

  /** Every check of the device this row is about, newest first. */
  private async checksOf(id: string) {
    const ids = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT e.id FROM "CustomerOwnedEquipment" e LEFT JOIN "FleetCustomerOwnedExtra" x ON x."equipmentId" = e.id
      WHERE e."archivedAt" IS NULL AND COALESCE(x.extra->>'deviceId', e.id) =
        COALESCE((SELECT extra->>'deviceId' FROM "FleetCustomerOwnedExtra" WHERE "equipmentId" = ${id}), ${id})`;
    const rows = await this.prisma.customerOwnedEquipment.findMany({
      where: { id: { in: ids.map((one) => one.id) } },
      orderBy: [{ lastInspectionAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }],
      include: withCustomer,
    });
    const extras = await this.extraMap(rows.map((one) => one.id));
    return rows.map((one) => {
      const { id, code, lastInspectionAt, lastInspectionResult, nextDueAt, checkedBy, notes, formHref, submissionNumber } = this.mapRow(one, extras.get(one.id));
      return { id, code, lastInspectionAt, lastInspectionResult, nextDueAt, checkedBy, notes, formHref, submissionNumber };
    });
  }

  async getById(id: string) {
    const row = await this.findRow(id);
    const [extras, checks, sites, [brand]] = await Promise.all([
      this.extraMap([row.id]),
      this.checksOf(row.id),
      this.siteIds([row]),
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
        locationId: sites.get(siteKey(row)) ?? null,
        checks,
      },
    };
  }
}
