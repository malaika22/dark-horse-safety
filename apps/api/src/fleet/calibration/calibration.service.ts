import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  FleetCalibrationResult,
  FleetCalibrationStatus,
  Prisma,
} from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  asciiSafe,
  buildDueLabel,
  cmpField,
  dateRangeWhere,
  DAY_MS,
  daysUntil,
  fmtShortDate,
  labelOf,
  shortName,
} from '../common/fleet.util';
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
  readings?: Array<{ gas: string; reading?: string; expected?: string; result?: string }>;
  edits?: Array<{ at: string; reason: string }>;
  /** Earlier calibrations of this asset from the handoff, newest first. */
  history?: Array<{ date: string; result: string; technician: string; customer: string }>;
};

function calibrationStatusTone(status: FleetCalibrationStatus) {
  if (status === 'OVERDUE' || status === 'OUT_OF_SERVICE') return 'danger';
  if (status === 'DUE_SOON') return 'warning';
  return 'success';
}

@Injectable()
export class CalibrationService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureSeed() {
    return;
    const count = await this.prisma.fleetCalibration.count();
    if (count > 0) return;

    const employees = await this.prisma.employee.findMany({
      where: {
        archivedAt: null,
        status: 'ACTIVE',
        assignedTruck: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: { firstName: true, lastName: true, assignedTruck: true },
    });

    const trucks =
      employees.length > 0
        ? employees.map((e) =>
            asciiSafe((e.assignedTruck ?? 'TRUCK').toUpperCase()),
          )
        : ['TRUCK 101', 'TRUCK 204', 'TRUCK 318', 'TRUCK 422'];

    const now = new Date();
    const day = (offset: number) => new Date(now.getTime() + offset * DAY_MS);

    const calibrationDefs: Array<{
      model: string;
      assetCode: string;
      serial: string;
      status: FleetCalibrationStatus;
      result: FleetCalibrationResult;
      lastOffset: number;
      nextOffset: number;
      frequencyDays: number;
    }> = [
      {
        model: 'BW GAS ALERT MICRO',
        assetCode: 'GAS-001',
        serial: 'BWM-88421',
        status: 'CURRENT',
        result: 'PASS',
        lastOffset: -30,
        nextOffset: 335,
        frequencyDays: 365,
      },
      {
        model: 'MSA ALTAIR 4X',
        assetCode: 'GAS-002',
        serial: 'MSA-44102',
        status: 'DUE_SOON',
        result: 'PASS_WITH_ADJUSTMENT',
        lastOffset: -350,
        nextOffset: 10,
        frequencyDays: 365,
      },
      {
        model: 'RAE SYSTEMS MINIRAE 3000',
        assetCode: 'GAS-003',
        serial: 'RAE-22901',
        status: 'OVERDUE',
        result: 'FAILED',
        lastOffset: -400,
        nextOffset: -12,
        frequencyDays: 365,
      },
      {
        model: 'DRAGER X-AM 5600',
        assetCode: 'GAS-004',
        serial: 'DRG-77831',
        status: 'OUT_OF_SERVICE',
        result: 'FAILED',
        lastOffset: -420,
        nextOffset: -45,
        frequencyDays: 180,
      },
      {
        model: 'INDUSTRIAL SCIENTIFIC VENTIS',
        assetCode: 'GAS-005',
        serial: 'IS-99201',
        status: 'CURRENT',
        result: 'PASS',
        lastOffset: -60,
        nextOffset: 305,
        frequencyDays: 365,
      },
      {
        model: 'BW GAS ALERT QUATTRO',
        assetCode: 'GAS-006',
        serial: 'BWQ-11029',
        status: 'DUE_SOON',
        result: 'PASS',
        lastOffset: -340,
        nextOffset: 5,
        frequencyDays: 365,
      },
      {
        model: 'MSA ALTAIR 5X',
        assetCode: 'GAS-007',
        serial: 'MSA-55201',
        status: 'OVERDUE',
        result: 'PASS_WITH_ADJUSTMENT',
        lastOffset: -380,
        nextOffset: -8,
        frequencyDays: 365,
      },
      {
        model: 'RAE SYSTEMS PPBRAE 3000',
        assetCode: 'GAS-008',
        serial: 'RAE-88102',
        status: 'CURRENT',
        result: 'PASS',
        lastOffset: -15,
        nextOffset: 350,
        frequencyDays: 365,
      },
      {
        model: 'DRAGER PAC 8000',
        assetCode: 'GAS-009',
        serial: 'DRG-33102',
        status: 'DUE_SOON',
        result: 'PASS',
        lastOffset: -355,
        nextOffset: 3,
        frequencyDays: 365,
      },
      {
        model: 'INDUSTRIAL SCIENTIFIC MX6',
        assetCode: 'GAS-010',
        serial: 'IS-44102',
        status: 'CURRENT',
        result: 'PASS_WITH_ADJUSTMENT',
        lastOffset: -90,
        nextOffset: 275,
        frequencyDays: 365,
      },
    ];

    await this.prisma.fleetCalibration.createMany({
      data: calibrationDefs.map((def, i) => ({
        code: `CAL-${String(i + 1).padStart(4, '0')}`,
        assetCode: def.assetCode,
        assetLabel: asciiSafe(`${def.model} - ${def.serial}`),
        model: asciiSafe(def.model),
        serial: def.serial,
        parentTruck: trucks[i % trucks.length]!,
        lastCalAt: day(def.lastOffset),
        nextDueAt: day(def.nextOffset),
        result: def.result,
        status: def.status,
        frequencyDays: def.frequencyDays,
      })),
    });
  }

