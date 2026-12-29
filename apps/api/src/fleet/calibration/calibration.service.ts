import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FleetCalibrationResult,
  FleetCalibrationStatus,
  Prisma,
} from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import {
  yardDayRangeWhere,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { assertNotClientRecord, isClientRecord } from '../../common/client-record';
import { customerIdsByName, employeeIdsByName, linked } from '../common/record-links';
import { slug } from '../trucks/trucks.snapshot';
import {
  asciiSafe,
  buildDueLabel,
  daysUntil,
  fmtShortDate,
  labelOf,
} from '../common/fleet.util';
import {
  CAL_STATUSES,
  calStatusOf,
  calStatusTone,
  calStatusWhere,
  dueDateFor,
  readingsToShow,
  storedCalStatus,
  type CalStatus,
} from './calibration-status';
import {
  AdjustFrequencyDto,
  CalibrationListQueryDto,
  SaveCalibrationDto,
} from './dto/calibration.dto';

type CalibrationExtra = {
  method?: string;
  technician?: string;
  lot?: string;
  lotExpiry?: string;
  calType?: string;
  notes?: string;
  bumpGas?: string;
  bumpResponse?: string;
  bumpResult?: string;
  certificateUrl?: string;
  photoUrl?: string;
  readings?: Array<{
    gas: string;
    reading?: string;
    expected?: string;
    result?: string;
  }>;
  edits?: Array<{ at: string; reason: string; by?: string }>;
  /** Earlier calibrations of this asset from the handoff, newest first. */
  history?: Array<{
    date: string;
    result: string;
    technician: string;
    customer: string;
  }>;
  /** The client's latest calibration form: its name, submission number and customer (handoff). */
  sourceForm?: string;
  submissionNumber?: string;
  customer?: string;
};

type CalRow = {
  id: string;
  code: string;
  assetCode: string;
  assetLabel: string | null;
  model: string;
  serial: string | null;
  parentTruck: string | null;
  lastCalAt: Date | null;
  nextDueAt: Date | null;
  result: FleetCalibrationResult;
  status: FleetCalibrationStatus;
  frequencyDays: number | null;
};

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Rows the screens list: not archived, and not replaced by a newer calibration of the same asset. */
const SHOWN = {
  archivedAt: null,
  supersededAt: null,
} satisfies Prisma.FleetCalibrationWhereInput;

function cleanReadings(readings: SaveCalibrationDto['readings']) {
  return (readings ?? [])
    .filter((reading) => reading.gas.trim())
    .map((reading) => ({
      gas: asciiSafe(reading.gas.trim()),
      reading: reading.reading ? asciiSafe(reading.reading.trim()) : '',
      expected: reading.expected ? asciiSafe(reading.expected.trim()) : '',
      result: reading.result ? asciiSafe(reading.result.trim()) : '',
    }));
}

@Injectable()
export class CalibrationService {
  constructor(private readonly prisma: PrismaService) {}

  private mapRow(row: CalRow, today = yardTodayYmd()) {
    const status: CalStatus = calStatusOf(row, today);
    return {
      id: row.id,
      code: row.code,
      /** The client's form is read-only; only what the app adds beside it can change. */
      clientRecord: isClientRecord('CALIBRATION', row),
      assetCode: row.assetCode,
      assetLabel: row.assetLabel ?? row.model,
      model: row.model,
      serial: row.serial,
      parentTruck: row.parentTruck,
      lastCalAt: row.lastCalAt,
      nextDueAt: row.nextDueAt,
      dateLabel: fmtShortDate(row.lastCalAt),
      dueLabel: buildDueLabel(row.nextDueAt),
      result: row.result,
      resultLabel: labelOf(row.result),
      resultTone:
        row.result === 'FAILED'
          ? 'danger'
          : row.result === 'PASS_WITH_ADJUSTMENT'
            ? 'warning'
            : 'success',
      status,
      statusLabel:
        status === 'OUT_OF_SERVICE' && row.status !== 'OUT_OF_SERVICE'
          ? 'FAILED'
          : labelOf(status),
      statusTone: calStatusTone(status),
      frequencyDays: row.frequencyDays,
    };
  }

  async list(query: CalibrationListQueryDto) {
    const { page, pageSize } = parsePage(query.page, query.pageSize);
    const dir = query.direction === 'asc' ? 'asc' : 'desc';
    const q = query.q?.trim();
    const asset = query.asset?.trim();
    const from = query.from?.trim();
    const to = query.to?.trim();
    if ((from && !YMD.test(from)) || (to && !YMD.test(to)))
      throw new BadRequestException('Dates must be YYYY-MM-DD');
    // Each filter is its own AND part, so search narrows the other filters instead of replacing them.
    const and: Prisma.FleetCalibrationWhereInput[] = [SHOWN];
    if (query.status) and.push(calStatusWhere(query.status));
    if (asset) {
      and.push({
        OR: [
          { assetLabel: { contains: asset, mode: 'insensitive' } },
          { assetCode: { contains: asset, mode: 'insensitive' } },
          { model: { contains: asset, mode: 'insensitive' } },
        ],
      });
    }
    if (query.parentTruck?.trim()) {
      and.push({
        parentTruck: {
          contains: query.parentTruck.trim(),
          mode: 'insensitive',
        },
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
    if (q) {
      and.push({
        OR: [
          { code: { contains: q, mode: 'insensitive' } },
          { assetCode: { contains: q, mode: 'insensitive' } },
          { assetLabel: { contains: q, mode: 'insensitive' } },
          { model: { contains: q, mode: 'insensitive' } },
          { serial: { contains: q, mode: 'insensitive' } },
          { parentTruck: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    const where: Prisma.FleetCalibrationWhereInput = { AND: and };

    const sort = (query.sort ?? 'nextDueAt').toLowerCase();
    const primary: Prisma.FleetCalibrationOrderByWithRelationInput =
      sort === 'asset'
        ? { assetLabel: { sort: dir, nulls: 'last' } }
        : sort === 'model'
          ? { model: dir }
          : sort === 'status'
            ? { status: dir }
            : sort === 'lastcal'
              ? { lastCalAt: { sort: dir, nulls: 'last' } }
              : { nextDueAt: { sort: dir, nulls: 'last' } };
    // id tie-break: rows that share a due date never repeat or go missing across pages (same order as detail Prev/Next).
    const orderBy = [primary, { id: 'asc' as const }];
    const skip = (page - 1) * pageSize;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.fleetCalibration.count({ where }),
      this.prisma.fleetCalibration.findMany({
        where,
        orderBy,
        skip,
        take: pageSize,
      }),
    ]);
    const today = yardTodayYmd();
    return {
      data: paginate(
        rows.map((r) => this.mapRow(r, today)),
        total,
        page,
        pageSize,
      ),
    };
  }

  async kpi() {
    const today = yardTodayYmd();
    const counts = await this.prisma.$transaction(
      CAL_STATUSES.map((status) =>
        this.prisma.fleetCalibration.count({
          where: { AND: [SHOWN, calStatusWhere(status, today)] },
        }),
      ),
    );
    const countOf = (status: CalStatus) =>
      counts[CAL_STATUSES.indexOf(status)] ?? 0;
    const nextDue = await this.prisma.fleetCalibration.findFirst({
      where: {
        AND: [
          SHOWN,
          { status: { not: 'OUT_OF_SERVICE' }, result: { not: 'FAILED' } },
          yardDayRangeWhere('nextDueAt', today, '2999-12-31'),
        ],
      },
      orderBy: [{ nextDueAt: 'asc' }, { id: 'asc' }],
      select: { assetCode: true, nextDueAt: true },
    });
    const overdue = countOf('OVERDUE');
    const dueSoon = countOf('DUE_SOON');
    const outOfService = countOf('OUT_OF_SERVICE');
    const current = countOf('CURRENT');
    const noInterval = countOf('NO_INTERVAL');
    const rowCount = counts.reduce((sum, n) => sum + n, 0);
    const nextDueHint = nextDue
      ? asciiSafe(`${nextDue.assetCode} - ${fmtShortDate(nextDue.nextDueAt)}`)
      : null;

    return {
      data: {
        cells: [
          {
            title: 'Calibrated',
            value: String(current),
            meta: 'DUE IN MORE THAN 30 DAYS',
            filterKey: 'CURRENT',
          },
          {
            title: 'Due Soon',
            value: String(dueSoon),
            meta: nextDueHint ?? 'WITHIN 30 DAYS',
            filterKey: 'DUE_SOON',
          },
          {
            title: 'Overdue',
            value: String(overdue),
            meta: overdue === 0 ? 'NONE OVERDUE' : 'PAST CAL DUE DATE',
            filterKey: 'OVERDUE',
          },
          {
            title: 'No Interval',
            value: String(noInterval),
            meta: noInterval === 0 ? 'EVERY ASSET HAS ONE' : 'NO DUE DATE SET',
            filterKey: 'NO_INTERVAL',
          },
          {
            title: 'Failed / Out of Service',
            value: String(outOfService),
            meta: outOfService === 0 ? 'NO ASSETS FLAGGED' : 'CANNOT DEPLOY',
            filterKey: 'OUT_OF_SERVICE',
          },
        ],
        emptyHints: {
          OVERDUE: {
            title: 'NO CALIBRATIONS ARE OVERDUE.',
            subtitle: `${current + dueSoon} OF ${rowCount} MONITORS ARE WITHIN SCHEDULE.${
              nextDueHint ? ` NEXT DUE: ${nextDueHint}.` : ''
            }`,
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
          DUE_SOON: {
            title: 'NO CALIBRATIONS DUE IN THE NEXT 30 DAYS',
            subtitle: overdue
              ? `${overdue} ARE ALREADY OVERDUE.`
              : 'NONE ARE OVERDUE.',
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
          OUT_OF_SERVICE: {
            title: 'NO FAILED OR OUT-OF-SERVICE ASSETS',
            subtitle: 'NO CALIBRATION HAS FAILED OR BEEN TAKEN OUT OF SERVICE.',
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
          NO_INTERVAL: {
            title: 'EVERY ASSET HAS A CALIBRATION INTERVAL',
            subtitle: 'ASSETS WITH NO DUE DATE WILL APPEAR HERE.',
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
          CURRENT: {
            title: 'NO CALIBRATIONS DUE IN MORE THAN 30 DAYS',
            subtitle: 'CALIBRATED ASSETS WILL APPEAR HERE.',
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
        },
      },
    };
  }

  private async findByCode(id: string) {
    const existing = await this.prisma.fleetCalibration.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!existing) throw new NotFoundException('Calibration not found');
    return existing;
  }

  async markOutOfService(id: string, by?: string) {
    const existing = await this.findByCode(id);
    if (existing.status === 'OUT_OF_SERVICE')
      return { data: this.mapRow(existing) };
    const row = await this.prisma.fleetCalibration.update({
      where: { id: existing.id },
      // The result stays what the form says; the status alone takes the asset out of service.
      data: { status: 'OUT_OF_SERVICE' },
    });
    await this.logEdit(existing.id, 'MARKED OUT OF SERVICE', by);
    return { data: this.mapRow(row) };
  }

  async adjustFrequency(id: string, dto: AdjustFrequencyDto, by?: string) {
    const existing = await this.findByCode(id);
    const nextDueAt = existing.lastCalAt
      ? dueDateFor(existing.lastCalAt, dto.frequencyDays)
      : existing.nextDueAt;
    const row = await this.prisma.fleetCalibration.update({
      where: { id: existing.id },
      data: {
        frequencyDays: dto.frequencyDays,
        nextDueAt,
        status: storedCalStatus(existing.status, nextDueAt),
      },
    });
    const was = existing.frequencyDays
      ? `${existing.frequencyDays} DAYS`
      : 'NOT SET';
    await this.logEdit(
      existing.id,
      `INTERVAL ${was} -> ${dto.frequencyDays} DAYS`,
      by,
    );
    return { data: this.mapRow(row) };
  }

  private async findRow(id: string) {
    // Asset pages link by asset code (DHS-...), the calibration list by CAL- code; an asset code opens its latest row.
    const row = await this.prisma.fleetCalibration.findFirst({
      where: {
        archivedAt: null,
        OR: [
          { id },
          { code: { equals: id, mode: 'insensitive' } },
          {
            assetCode: { equals: id, mode: 'insensitive' },
            supersededAt: null,
          },
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!row) throw new NotFoundException('Calibration not found');
    return row;
  }

  /**
   * The cal gas used on the calibration day, from the client's inspection forms (supplement v7.11), matched by asset
   * number, or by the device serial the form gives (most forms put the asset number there). The gas columns are the
   * bottle's concentrations (0 = not in the bottle), so they are shown as expected values; the device's own readings
   * were not recorded, and the form's one pass/fail is the calibration result, not each gas's.
   */
  private async clientGasRecord(row: {
    assetCode: string;
    serial: string | null;
    lastCalAt: Date | null;
  }) {
    if (!row.lastCalAt) return null;
    const serial = row.serial?.trim() ?? '';
    const [gas] = await this.prisma.$queryRaw<
      Array<{ p: Record<string, string> }>
    >`
      SELECT payload p FROM "HandoffRecord"
      WHERE dataset = 'supp_calibration_gas_readings'
        AND (payload->>'asset_number' = ${row.assetCode}
             OR upper(trim(payload->>'device_serial')) = upper(${row.assetCode})
             OR (${serial} <> '' AND upper(trim(payload->>'device_serial')) = upper(${serial})))
        AND payload->>'submission_date' = ${yardYmd(row.lastCalAt)}
      ORDER BY (payload->>'pass_fail' <> '') DESC
      LIMIT 1`;
    if (!gas) return null;
    const readings = (
      [
        ['H2S', gas.p.h2s, 'PPM'],
        ['CO', gas.p.carbon_monoxide, 'PPM'],
        ['LEL', gas.p.lel_methane, '% LEL'],
        ['O2', gas.p.oxygen, '% VOL'],
      ] as const
    )
      .filter(([, value]) => Number(value) > 0)
      .map(([name, value, unit]) => ({
        gas: name,
        expected: `${value} ${unit}`,
      }));
    return {
      lot: gas.p.cal_gas_lot_number ?? '',
      lotExpiry: gas.p.cal_gas_expiry_date ?? '',
      woNumber: gas.p.wo_number ?? '',
      readings,
    };
  }

  private async extraFor(id: string): Promise<CalibrationExtra> {
    const rows = await this.prisma.$queryRaw<
      Array<{ extra: CalibrationExtra }>
    >`
      SELECT extra FROM "FleetCalibrationExtra" WHERE "calibrationId" = ${id}`;
    return rows[0]?.extra ?? {};
  }

  private async writeExtra(id: string, extra: CalibrationExtra) {
    await this.prisma.$executeRaw`
      INSERT INTO "FleetCalibrationExtra" ("calibrationId", extra, "updatedAt")
      VALUES (${id}, ${JSON.stringify(extra)}::jsonb, NOW())
      ON CONFLICT ("calibrationId") DO UPDATE SET extra = EXCLUDED.extra, "updatedAt" = NOW()`;
  }

  private async logEdit(id: string, reason: string, by?: string) {
    const extra = await this.extraFor(id);
    await this.writeExtra(id, {
      ...extra,
      edits: [
        {
          at: new Date().toISOString(),
          reason: asciiSafe(reason),
          ...(by ? { by } : {}),
        },
        ...(extra.edits ?? []),
      ],
    });
  }

  private async sensorsFor(assetCode: string) {
    try {
      const rows = await this.prisma.$queryRawUnsafe<
        Array<{ profile: { sensors?: unknown } }>
      >(
        `SELECT profile FROM "FleetAssetProfile" WHERE "assetCode" = $1 LIMIT 1`,
        assetCode,
      );
      const sensors = rows[0]?.profile?.sensors;
      if (!Array.isArray(sensors)) return [];
      return sensors
        .filter((sensor) => sensor && typeof sensor === 'object')
        .map((sensor) => {
          const row = sensor as Record<string, unknown>;
          return {
            gas: asciiSafe(String(row.gas ?? '')),
            range: asciiSafe(String(row.range ?? '')),
            alarmLow: asciiSafe(String(row.alarmLow ?? '')),
            alarmHigh: asciiSafe(String(row.alarmHigh ?? '')),
          };
        })
        .filter((sensor) => sensor.gas);
    } catch {
      return [];
    }
  }

  private frequencyLabel(days: number | null) {
    // null = interval not in the source data; never assume annual
    if (days == null) return '—';
    if (days === 90) return 'QUARTERLY';
    if (days === 180) return 'SEMI-ANNUAL';
    if (days === 365) return 'ANNUAL';
    return `${days} DAYS`;
  }

  /** Position in the list's default order (next due soonest, no due date last, then id), with its neighbours. */
  private async navFor(id: string) {
    const [nav] = await this.prisma.$queryRaw<
      Array<{
        pos: number;
        total: number;
        prev: string | null;
        next: string | null;
      }>
    >`
      SELECT pos::int AS pos, total::int AS total, prev, next FROM (
        SELECT id, row_number() OVER w AS pos, count(*) OVER () AS total,
          lag(code) OVER w AS prev, lead(code) OVER w AS next
        FROM "FleetCalibration" WHERE "archivedAt" IS NULL AND "supersededAt" IS NULL
        WINDOW w AS (ORDER BY "nextDueAt" ASC NULLS LAST, id ASC)) t
      WHERE id = ${id}`;
    return nav ?? null;
  }

  private async present(row: CalRow) {
    const [nav, sameAsset, inspections, sensors, extra, gas] =
      await Promise.all([
        this.navFor(row.id),
        this.prisma.fleetCalibration.findMany({
          where: {
            archivedAt: null,
            assetCode: row.assetCode,
            id: { not: row.id },
          },
          orderBy: [
            { lastCalAt: { sort: 'desc', nulls: 'last' } },
            { id: 'asc' },
          ],
          select: { code: true, lastCalAt: true, result: true },
        }),
        this.prisma.fleetInspection.findMany({
          where: { archivedAt: null, assetCode: row.assetCode },
          orderBy: { inspectedAt: 'desc' },
          take: 8,
        }),
        this.sensorsFor(row.assetCode),
        this.extraFor(row.id),
        // The client's gas form always loads: an edit (technician, lot, date) is never a reason to hide its readings.
        this.clientGasRecord(row),
      ]);
    const [people, customers] = await Promise.all([
      employeeIdsByName(this.prisma, [extra.technician]),
      customerIdsByName(this.prisma, [extra.customer]),
    ]);
    const previous =
      sameAsset.find(
        (item) =>
          item.lastCalAt && row.lastCalAt && item.lastCalAt < row.lastCalAt,
      ) ?? null;
    const newer =
      sameAsset.find(
        (item) =>
          item.lastCalAt && row.lastCalAt && item.lastCalAt > row.lastCalAt,
      ) ?? null;
    const bump = inspections.find((item) =>
      (item.type ?? '').toUpperCase().includes('BUMP'),
    );
    const failedInspection = inspections.find((item) => item.result === 'FAILED');
    const daysLeft = row.nextDueAt
      ? daysUntil(row.nextDueAt, new Date())
      : null;
    return {
      ...this.mapRow(row),
      person: linked(people, extra.technician),
      customerLink: linked(customers, extra.customer),
      truckHref: row.parentTruck ? `/fleet/trucks/${slug(row.parentTruck)}` : null,
      daysLeft,
      frequencyLabel: this.frequencyLabel(row.frequencyDays),
      method: extra.method ?? '',
      technician: extra.technician ?? '',
      lot: extra.lot || gas?.lot || '',
      lotExpiry: extra.lotExpiry || gas?.lotExpiry || '',
      calType: extra.calType ?? '',
      notes: extra.notes ?? '',
      bumpGas: extra.bumpGas ?? '',
      bumpResponse: extra.bumpResponse ?? '',
      bumpResult: extra.bumpResult ?? '',
      certificateUrl: extra.certificateUrl ?? '',
      photoUrl: extra.photoUrl ?? '',
      readings: readingsToShow(extra.readings, gas?.readings),
      edits: extra.edits ?? [],
      history: extra.history ?? [],
      sourceForm: extra.sourceForm ?? '',
      submissionNumber: extra.submissionNumber ?? '',
      customer: extra.customer ?? '',
      woNumber: gas?.woNumber ?? '',
      sensors,
      previous: previous
        ? {
            code: previous.code,
            dateLabel: fmtShortDate(previous.lastCalAt),
            resultLabel: labelOf(previous.result),
          }
        : null,
      newer: newer
        ? { code: newer.code, dateLabel: fmtShortDate(newer.lastCalAt) }
        : null,
      bump: bump
        ? {
            code: bump.code,
            dateLabel: fmtShortDate(bump.inspectedAt),
            resultLabel: labelOf(bump.result),
          }
        : null,
      linkedInspection: failedInspection
        ? {
            code: failedInspection.code,
            dateLabel: fmtShortDate(failedInspection.inspectedAt),
            resultLabel: labelOf(failedInspection.result),
            afterCalibration: Boolean(
              failedInspection.inspectedAt &&
              row.lastCalAt &&
              failedInspection.inspectedAt >= row.lastCalAt,
            ),
          }
        : null,
      nav: {
        index: nav?.pos ?? 0,
        total: nav?.total ?? 0,
        prevCode: nav?.prev ?? null,
        nextCode: nav?.next ?? null,
      },
    };
  }

  /** Next CAL-0001 style code; the handoff's CAL-H-<hash> codes are not numbers. */
  private async nextCode() {
    const [row] = await this.prisma.$queryRaw<Array<{ n: number | null }>>`
      SELECT max(substring(code from 5)::int) AS n FROM "FleetCalibration" WHERE code ~ '^CAL-[0-9]+$'`;
    return `CAL-${String(Number(row?.n ?? 0) + 1).padStart(4, '0')}`;
  }

  /** Only an asset's latest calibration is listed; the earlier ones stay as its previous records (nothing archived). */
  private async supersedeOlder(assetCode: string) {
    const latest = await this.prisma.fleetCalibration.findFirst({
      where: { assetCode, archivedAt: null },
      orderBy: [
        { lastCalAt: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
      select: { id: true },
    });
    if (!latest) return;
    await this.prisma.$transaction([
      this.prisma.fleetCalibration.updateMany({
        where: {
          assetCode,
          archivedAt: null,
          supersededAt: null,
          id: { not: latest.id },
        },
        data: { supersededAt: new Date() },
      }),
      this.prisma.fleetCalibration.updateMany({
        where: { id: latest.id },
        data: { supersededAt: null },
      }),
    ]);
  }

  async create(dto: SaveCalibrationDto, by?: string) {
    const assetCode = asciiSafe(dto.assetCode.trim());
    if (!assetCode) throw new BadRequestException('Asset is required');
    const known = await this.prisma.fleetCalibration.findFirst({
      where: { assetCode, archivedAt: null },
      orderBy: [{ lastCalAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
    });
    const lastCalAt = dto.lastCalAt ? new Date(dto.lastCalAt) : new Date();
    if (Number.isNaN(lastCalAt.getTime()))
      throw new BadRequestException('Invalid calibration date');
    // A double click or a resent request must not record the same calibration twice.
    const twin = await this.prisma.fleetCalibration.findFirst({
      where: { assetCode, lastCalAt, archivedAt: null },
      select: { code: true },
    });
    if (twin)
      throw new ConflictException(
        `This calibration is already recorded (${twin.code})`,
      );
    const frequencyDays = dto.frequencyDays ?? known?.frequencyDays ?? null;
    const nextDueAt = frequencyDays
      ? dueDateFor(lastCalAt, frequencyDays)
      : null;
    const created = await this.prisma.fleetCalibration.create({
      data: {
        code: await this.nextCode(),
        assetCode,
        assetLabel: asciiSafe(
          (dto.assetLabel || known?.assetLabel || assetCode).trim(),
        ),
        model: dto.model
          ? asciiSafe(dto.model.trim())
          : (known?.model ?? asciiSafe((dto.assetLabel || assetCode).trim())),
        serial: dto.serial
          ? asciiSafe(dto.serial.trim())
          : (known?.serial ?? null),
        parentTruck: dto.parentTruck
          ? asciiSafe(dto.parentTruck.trim())
          : (known?.parentTruck ?? null),
        lastCalAt,
        nextDueAt,
        frequencyDays,
        // No result given = not done; never an assumed pass.
        result: dto.result ?? 'NOT_DONE',
        status: storedCalStatus(undefined, nextDueAt),
      },
    });
    await this.writeExtra(created.id, {
      method: dto.method ? asciiSafe(dto.method.trim()) : '',
      technician: dto.technician ? asciiSafe(dto.technician.trim()) : '',
      lot: dto.lot ? asciiSafe(dto.lot.trim()) : '',
      lotExpiry: dto.lotExpiry ? dto.lotExpiry.slice(0, 10) : '',
      calType: dto.calType ? asciiSafe(dto.calType.trim()) : '',
      notes: dto.notes ? asciiSafe(dto.notes.trim()) : '',
      bumpGas: dto.bumpGas ? asciiSafe(dto.bumpGas.trim()) : '',
      bumpResponse: dto.bumpResponse ? asciiSafe(dto.bumpResponse.trim()) : '',
      bumpResult: dto.bumpResult ? asciiSafe(dto.bumpResult.trim()) : '',
      certificateUrl: dto.certificateUrl || '',
      photoUrl: dto.photoUrl || '',
      readings: cleanReadings(dto.readings),
      edits: dto.overrideReason?.trim()
        ? [
            {
              at: new Date().toISOString(),
              reason: asciiSafe(
                `RESULT OVERRIDE - ${dto.overrideReason.trim()}`,
              ),
              ...(by ? { by } : {}),
            },
          ]
        : [],
    });
    await this.supersedeOlder(assetCode);
    return { data: await this.present(created) };
  }

  async update(id: string, dto: SaveCalibrationDto, by?: string) {
    const reason = dto.reason?.trim();
    if (!reason)
      throw new BadRequestException(
        'A reason is required to edit a calibration record',
      );
    const existing = await this.findRow(id);
    assertNotClientRecord('CALIBRATION', existing);
    const extra = await this.extraFor(existing.id);
    // Keep the client's gas form with the record before anything (the date) changes, so no edit can lose it.
    const client =
      extra.readings?.length && extra.lotExpiry
        ? null
        : await this.clientGasRecord(existing);
    const frequencyDays = dto.frequencyDays ?? existing.frequencyDays;
    const lastCalAt = dto.lastCalAt
      ? new Date(dto.lastCalAt)
      : existing.lastCalAt;
    if (lastCalAt && Number.isNaN(lastCalAt.getTime()))
      throw new BadRequestException('Invalid calibration date');
    const nextDueAt =
      lastCalAt && frequencyDays
        ? dueDateFor(lastCalAt, frequencyDays)
        : existing.nextDueAt;
    const row = await this.prisma.fleetCalibration.update({
      where: { id: existing.id },
      data: {
        assetLabel: dto.assetLabel
          ? asciiSafe(dto.assetLabel.trim())
          : existing.assetLabel,
        serial: dto.serial ? asciiSafe(dto.serial.trim()) : existing.serial,
        parentTruck: dto.parentTruck
          ? asciiSafe(dto.parentTruck.trim())
          : existing.parentTruck,
        result: dto.result ?? existing.result,
        frequencyDays,
        lastCalAt,
        nextDueAt,
        status: storedCalStatus(existing.status, nextDueAt),
      },
    });
    const typed = cleanReadings(dto.readings);
    await this.writeExtra(existing.id, {
      ...extra,
      method: dto.method != null ? asciiSafe(dto.method.trim()) : extra.method,
      technician:
        dto.technician != null
          ? asciiSafe(dto.technician.trim())
          : extra.technician,
      lot: dto.lot?.trim()
        ? asciiSafe(dto.lot.trim())
        : extra.lot || client?.lot || '',
      lotExpiry: extra.lotExpiry || client?.lotExpiry || '',
      calType:
        dto.calType != null ? asciiSafe(dto.calType.trim()) : extra.calType,
      readings: typed.length
        ? typed
        : readingsToShow(extra.readings, client?.readings),
      edits: [
        {
          at: new Date().toISOString(),
          reason: asciiSafe(reason),
          ...(by ? { by } : {}),
        },
        ...(extra.edits ?? []),
      ],
    });
    if (dto.lastCalAt) await this.supersedeOlder(existing.assetCode);
    return { data: await this.present(row) };
  }

  async addNote(id: string, text: string, by?: string) {
    const row = await this.findRow(id);
    await this.logEdit(row.id, `NOTE - ${text.trim()}`, by);
    return { data: await this.present(row) };
  }

  async getById(id: string) {
    const row = await this.findRow(id);
    return { data: await this.present(row) };
  }
}
