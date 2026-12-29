import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UnaccountedAsset, UnaccountedStatus } from '@prisma/client';
import {
  containsCi,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import {
  yardDayRangeWhere,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { asciiSafe, DAY_MS, fmtShortDate } from '../common/fleet.util';
import { ensureUnaccountedTable } from './ensure-unaccounted-table';

function money(value: Prisma.Decimal | number | null | undefined) {
  if (value == null) return '—';
  return Number(value).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });
}

const ymdShift = (ymd: string, days: number) =>
  new Date(Date.parse(`${ymd}T12:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

/** The yard (Texas) quarter that `ymd` falls in: its label and first and last day. */
export function yardQuarter(ymd = yardTodayYmd()) {
  const [year, month] = ymd.split('-').map(Number) as [number, number];
  const q = Math.floor((month - 1) / 3);
  const from = `${year}-${String(q * 3 + 1).padStart(2, '0')}-01`;
  const next =
    q === 3
      ? `${year + 1}-01-01`
      : `${year}-${String(q * 3 + 4).padStart(2, '0')}-01`;
  return { label: `Q${q + 1} ${year}`, from, to: ymdShift(next, -1) };
}

/** Yard days left in the locate window: 0 on its last day, negative once it has passed. */
export function locateDaysLeft(
  markedMissingAt: Date,
  locateDays: number,
  today = yardTodayYmd(),
) {
  const marked = Date.parse(`${yardYmd(markedMissingAt)}T00:00:00Z`);
  return (
    locateDays -
    Math.round((Date.parse(`${today}T00:00:00Z`) - marked) / DAY_MS)
  );
}

/** Overdue is worked out when read, never stored by a read. */
export function effectiveStatus(
  status: UnaccountedStatus,
  daysLeft: number,
): UnaccountedStatus {
  if (status !== 'LOCATING' && status !== 'OVERDUE') return status;
  return daysLeft < 0 ? 'OVERDUE' : 'LOCATING';
}

const OPEN: UnaccountedStatus[] = ['LOCATING', 'OVERDUE'];

const REPORTED = 'REPORTED MISSING';

/**
 * On the list only because the client's register says "Unconfirmed": it wasn't on its truck's latest inventory. That is
 * not a loss, nobody reported it missing. It stops being so once somebody reports, charges or writes it off.
 */
export function isUnconfirmed(row: {
  status: string;
  history: Prisma.JsonValue;
}) {
  const entries = (Array.isArray(row.history) ? row.history : []).map((line) =>
    String((line as { entry?: unknown } | null)?.entry ?? ''),
  );
  return (
    OPEN.includes(row.status as UnaccountedStatus) &&
    entries.some((entry) => entry.startsWith('CLIENT REGISTER:')) &&
    !entries.some((entry) => entry.startsWith(REPORTED))
  );
}

/** The ids `isUnconfirmed` is true for, so the lists can filter and count in the database. */
async function unconfirmedIds(prisma: PrismaService) {
  const rows = await prisma.unaccountedAsset.findMany({
    where: { archivedAt: null, status: { in: OPEN } },
    select: { id: true, status: true, history: true },
  });
  return rows.filter(isUnconfirmed).map((row) => row.id);
}

/**
 * Somebody reports an asset missing that the register only calls unconfirmed: the same case becomes a real one, its
 * locate window starts today and the register's lines stay in its history. Any other open case is refused.
 */
export async function reportOpenCase(
  prisma: PrismaService,
  open: UnaccountedAsset,
  report: {
    by: string;
    truck?: string | null;
    holder?: string | null;
    value?: number | null;
  },
) {
  if (!isUnconfirmed(open))
    throw new ConflictException(
      `${open.assetCode} is already on the unaccounted list`,
    );
  const now = new Date();
  return prisma.unaccountedAsset.update({
    where: { id: open.id },
    data: {
      markedMissingAt: now,
      locateDays: 14,
      status: 'LOCATING',
      lastTruck: report.truck || open.lastTruck,
      lastHolder: report.holder || open.lastHolder,
      ...(report.value == null ? {} : { replacementValue: report.value }),
      history: [
        ...(open.history as Prisma.JsonArray),
        { at: now.toISOString(), entry: asciiSafe(`${REPORTED}${report.by}`) },
      ],
    },
  });
}

/** List tabs. The default (and the KPI "Items") is every row not recovered. */
export function statusWhere(
  status?: string,
  unconfirmed: string[] = [],
): Prisma.UnaccountedAssetWhereInput {
  const key = (status ?? '').toUpperCase();
  switch (key) {
    case 'ALL':
      return {};
    case 'UNCONFIRMED':
      return { id: { in: unconfirmed } };
    // Reported missing by somebody, and still being looked for.
    case 'OPEN':
      return { status: { in: OPEN }, id: { notIn: unconfirmed } };
    case 'CHARGE_PENDING':
    case 'WRITTEN_OFF':
    case 'RECOVERED':
      return { status: key };
    default:
      return { status: { not: 'RECOVERED' } };
  }
}

@Injectable()
export class UnaccountedService {
  constructor(private readonly prisma: PrismaService) {}

  private mapRow(row: UnaccountedAsset) {
    const left = locateDaysLeft(row.markedMissingAt, row.locateDays);
    const status = effectiveStatus(row.status, left);
    const unconfirmed = isUnconfirmed(row);
    const tone = unconfirmed
      ? 'warning'
      : status === 'WRITTEN_OFF'
        ? 'muted'
        : status === 'OVERDUE'
          ? 'danger'
          : status === 'CHARGE_PENDING'
            ? 'warning'
            : status === 'RECOVERED'
              ? 'success'
              : 'info';
    return {
      id: row.id,
      assetLabel: row.assetLabel,
      assetCode: row.assetCode,
      replacementValue:
        row.replacementValue == null ? null : Number(row.replacementValue),
      valueLabel: money(row.replacementValue),
      lastTruck: row.lastTruck,
      lastHolder: row.lastHolder,
      lastSeenBy: row.lastSeenBy,
      markedOn: fmtShortDate(row.markedMissingAt),
      locateDays: row.locateDays,
      daysLeft: left,
      unconfirmed,
      // Nobody reported it, so no window runs.
      locateLabel: unconfirmed
        ? 'NOT REPORTED MISSING'
        : !OPEN.includes(status)
          ? '—'
          : left < 0
            ? `OVERDUE ${-left} ${left === -1 ? 'DAY' : 'DAYS'}`
            : `${left} ${left === 1 ? 'DAY' : 'DAYS'} LEFT`,
      status,
      statusLabel: unconfirmed ? 'NOT CONFIRMED' : status.replace('_', ' '),
      statusTone: tone,
      chargeMethod: row.chargeMethod,
      chargeReason: row.chargeReason,
      notifyTechnician: row.notifyTechnician,
      chargedAmount: row.chargedAmount ? Number(row.chargedAmount) : null,
      history: Array.isArray(row.history) ? row.history : [],
    };
  }

  async list(query: {
    q?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }) {
    await ensureUnaccountedTable(this.prisma);
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const text = containsCi(query.q);
    const where: Prisma.UnaccountedAssetWhereInput = {
      archivedAt: null,
      AND: [
        statusWhere(query.status, await unconfirmedIds(this.prisma)),
        text
          ? {
              OR: [
                { assetLabel: text },
                { assetCode: text },
                { lastHolder: text },
                { lastSeenBy: text },
                { lastTruck: text },
              ],
            }
          : {},
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.unaccountedAsset.count({ where }),
      this.prisma.unaccountedAsset.findMany({
        where,
        orderBy: [{ markedMissingAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
      }),
    ]);
    return {
      data: paginate(
        rows.map((row) => this.mapRow(row)),
        total,
        page,
        pageSize,
      ),
    };
  }

  async kpi() {
    await ensureUnaccountedTable(this.prisma);
    const quarter = yardQuarter();
    const live = { archivedAt: null };
    const unconfirmed = await unconfirmedIds(this.prisma);
    const [marked, recovered, charged] = await Promise.all([
      this.prisma.unaccountedAsset.aggregate({
        where: { ...live, status: { in: OPEN }, id: { notIn: unconfirmed } },
        _count: { _all: true, replacementValue: true },
        _sum: { replacementValue: true },
      }),
      // A recovered row takes no more actions, so its updatedAt is when it was recovered.
      this.prisma.unaccountedAsset.aggregate({
        where: {
          ...live,
          status: 'RECOVERED',
          AND: [yardDayRangeWhere('updatedAt', quarter.from, quarter.to)],
        },
        _count: { _all: true },
        _sum: { replacementValue: true },
      }),
      this.prisma.unaccountedAsset.aggregate({
        where: { ...live, status: 'CHARGE_PENDING' },
        _count: { _all: true },
        _sum: { chargedAmount: true },
      }),
    ]);
    const noValue = marked._count._all - marked._count.replacementValue;
    return {
      data: {
        quarter: quarter.label,
        cells: [
          {
            title: 'Not confirmed',
            value: String(unconfirmed.length),
            meta: "NOT ON THEIR TRUCK'S LAST INVENTORY",
          },
          {
            title: 'Reported missing',
            value: String(marked._count._all),
            // No value on any of them: said in words, not a made-up $0.
            meta: !marked._count._all
              ? 'NONE BEING LOOKED FOR'
              : `${marked._count.replacementValue ? money(marked._sum.replacementValue) : ''}${noValue ? `${marked._count.replacementValue ? ' · ' : ''}${noValue} WITH NO VALUE` : ''}`,
          },
          {
            title: 'Recovered',
            value: String(recovered._count._all),
            meta: `IN ${quarter.label} · ${money(recovered._sum.replacementValue ?? 0)}`,
          },
          {
            title: 'Charged',
            value: String(charged._count._all),
            meta: `TECHNICIANS · ${money(charged._sum.chargedAmount ?? 0)}`,
          },
        ],
      },
    };
  }

  private async find(id: string, allowed: UnaccountedStatus[], action: string) {
    await ensureUnaccountedTable(this.prisma);
    const row = await this.prisma.unaccountedAsset.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Unaccounted asset not found');
    if (!allowed.includes(row.status)) {
      throw new ConflictException(
        `${row.assetCode} is ${row.status.replace('_', ' ').toLowerCase()}, so it can't be ${action}`,
      );
    }
    return row;
  }

  private history(row: { history: Prisma.JsonValue }, entry: string) {
    const current = Array.isArray(row.history) ? row.history : [];
    return [
      ...current,
      { at: new Date().toISOString(), entry: asciiSafe(entry) },
    ];
  }

  async report(dto: {
    assetLabel?: string;
    assetCode: string;
    replacementValue?: number | null;
    lastTruck?: string;
    lastHolder?: string;
  }) {
    await ensureUnaccountedTable(this.prisma);
    const code = asciiSafe(dto.assetCode.trim().toUpperCase());
    if (!code) throw new BadRequestException('Asset ID is required');
    const open = await this.prisma.unaccountedAsset.findFirst({
      where: {
        assetCode: code,
        archivedAt: null,
        status: { not: 'RECOVERED' },
      },
    });
    if (open) {
      const updated = await reportOpenCase(this.prisma, open, {
        by: '',
        truck:
          dto.lastTruck?.trim() &&
          asciiSafe(dto.lastTruck.trim().toUpperCase()),
        holder:
          dto.lastHolder?.trim() &&
          asciiSafe(dto.lastHolder.trim().toUpperCase()),
        value: dto.replacementValue,
      });
      return { data: this.mapRow(updated) };
    }
    // The client register names the asset and its truck when the reporter leaves them blank.
    const [register] = await this.prisma.$queryRaw<
      Array<{ description: string | null; truck: string | null }>
    >`
      SELECT payload->'fields'->>'Description' AS description, payload->'fields'->>'Current Truck' AS truck
      FROM "HandoffRecord"
      WHERE dataset = 'supp_ref_register_asset_register' AND upper(payload->'fields'->>'Asset #') = ${code}
      LIMIT 1`;
    const label = dto.assetLabel?.trim() || register?.description?.trim();
    if (!label)
      throw new BadRequestException(
        `${code} is not in the asset register; enter the asset name`,
      );
    const truck = dto.lastTruck?.trim() || register?.truck?.trim();
    const created = await this.prisma.unaccountedAsset.create({
      data: {
        assetLabel: asciiSafe(label.toUpperCase()),
        assetCode: code,
        replacementValue:
          dto.replacementValue == null
            ? null
            : new Prisma.Decimal(dto.replacementValue),
        lastTruck: truck ? asciiSafe(truck.toUpperCase()) : null,
        lastHolder: dto.lastHolder?.trim()
          ? asciiSafe(dto.lastHolder.trim().toUpperCase())
          : null,
        markedMissingAt: new Date(),
        locateDays: 14,
        status: 'LOCATING',
        history: [{ at: new Date().toISOString(), entry: REPORTED }],
      },
    });
    return { data: this.mapRow(created) };
  }

  async extend(id: string, days: number) {
    if (!Number.isFinite(days) || days < 1) {
      throw new BadRequestException('Extension days must be at least 1');
    }
    const row = await this.find(id, OPEN, 'given more time');
    const updated = await this.prisma.unaccountedAsset.update({
      where: { id },
      data: {
        locateDays: row.locateDays + Math.round(days),
        status: 'LOCATING',
        history: this.history(
          row,
          `LOCATE WINDOW EXTENDED ${Math.round(days)} DAYS`,
        ),
      },
    });
    return { data: this.mapRow(updated) };
  }

  async recover(id: string) {
    const row = await this.find(
      id,
      [...OPEN, 'CHARGE_PENDING', 'WRITTEN_OFF'],
      'marked recovered',
    );
    const updated = await this.prisma.unaccountedAsset.update({
      where: { id },
      data: {
        status: 'RECOVERED',
        history: this.history(
          row,
          isUnconfirmed(row) ? 'LOCATION CONFIRMED' : 'MARKED RECOVERED',
        ),
      },
    });
    return { data: this.mapRow(updated) };
  }

  async writeOff(id: string) {
    const row = await this.find(id, [...OPEN, 'CHARGE_PENDING'], 'written off');
    const updated = await this.prisma.unaccountedAsset.update({
      where: { id },
      data: {
        status: 'WRITTEN_OFF',
        history: this.history(row, 'WRITTEN OFF'),
      },
    });
    return { data: this.mapRow(updated) };
  }

  /** Charges the employee picked by id or code; a name is never matched. */
  async charge(
    id: string,
    dto: {
      method: 'BONUS' | 'PAY';
      reason: string;
      notify: boolean;
      employeeId: string;
    },
  ) {
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    const row = await this.find(id, OPEN, 'charged');
    const value = row.replacementValue;
    if (value == null) {
      throw new BadRequestException(
        `${row.assetCode} has no replacement value on record, so there is nothing to charge`,
      );
    }
    const employee = await this.prisma.employee.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id: dto.employeeId }, { code: dto.employeeId }],
      },
      select: {
        code: true,
        firstName: true,
        lastName: true,
        userId: true,
        email: true,
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const who = asciiSafe(
      `${employee.firstName} ${employee.lastName}`.trim().toUpperCase(),
    );
    const quarter = yardQuarter().label;
    let userId: string | null = null;
    if (dto.method === 'BONUS') {
      const user = employee.userId
        ? { id: employee.userId }
        : employee.email
          ? await this.prisma.user.findFirst({
              where: { email: { equals: employee.email, mode: 'insensitive' } },
              select: { id: true },
            })
          : null;
      if (!user) {
        throw new BadRequestException(
          `${who} has no app login, so a bonus deduction can't be recorded`,
        );
      }
      userId = user.id;
    }
    // Claim the row first, so a double click can't record two deductions.
    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.unaccountedAsset.updateMany({
        where: { id, status: { in: OPEN } },
        data: { status: 'CHARGE_PENDING' },
      });
      if (!claimed.count)
        throw new ConflictException(
          `${row.assetCode} has already been charged`,
        );
      if (userId) {
        await tx.bonusDeduction.create({
          data: {
            userId,
            amount: value,
            quarterLabel: quarter,
            reason: asciiSafe(`${row.assetCode} ${row.assetLabel}: ${reason}`),
          },
        });
      }
      return tx.unaccountedAsset.update({
        where: { id },
        data: {
          chargeMethod: dto.method,
          chargeReason: asciiSafe(reason),
          notifyTechnician: dto.notify,
          chargedAmount: value,
          history: this.history(
            row,
            `CHARGED ${money(value)} TO ${employee.code} VIA ${dto.method === 'BONUS' ? `${quarter} BONUS · BONUS RECORDED` : 'PAY (RECORDED ONLY)'}${dto.notify ? ' · TECHNICIAN TOLD' : ''}`,
          ),
        },
      });
    });
    return {
      data: {
        ...this.mapRow(updated),
        message: asciiSafe(
          `RECORDED A ${money(value)} DEDUCTION AGAINST ${who} ${dto.method === 'BONUS' ? `${quarter} BONUS` : 'PAY (NOT SENT TO PAYROLL)'}.`,
        ),
      },
    };
  }
}