  private mapRow(row: {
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
    frequencyDays: number;
  }) {
    return {
      id: row.id,
      code: row.code,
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
      status: row.status,
      statusLabel: labelOf(row.status),
      statusTone: calibrationStatusTone(row.status),
      frequencyDays: row.frequencyDays,
    };
  }

  async list(query: CalibrationListQueryDto) {
    await this.ensureSeed();
    const { page, pageSize } = parsePage(query.page, query.pageSize);
    const dir = query.direction === 'asc' ? 'asc' : 'desc';
    const q = query.q?.trim();
    const dueRange = dateRangeWhere(query.from, query.to);
    const where: Prisma.FleetCalibrationWhereInput = {
      archivedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.asset?.trim()
        ? {
            OR: [
              {
                assetLabel: {
                  contains: query.asset.trim(),
                  mode: 'insensitive',
                },
              },
              {
                assetCode: { contains: query.asset.trim(), mode: 'insensitive' },
              },
              { model: { contains: query.asset.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.parentTruck?.trim()
        ? {
            parentTruck: {
              contains: query.parentTruck.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(dueRange ? { nextDueAt: dueRange } : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q, mode: 'insensitive' } },
              { assetCode: { contains: q, mode: 'insensitive' } },
              { assetLabel: { contains: q, mode: 'insensitive' } },
              { model: { contains: q, mode: 'insensitive' } },
              { serial: { contains: q, mode: 'insensitive' } },
              { parentTruck: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const sort = (query.sort ?? 'nextDueAt').toLowerCase();
    const orderBy: Prisma.FleetCalibrationOrderByWithRelationInput =
      sort === 'asset' ? { assetLabel: dir }
      : sort === 'model' ? { model: dir }
      : sort === 'status' ? { status: dir }
      : sort === 'lastCal' ? { lastCalAt: dir }
      : { nextDueAt: dir };
    const skip = (page - 1) * pageSize;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.fleetCalibration.count({ where }),
      this.prisma.fleetCalibration.findMany({ where, orderBy, skip, take: pageSize }),
    ]);
    return { data: paginate(rows.map((r) => this.mapRow(r)), total, page, pageSize) };
  }

  async kpi() {
    await this.ensureSeed();
    const [groups, nextDue] = await Promise.all([
      this.prisma.fleetCalibration.groupBy({
        by: ['status'],
        where: { archivedAt: null },
        _count: { _all: true },
      }),
      this.prisma.fleetCalibration.findFirst({
        where: { archivedAt: null, status: { in: ['DUE_SOON', 'CURRENT'] } },
        orderBy: { nextDueAt: 'asc' },
        select: { assetCode: true, nextDueAt: true },
      }),
    ]);
    const countOf = (status: FleetCalibrationStatus) =>
      groups.find((row) => row.status === status)?._count._all ?? 0;
    const overdue = countOf('OVERDUE');
    const dueSoon = countOf('DUE_SOON');
    const outOfService = countOf('OUT_OF_SERVICE');
    const current = countOf('CURRENT');
    const rowCount = groups.reduce((sum, row) => sum + row._count._all, 0);
    const nextDueHint = nextDue
      ? asciiSafe(`${nextDue.assetCode} - ${fmtShortDate(nextDue.nextDueAt)}`)
      : null;

    return {
      data: {
        cells: [
          {
            title: 'Calibrated',
            value: String(current),
            meta: 'WITHIN SCHEDULE',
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
            title: 'Out of Service',
            value: String(outOfService),
            meta: outOfService === 0 ? 'NO ASSETS FLAGGED' : 'CANNOT DEPLOY',
            filterKey: 'OUT_OF_SERVICE',
          },
        ],
        emptyHints: {
          OVERDUE: {
            title: 'ALL CALIBRATIONS ARE CURRENT.',
            subtitle: `${current} OF ${rowCount} MONITORS ARE WITHIN SCHEDULE.${
              nextDueHint ? ` NEXT DUE: ${nextDueHint}.` : ''
            }`,
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
          DUE_SOON: {
            title: 'NO CALIBRATIONS DUE SOON',
            subtitle: 'EVERYTHING IS WITHIN THE CURRENT WINDOW.',
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
          OUT_OF_SERVICE: {
            title: 'NO ASSETS OUT OF SERVICE',
            subtitle: 'ALL UNITS ARE AVAILABLE FOR DEPLOYMENT.',
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
          CURRENT: {
            title: 'NO CURRENT CALIBRATIONS',
            subtitle: 'CALIBRATED ASSETS WILL APPEAR HERE.',
            actionLabel: 'VIEW ALL CALIBRATIONS',
          },
        },
      },
    };
  }

  async markOutOfService(id: string) {
    await this.ensureSeed();
    const existing = await this.prisma.fleetCalibration.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!existing) throw new NotFoundException('Calibration not found');
    const row = await this.prisma.fleetCalibration.update({
      where: { id: existing.id },
      data: { status: 'OUT_OF_SERVICE', result: 'FAILED' },
    });
    return { data: this.mapRow(row) };
  }

  async adjustFrequency(id: string, dto: AdjustFrequencyDto) {
    await this.ensureSeed();
    const existing = await this.prisma.fleetCalibration.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!existing) throw new NotFoundException('Calibration not found');
    const nextDueAt = existing.lastCalAt
      ? new Date(existing.lastCalAt.getTime() + dto.frequencyDays * DAY_MS)
      : existing.nextDueAt;
    const now = new Date();
    let status: FleetCalibrationStatus = 'CURRENT';
    if (nextDueAt) {
      const days = daysUntil(nextDueAt, now)!;
      if (days < 0) status = 'OVERDUE';
      else if (days <= 30) status = 'DUE_SOON';
    }
    const row = await this.prisma.fleetCalibration.update({
      where: { id: existing.id },
      data: {
        frequencyDays: dto.frequencyDays,
        nextDueAt,
        status,
      },
    });
    return { data: this.mapRow(row) };
  }

  private async findRow(id: string) {
    const row = await this.prisma.fleetCalibration.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
    });
    if (!row) throw new NotFoundException('Calibration not found');
    return row;
  }

  /**
   * The cal gas used on the calibration day, from the client's inspection forms (supplement v7.11), matched by device
   * serial or asset number. The gas columns are the bottle's concentrations (0 = not in the bottle), so they are
   * shown as expected values; the device's own readings were not recorded. The expiry is most likely the lot's.
   */
  private async clientGasRecord(row: { assetCode: string; serial: string | null; lastCalAt: Date | null }) {
    if (!row.lastCalAt) return null;
    const [gas] = await this.prisma.$queryRaw<Array<{ p: Record<string, string> }>>`
      SELECT payload p FROM "HandoffRecord"
      WHERE dataset = 'supp_calibration_gas_readings'
        AND (payload->>'asset_number' = ${row.assetCode}
             OR (${row.serial ?? ''} <> '' AND upper(trim(payload->>'device_serial')) = upper(trim(${row.serial ?? ''}))))
        AND payload->>'submission_date' = ${row.lastCalAt.toISOString().slice(0, 10)}
      ORDER BY (payload->>'pass_fail' <> '') DESC
      LIMIT 1`;
    if (!gas) return null;
    const result = (gas.p.pass_fail ?? '').toUpperCase();
    const readings = (
      [
        ['H2S', gas.p.h2s, 'PPM'],
        ['CO', gas.p.carbon_monoxide, 'PPM'],
        ['LEL', gas.p.lel_methane, '% LEL'],
        ['O2', gas.p.oxygen, '% VOL'],
      ] as const
    )
      .filter(([, value]) => Number(value) > 0)
      .map(([name, value, unit]) => ({ gas: name, expected: `${value} ${unit}`, result }));
    return { lot: gas.p.cal_gas_lot_number ?? '', lotExpiry: gas.p.cal_gas_expiry_date ?? '', readings };
  }

  private async extraMap() {
    const map = new Map<string, CalibrationExtra>();
    try {
      await this.prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "FleetCalibrationExtra" (
          "calibrationId" TEXT PRIMARY KEY,
          extra JSONB NOT NULL,
          "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW()
        )`,
      );
      const rows = await this.prisma.$queryRawUnsafe<
        Array<{ calibrationId: string; extra: CalibrationExtra }>
      >(`SELECT "calibrationId", extra FROM "FleetCalibrationExtra"`);
      for (const row of rows) map.set(row.calibrationId, row.extra ?? {});
    } catch {
      return map;
    }
    return map;
  }

  private async writeExtra(id: string, extra: CalibrationExtra) {
    await this.extraMap();
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "FleetCalibrationExtra" ("calibrationId", extra, "updatedAt")
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT ("calibrationId") DO UPDATE SET extra = EXCLUDED.extra, "updatedAt" = NOW()`,
      id,
      JSON.stringify(extra),
    );
  }

  private async sensorsFor(assetCode: string) {
    try {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ profile: { sensors?: unknown } }>>(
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

  private frequencyLabel(days: number) {
    if (days === 90) return 'QUARTERLY';
    if (days === 180) return 'SEMI-ANNUAL';
    if (days === 365) return 'ANNUAL';
    return `${days} DAYS`;
  }

  private async present(row: {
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
    frequencyDays: number;
  }) {
    const [navTotal, navPrev, navNext, sameAsset, inspections, sensors, extras] = await Promise.all([
      this.prisma.fleetCalibration.count({ where: { archivedAt: null } }),
      row.nextDueAt
        ? this.prisma.fleetCalibration.findFirst({
            where: { archivedAt: null, nextDueAt: { lt: row.nextDueAt } },
            orderBy: { nextDueAt: 'desc' },
            select: { code: true },
          })
        : Promise.resolve(null),
      row.nextDueAt
        ? this.prisma.fleetCalibration.findFirst({
            where: { archivedAt: null, nextDueAt: { gt: row.nextDueAt } },
            orderBy: { nextDueAt: 'asc' },
            select: { code: true },
          })
        : Promise.resolve(null),
      this.prisma.fleetCalibration.findMany({
        where: { archivedAt: null, assetCode: row.assetCode, id: { not: row.id } },
        orderBy: { lastCalAt: 'desc' },
      }),
      this.prisma.fleetInspection.findMany({
        where: { archivedAt: null, assetCode: row.assetCode },
        orderBy: { inspectedAt: 'desc' },
        take: 8,
      }),
      this.sensorsFor(row.assetCode),
      this.extraMap(),
    ]);
    const extra = extras.get(row.id) ?? {};
    const gas = extra.lot || extra.readings?.length ? null : await this.clientGasRecord(row);
    const index = navPrev ? 1 : 0;
    const previous = sameAsset.find(
      (item) => item.lastCalAt && row.lastCalAt && item.lastCalAt < row.lastCalAt,
    ) ?? sameAsset[0] ?? null;
    const bump = inspections.find((item) => (item.type ?? '').toUpperCase().includes('BUMP'));
    const linked = inspections.find((item) => item.result === 'FAILED');
    const daysLeft = row.nextDueAt ? daysUntil(row.nextDueAt, new Date()) : null;
    return {
      ...this.mapRow(row),
      daysLeft,
      frequencyLabel: this.frequencyLabel(row.frequencyDays),
      method: extra.method ?? '',
      technician: extra.technician ?? '',
      lot: extra.lot ?? gas?.lot ?? '',
      lotExpiry: extra.lotExpiry ?? gas?.lotExpiry ?? '',
      calType: extra.calType ?? '',
      notes: extra.notes ?? '',
      bumpGas: extra.bumpGas ?? '',
      bumpResponse: extra.bumpResponse ?? '',
      bumpResult: extra.bumpResult ?? '',
      certificateUrl: extra.certificateUrl ?? '',
      photoUrl: extra.photoUrl ?? '',
      readings: extra.readings ?? gas?.readings ?? [],
      edits: extra.edits ?? [],
      history: extra.history ?? [],
      sensors,
      previous: previous
        ? { code: previous.code, dateLabel: fmtShortDate(previous.lastCalAt), resultLabel: labelOf(previous.result) }
        : null,
      bump: bump
        ? { code: bump.code, dateLabel: fmtShortDate(bump.inspectedAt), resultLabel: labelOf(bump.result) }
        : null,
      linkedInspection: linked
        ? {
            code: linked.code,
            dateLabel: fmtShortDate(linked.inspectedAt),
            resultLabel: labelOf(linked.result),
            afterCalibration: Boolean(
              linked.inspectedAt && row.lastCalAt && linked.inspectedAt >= row.lastCalAt,
            ),
          }
        : null,
      nav: {
        index: index + 1,
        total: navTotal,
        prevCode: navPrev?.code ?? null,
        nextCode: navNext?.code ?? null,
      },
    };
  }

  async create(dto: SaveCalibrationDto) {
    await this.ensureSeed();
    const assetCode = asciiSafe(dto.assetCode.trim());
    if (!assetCode) throw new BadRequestException('Asset is required');
    const known = await this.prisma.fleetCalibration.findFirst({
      where: { assetCode, archivedAt: null },
      orderBy: { lastCalAt: 'desc' },
    });
    const lastCalAt = dto.lastCalAt ? new Date(dto.lastCalAt) : new Date();
    const frequencyDays = dto.frequencyDays ?? known?.frequencyDays ?? 365;
    const nextDueAt = new Date(lastCalAt.getTime() + frequencyDays * DAY_MS);
    const days = daysUntil(nextDueAt, new Date()) ?? 0;
    const rows = await this.prisma.fleetCalibration.findMany({ select: { code: true } });
    const max = rows.reduce((n, item) => Math.max(n, Number(item.code.replace(/\D/g, '')) || 0), 0);
    const created = await this.prisma.fleetCalibration.create({
      data: {
        code: `CAL-${String(max + 1).padStart(4, '0')}`,
        assetCode,
        assetLabel: asciiSafe((dto.assetLabel || known?.assetLabel || assetCode).trim()),
        model: dto.model ? asciiSafe(dto.model.trim()) : known?.model ?? asciiSafe((dto.assetLabel || assetCode).trim()),
        serial: dto.serial ? asciiSafe(dto.serial.trim()) : known?.serial ?? null,
        parentTruck: dto.parentTruck ? asciiSafe(dto.parentTruck.trim()) : known?.parentTruck ?? null,
        lastCalAt,
        nextDueAt,
        frequencyDays,
        result: dto.result ?? 'PASS',
        status: days < 0 ? 'OVERDUE' : days <= 30 ? 'DUE_SOON' : 'CURRENT',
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
      readings: (dto.readings ?? []).filter((reading) => reading.gas.trim()).map((reading) => ({
        gas: asciiSafe(reading.gas.trim()),
        reading: reading.reading ? asciiSafe(reading.reading.trim()) : '',
        expected: reading.expected ? asciiSafe(reading.expected.trim()) : '',
        result: reading.result ? asciiSafe(reading.result.trim()) : '',
      })),
      edits: dto.overrideReason?.trim()
        ? [{ at: new Date().toISOString(), reason: asciiSafe(`RESULT OVERRIDE · ${dto.overrideReason.trim()}`) }]
        : [],
    });
    return { data: await this.present(created) };
  }

  async update(id: string, dto: SaveCalibrationDto) {
    await this.ensureSeed();
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('A reason is required to edit a calibration record');
    const existing = await this.findRow(id);
    const extras = await this.extraMap();
    const extra = extras.get(existing.id) ?? {};
    const frequencyDays = dto.frequencyDays ?? existing.frequencyDays;
    const lastCalAt = dto.lastCalAt ? new Date(dto.lastCalAt) : existing.lastCalAt;
    const nextDueAt = lastCalAt ? new Date(lastCalAt.getTime() + frequencyDays * DAY_MS) : existing.nextDueAt;
    const days = nextDueAt ? daysUntil(nextDueAt, new Date()) : null;
    const row = await this.prisma.fleetCalibration.update({
      where: { id: existing.id },
      data: {
        assetLabel: dto.assetLabel ? asciiSafe(dto.assetLabel.trim()) : existing.assetLabel,
        serial: dto.serial ? asciiSafe(dto.serial.trim()) : existing.serial,
        parentTruck: dto.parentTruck ? asciiSafe(dto.parentTruck.trim()) : existing.parentTruck,
        result: dto.result ?? existing.result,
        frequencyDays,
        lastCalAt,
        nextDueAt,
        status:
          existing.status === 'OUT_OF_SERVICE'
            ? 'OUT_OF_SERVICE'
            : days == null
              ? existing.status
              : days < 0
                ? 'OVERDUE'
                : days <= 30
                  ? 'DUE_SOON'
                  : 'CURRENT',
      },
    });
    await this.writeExtra(existing.id, {
      ...extra,
      method: dto.method != null ? asciiSafe(dto.method.trim()) : extra.method,
      technician: dto.technician != null ? asciiSafe(dto.technician.trim()) : extra.technician,
      lot: dto.lot != null ? asciiSafe(dto.lot.trim()) : extra.lot,
      calType: dto.calType != null ? asciiSafe(dto.calType.trim()) : extra.calType,
      readings: dto.readings
        ? dto.readings.map((reading) => ({
            gas: asciiSafe(reading.gas.trim()),
            reading: reading.reading ? asciiSafe(reading.reading.trim()) : '',
            expected: reading.expected ? asciiSafe(reading.expected.trim()) : '',
            result: reading.result ? asciiSafe(reading.result.trim()) : '',
          }))
        : extra.readings,
      edits: [{ at: new Date().toISOString(), reason: asciiSafe(reason) }, ...(extra.edits ?? [])],
    });
    return { data: await this.present(row) };
  }

  async getById(id: string) {
    await this.ensureSeed();
    const row = await this.findRow(id);
    return { data: await this.present(row) };
  }
}
