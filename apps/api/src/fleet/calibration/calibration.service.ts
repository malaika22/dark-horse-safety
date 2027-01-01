import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FleetCalibration,
  FleetCalibrationResult,
  FleetCalibrationStatus,
  Prisma,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import {
  yardDayRangeWhere,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { assertNotClientRecord, isClientRecord, NOT_CLIENT } from '../../common/client-record';
import { assetKey, assetsNow } from '../common/asset-now';
import { customerIdsByName, employeeIdsByName, linked } from '../common/record-links';
import { slug } from '../trucks/trucks.snapshot';
import {
  asciiSafe,
  buildDueLabel,
  daysUntil,
  fmtShortDate,
  DAY_MS,
  labelOf,
  parseDate,
} from '../common/fleet.util';
import {
  CAL_STATUSES,
  calStatusOf,
  calStatusTone,
  dueDateFor,
  readingsToShow,
  storedCalStatus,
  type CalStatus,
} from './calibration-status';
import { calibrationsNow, latestCalibrationOf, latestCalibrations, LATEST_FIRST, setCalibrationNow, type CalibrationChange } from './calibration-now';
import {
  AdjustFrequencyDto,
  CalibrationListQueryDto,
  SaveCalibrationDto,
} from './dto/calibration.dto';
import { nextCode } from '../../common/services/next-code';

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

/** List order; `id` breaks ties, so paging and the detail's Previous / Next never repeat or skip a row. No date goes last. */
export function sortCalibrations<T extends CalRow>(rows: T[], sort?: string | null, dir: 'asc' | 'desc' = 'desc', today = yardTodayYmd()) {
  const key = (sort ?? 'nextDueAt').toLowerCase();
  const value = (row: T): string | number | null =>
    key === 'asset'
      ? row.assetLabel
      : key === 'model'
        ? row.model
        : key === 'status'
          ? CAL_STATUSES.indexOf(calStatusOf(row, today))
          : ((key === 'lastcal' ? row.lastCalAt : row.nextDueAt)?.getTime() ?? null);
  const sign = dir === 'asc' ? 1 : -1;
  const keyed = rows.map((row) => ({ row, by: value(row) }));
  keyed.sort((a, b) => {
    if (a.by === null || b.by === null) return Number(a.by === null) - Number(b.by === null) || a.row.id.localeCompare(b.row.id);
    return (a.by < b.by ? -sign : a.by > b.by ? sign : 0) || a.row.id.localeCompare(b.row.id);
  });
  return keyed.map(({ row }) => row);
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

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

const isPass = (result?: string | null) => result === 'PASS' || result === 'PASS_WITH_ADJUSTMENT';

/** What a manager's own result let past: a pass although a sensor failed, or although nothing was measured. Null when it let nothing past. */
export function passedAnyway(dto: Pick<SaveCalibrationDto, 'result' | 'overrideReason' | 'bumpResult' | 'readings'>) {
  if (!dto.overrideReason?.trim() || !isPass(dto.result)) return null;
  const measured = cleanReadings(dto.readings).filter((reading) => /^(PASS|FAIL)/i.test(reading.result));
  const failed = measured.filter((reading) => /^FAIL/i.test(reading.result));
  if (/^FAIL/i.test(dto.bumpResult?.trim() ?? '')) return 'The bump test failed.';
  if (failed.length) return `${failed.length} of ${measured.length} sensors failed the calibration (${failed.map((reading) => reading.gas).join(', ')}).`;
  return measured.length || dto.bumpResult?.trim() ? null : 'No readings were entered.';
}

const isBump = (calType?: string | null) => (calType ?? '').trim().toUpperCase() === 'BUMP TEST';

@Injectable()
export class CalibrationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every asset's latest calibration as it stands today: with what the app set beside a client's form, and the truck and
   * name the asset has now. One row per asset, so the filters and the order run in memory.
   */
  private async shown() {
    return this.onAssets(await latestCalibrations(this.prisma));
  }

  private async onAssets<T extends CalRow>(rows: T[]): Promise<T[]> {
    const now = await assetsNow(this.prisma, rows.map((row) => row.assetCode));
    return rows.map((row) => {
      const asset = now.get(assetKey(row.assetCode));
      return { ...row, parentTruck: asset?.truck ?? row.parentTruck, assetLabel: asset?.name ?? row.assetLabel };
    });
  }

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
    const today = yardTodayYmd();
    const has = (text: string | undefined, ...values: Array<string | null>) =>
      !text || values.some((value) => value?.toUpperCase().includes(text.toUpperCase()));
    const due = (row: CalRow) => (row.nextDueAt ? yardYmd(row.nextDueAt) : '');
    const matching = (await this.shown())
      .filter((row) => !query.status || calStatusOf(row, today) === query.status)
      .filter((row) => has(asset, row.assetLabel, row.assetCode, row.model))
      .filter((row) => has(query.parentTruck?.trim(), row.parentTruck))
      .filter((row) => !(from || to) || (due(row) >= (from || '1900-01-01') && due(row) <= (to || '2999-12-31')))
      .filter((row) => has(q, row.code, row.assetCode, row.assetLabel, row.model, row.serial, row.parentTruck));
    const total = matching.length;
    const rows = sortCalibrations(matching, query.sort, dir, today).slice((page - 1) * pageSize, page * pageSize);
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
    const rows = sortCalibrations(await this.shown(), 'nextDueAt', 'asc', today);
    const countOf = (status: CalStatus) => rows.filter((row) => calStatusOf(row, today) === status).length;
    const nextDue = rows.find((row) => ['DUE_SOON', 'CURRENT'].includes(calStatusOf(row, today)));
    const overdue = countOf('OVERDUE');
    const dueSoon = countOf('DUE_SOON');
    const outOfService = countOf('OUT_OF_SERVICE');
    const current = countOf('CURRENT');
    const noInterval = countOf('NO_INTERVAL');
    const rowCount = rows.length;
    const nextDueHint = nextDue
      ? `Next is ${asciiSafe(nextDue.assetCode)}: ${buildDueLabel(nextDue.nextDueAt)}`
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
            title: 'No calibrations are overdue',
            subtitle: `${current + dueSoon} of ${rowCount} are within schedule.${nextDueHint ? ` ${nextDueHint}.` : ''}`,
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
    return (await calibrationsNow(this.prisma, [existing]))[0];
  }

  async markOutOfService(id: string, by?: string) {
    const existing = await this.findByCode(id);
    if (existing.status === 'OUT_OF_SERVICE')
      return { data: this.mapRow(existing) };
    // The result stays what the form says; the status alone takes the asset out of service.
    const row = await this.change(existing, { status: 'OUT_OF_SERVICE' }, 'MARKED OUT OF SERVICE', by);
    return { data: this.mapRow((await this.onAssets([row]))[0]) };
  }

  async adjustFrequency(id: string, dto: AdjustFrequencyDto, by?: string) {
    const existing = await this.findByCode(id);
    // After a bump test lastCalAt is the day of that check; the full calibration's own day is its due date less its interval.
    const calibratedAt =
      isBump((await this.extraFor(existing.id)).calType)
        ? existing.nextDueAt && existing.frequencyDays
          ? dueDateFor(existing.nextDueAt, -existing.frequencyDays)
          : null
        : existing.lastCalAt;
    const nextDueAt = calibratedAt
      ? dueDateFor(calibratedAt, dto.frequencyDays)
      : existing.nextDueAt;
    const was = existing.frequencyDays
      ? `${existing.frequencyDays} DAYS`
      : 'NOT SET';
    const row = await this.change(
      existing,
      {
        frequencyDays: dto.frequencyDays,
        nextDueAt,
        status: storedCalStatus(existing.status, nextDueAt),
      },
      `INTERVAL ${was} -> ${dto.frequencyDays} DAYS`,
      by,
    );
    return { data: this.mapRow((await this.onAssets([row]))[0]) };
  }

  /** On the row of a calibration made in the app; beside the row of a client's. Logged either way. */
  private async change(existing: FleetCalibration, change: CalibrationChange, reason: string, by?: string) {
    if (isClientRecord('CALIBRATION', existing)) return setCalibrationNow(this.prisma, existing.id, change, reason, by);
    const row = await this.prisma.fleetCalibration.update({ where: { id: existing.id }, data: change });
    await this.logEdit(existing.id, reason, by);
    return row;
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
          },
        ],
      },
      orderBy: LATEST_FIRST,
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
    const rows = sortCalibrations(await latestCalibrations(this.prisma), 'nextDueAt', 'asc');
    const at = rows.findIndex((row) => row.id === id);
    return at < 0 ? null : { pos: at + 1, total: rows.length, prev: rows[at - 1]?.code ?? null, next: rows[at + 1]?.code ?? null };
  }

  /** `form` is the row as stored: the client's own dates find its gas form and its neighbours. */
  private async present(form: CalRow) {
    const [row] = await this.onAssets(await calibrationsNow(this.prisma, [form]));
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
        this.clientGasRecord(form),
      ]);
    const [people, customers] = await Promise.all([
      employeeIdsByName(this.prisma, [extra.technician]),
      customerIdsByName(this.prisma, [extra.customer]),
    ]);
    const previous =
      sameAsset.find(
        (item) =>
          item.lastCalAt && form.lastCalAt && item.lastCalAt < form.lastCalAt,
      ) ?? null;
    const newer =
      sameAsset.find(
        (item) =>
          item.lastCalAt && form.lastCalAt && item.lastCalAt > form.lastCalAt,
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
      /** The day the client's form gives, when another one was set in the app. */
      formDate: form.lastCalAt && row.lastCalAt && yardYmd(form.lastCalAt) !== yardYmd(row.lastCalAt) ? form.lastCalAt : null,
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

  /** Only an asset's latest calibration is listed; the earlier ones stay as its previous records (nothing archived). */
  private async supersedeOlder(assetCode: string) {
    await this.prisma.$transaction(async (tx) => {
      // Two people saving the same asset at once marked each other's rows and deadlocked.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`calibration:${assetCode}`}))`;
      const latest = await tx.fleetCalibration.findFirst({
        where: { assetCode, archivedAt: null },
        orderBy: [
          { lastCalAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { id: true },
      });
      if (!latest) return;
      // A client's row is not marked: a newer calibration's date alone puts it behind (LATEST_FIRST).
      await tx.fleetCalibration.updateMany({
        where: {
          ...NOT_CLIENT.CALIBRATION,
          assetCode,
          archivedAt: null,
          supersededAt: null,
          id: { not: latest.id },
        },
        data: { supersededAt: new Date() },
      });
      await tx.fleetCalibration.updateMany({
        where: { ...NOT_CLIENT.CALIBRATION, id: latest.id },
        data: { supersededAt: null },
      });
    });
  }

  /** The line of the Override Log. */
  private noteOverride(tx: Prisma.TransactionClient, row: { id: string; code: string; assetCode: string }, passed: string, result: string, reason: string, user: AuthUser) {
    return new RecordEventsService(this.prisma).record(tx, { type: 'CALIBRATION', id: row.id, action: 'OVERRIDE', old: { conflict: passed }, new: { code: row.code, asset: row.assetCode, result }, reason, user });
  }

  async create(dto: SaveCalibrationDto, by?: string, user?: AuthUser) {
    const assetCode = asciiSafe(dto.assetCode.trim());
    if (!assetCode) throw new BadRequestException('Asset is required');
    const latest = await latestCalibrationOf(this.prisma, assetCode);
    // With the truck and the name the asset has now, not the ones on its last form.
    const known = latest && (await this.onAssets([latest]))[0];
    const lastCalAt = parseDate(dto.lastCalAt) ?? new Date();
    if (lastCalAt.getTime() > Date.now() + DAY_MS) throw new BadRequestException('The calibration date is in the future');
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
    // A bump test is a daily check: the full calibration stays due when it was.
    const nextDueAt = isBump(dto.calType)
      ? (known?.nextDueAt ?? null)
      : frequencyDays
        ? dueDateFor(lastCalAt, frequencyDays)
        : null;
    const code = await nextCode(this.prisma, 'calibration');
    const passed = user && passedAnyway(dto);
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.fleetCalibration.create({
        data: {
          code,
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
      if (passed) await this.noteOverride(tx, row, passed, row.result, dto.overrideReason!, user);
      return row;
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

  async update(id: string, dto: SaveCalibrationDto, by?: string, user?: AuthUser) {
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
    const lastCalAt = parseDate(dto.lastCalAt) ?? existing.lastCalAt;
    if (dto.lastCalAt && lastCalAt && lastCalAt.getTime() > Date.now() + DAY_MS) throw new BadRequestException('The calibration date is in the future');
    const nextDueAt =
      lastCalAt && frequencyDays && !isBump(dto.calType ?? extra.calType)
        ? dueDateFor(lastCalAt, frequencyDays)
        : existing.nextDueAt;
    const change: Prisma.FleetCalibrationUpdateArgs = {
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
    };
    // A failed calibration made a pass lets the asset past its block: for the Override Log.
    const row =
      user && existing.result === 'FAILED' && isPass(dto.result)
        ? await this.prisma.$transaction(async (tx) => {
            await this.noteOverride(tx, existing, 'The calibration had failed.', dto.result!, reason, user);
            return tx.fleetCalibration.update(change);
          })
        : await this.prisma.fleetCalibration.update(change);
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
