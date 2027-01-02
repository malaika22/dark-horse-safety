import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma, SalesActivityType } from '@prisma/client';
import { refuseUnlessManager } from '../../auth/guards/admin.guard';
import { MailService } from '../../auth/mail.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
  userLabel,
} from '../../common/services/export.service';
import {
  containsCi,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { PrismaService } from '../../prisma/prisma.service';
import { REP_ACTIVITY } from '../common/rep-activity';
import { eodRepWhere } from '../common/rep.util';
import { actorLabel } from '../../safety/records/safety-input';
import { dueAt, reportStatus, storedDay } from '../accountability/accountability.service';
import { FLEET_TZ } from '../../fleet/common/fleet.util';
import { yardDayEnd, yardDayRangeWhere, yardDayStart, yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import {
  CreateEodReportDto,
  EodReportListQueryDto,
  RemindEodDto,
  RequestEodDetailDto,
  UpdateEodReportDto,
} from './dto/eod-report.dto';

const SORT_MAP: Record<string, string> = {
  reportDate: 'reportDate',
  date: 'reportDate',
  reportCode: 'reportCode',
  createdAt: 'createdAt',
  status: 'status',
  submittedAt: 'submittedAt',
  activities: 'activitiesCount',
  activitiesCount: 'activitiesCount',
  pipeline: 'pipelineValue',
  pipelineAdded: 'pipelineValue',
  pipelineValue: 'pipelineValue',
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * A search box day ("2026-09-10", "9/10/2026", "Sep 10, 2026", "sep 10") as "YYYY-MM-DD", or null. With no year, the
 * latest such day on or before today.
 */
export function parseSearchDay(q: string, today: string): string | null {
  const t = q.trim().toLowerCase();
  let y: number | null = null;
  let m: number;
  let d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (hit) [y, m, d] = [+hit[1], +hit[2], +hit[3]];
  else if ((hit = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(t))) [y, m, d] = [hit[3] ? +hit[3] : null, +hit[1], +hit[2]];
  else if ((hit = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(t)) && MONTHS.includes(hit[1]))
    [y, m, d] = [hit[3] ? +hit[3] : null, MONTHS.indexOf(hit[1]) + 1, +hit[2]];
  else return null;
  const ymd = (year: number) => `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const day = y ?? (ymd(+today.slice(0, 4)) <= today ? +today.slice(0, 4) : +today.slice(0, 4) - 1);
  const out = ymd(day);
  const check = new Date(`${out}T12:00:00Z`);
  return check.getUTCMonth() + 1 === m && check.getUTCDate() === d ? out : null;
}

/** A form exported twice comes in as the same block of lines repeated: keep the first `count` when that is the case. */
export function dropRepeatedLines<T extends { summary: string }>(lines: T[], count: number) {
  if (count <= 0 || lines.length <= count || lines.length % count) return lines;
  return lines.every((line, i) => line.summary === lines[i % count].summary) ? lines.slice(0, count) : lines;
}

/** Header aliases on the client's DAILY ACTIVITY LOG (title-case and upper-case exports name some fields differently). */
const FORM_FIELDS: Record<string, string[]> = {
  workdayStart: ['WORKDAY START TIME'],
  workdayEnd: ['WORKDAY END TIME'],
  hoursLogged: ['TOTAL HOURS LOGGED'],
  unaccounted: ['UNACCOUNTED TIME (HOURS)'],
  unaccountedWhy: ['EXPLANATION OF UNACCOUNTED TIME'],
  miles: ['TOTAL BUSINESS MILES'],
  expenses: ['TOTAL EXPENSES'],
  followUp: ['FOLLOW-UP DATE', 'FOLLOW-UP DATE (IF REQUIRED)'],
  openWos: ['OPEN WOS / TICKETS NEEDING CLOSEOUT', 'OPEN WORK ORDERS / TICKETS NEEDING CLOSEOUT'],
  workOrder: ['WORK ORDER # / SALES TICKET #', 'WORK ORDER # AND/OR SALES TICKET # (REQUIRED)'],
  // A second customer column on the same form is exported as "Customer / Company.1".
  customer: ['CUSTOMER / COMPANY', 'CUSTOMER / COMPANY.1'],
};

/** The customer typed on one line of the client's form, or "". */
export function lineCustomer(fields: Record<string, string | null> | null) {
  const upper = Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [k.toUpperCase(), v?.trim() ?? '']));
  return FORM_FIELDS.customer.map((h) => upper[h]).find(Boolean) ?? '';
}

/** What the client's form says beyond the report columns, as label/value rows for the detail page. */
export function eodFormDetails(lines: Array<Record<string, string | null>>, photos: number) {
  const upper = lines.map((f) => Object.fromEntries(Object.entries(f ?? {}).map(([k, v]) => [k.toUpperCase(), v?.trim() ?? ''])));
  // Day-level answers repeat on every line: the first one given. Line-level answers: each distinct one.
  const all = (key: string) => [...new Set(upper.flatMap((f) => FORM_FIELDS[key].map((h) => f[h] ?? '')).filter(Boolean))];
  const one = (key: string) => all(key)[0] ?? '';
  const rows: Array<{ label: string; value: string }> = [];
  const add = (label: string, value: string) => value && rows.push({ label, value });
  add('Workday', [one('workdayStart'), one('workdayEnd')].filter(Boolean).join(' – '));
  add('Hours logged', one('hoursLogged'));
  add('Unaccounted time', [one('unaccounted') && `${one('unaccounted')} h`, one('unaccountedWhy')].filter(Boolean).join(' · '));
  add('Business miles', one('miles'));
  add('Expenses', one('expenses'));
  add('Follow-up date', all('followUp').join(', '));
  add('Open WOs / tickets', all('openWos').join('; '));
  add('Work order / ticket', all('workOrder').join('; '));
  const training = upper.map((f) => [f['COURSE / CLASS'], f['# OF STUDENTS'] && `${f['# OF STUDENTS']} students`].filter(Boolean).join(' · '));
  add('Training', [...new Set(training.filter(Boolean))].join('; '));
  if (photos) rows.push({ label: 'Photos', value: `${photos} in the client export (not imported)` });
  return rows;
}

/** The manager acknowledgement kept at the end of a report's notes (`---ACK---` then one JSON line), or null. */
export function readAck(notes: string | null | undefined) {
  const m = /---ACK---\s*(\{[\s\S]*?\})\s*$/m.exec(notes ?? '');
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as { by?: string; at?: string; note?: string | null; approvedBy?: string; approvedAt?: string };
  } catch {
    return null;
  }
}

/** True when a save would do a manager's part: change the status past handing it in, or touch the acknowledgement kept in the notes. */
function carriesReview(
  dto: { status?: string; notes?: string },
  found: { status: string; notes: string | null } = { status: 'PENDING', notes: null },
) {
  const status = dto.status?.trim().toUpperCase() ?? found.status;
  const handsIn = found.status === 'PENDING' && status === 'SUBMITTED';
  const ack = (notes: string | null) => JSON.stringify(readAck(notes));
  return (status !== found.status && !handsIn) || ack(dto.notes ?? found.notes) !== ack(found.notes);
}

@Injectable()
export class EodReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly mail: MailService,
  ) {}

  /** Submitted (or approved) after 6 PM yard time on the report's day: the table shows these as "Late". */
  private async lateIds() {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "EodReport" WHERE "submittedAt" IS NOT NULL AND status IN ('SUBMITTED', 'COMPLETE')
        AND "submittedAt" >= ((CASE WHEN "reportDate"::time = '00:00' THEN "reportDate"::date
          ELSE ("reportDate" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago')::date END + time '18:00')
          AT TIME ZONE 'America/Chicago' AT TIME ZONE 'UTC')`;
    return rows.map((r) => r.id);
  }

  private async where(query: EodReportListQueryDto): Promise<Prisma.EodReportWhereInput> {
    const and: Prisma.EodReportWhereInput[] = [];
    if (query.repId) and.push(eodRepWhere(query.repId));
    const missing = { status: { in: [CrmRecordStatus.PENDING, CrmRecordStatus.IN_PROGRESS] } };
    const raw = query.status?.trim().toUpperCase();
    // LATE, and EXCEPTIONS (missing or late), are what the table shows, not stored statuses.
    if (raw === 'LATE') and.push({ id: { in: await this.lateIds() } });
    else if (raw === 'EXCEPTIONS') and.push({ OR: [missing, { id: { in: await this.lateIds() } }] });
    else {
      const status = parseCrmRecordStatus(query.status);
      // The table shows IN_PROGRESS as "Missing" too, so the Missing filter covers both.
      if (status === CrmRecordStatus.PENDING) and.push(missing);
      // "Submitted" means on time: late ones show and filter as Late.
      else if (status === CrmRecordStatus.SUBMITTED) and.push({ status, id: { notIn: await this.lateIds() } });
      else if (status) and.push({ status });
    }
    if (query.dateFrom || query.dateTo) {
      and.push(yardDayRangeWhere('reportDate', query.dateFrom?.slice(0, 10) || '1970-01-01', query.dateTo?.slice(0, 10) || '2999-12-31'));
    }
    if (query.hasPipeline === true) {
      and.push({ pipelineValue: { gt: 0 } });
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      const day = parseSearchDay(q, yardTodayYmd());
      // "C. Ruiz" as the table shows a rep with no login.
      const short = /^([a-z])\.?\s+([a-z'-]+)$/i.exec(q);
      and.push({
        OR: [
          ...(day ? [yardDayRangeWhere('reportDate', day, day)] : []),
          { repName: containsCi(q) },
          ...(short
            ? [{ AND: [{ repName: { startsWith: short[1], mode: Prisma.QueryMode.insensitive } }, { repName: { endsWith: short[2], mode: Prisma.QueryMode.insensitive } }] }]
            : []),
          { reportCode: containsCi(q) },
          { notes: containsCi(q) },
          { nextDayPlan: containsCi(q) },
          { visitsDetail: containsCi(q) },
          {
            rep: {
              OR: [
                { firstName: containsCi(q) },
                { lastName: containsCi(q) },
                { email: containsCi(q) },
              ],
            },
          },
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  private orderBy(query: EodReportListQueryDto): Prisma.EodReportOrderByWithRelationInput[] {
    const dir = query.direction === 'asc' ? 'asc' : 'desc';
    const sort = (query.sort ?? '').trim();
    // Ties (several reports on one day) keep a fixed order so pages don't repeat or skip rows.
    const tie: Prisma.EodReportOrderByWithRelationInput[] = [{ reportDate: 'desc' }, { id: 'asc' }];
    if (sort === 'rep' || sort === 'repName') {
      // shortcut: name-only reps sort by full name, reps with a login by last name; a SQL sort key would merge them.
      return [{ repName: dir }, { rep: { lastName: dir } }, { rep: { firstName: dir } }, ...tie];
    }
    const mapped = SORT_MAP[sort];
    if (mapped) return [{ [mapped]: dir }, ...tie];
    return tie;
  }

  /** The status the table shows: Missing, Late, or the stored one. */
  private shownStatus(r: { status: CrmRecordStatus; submittedAt: Date | null; reportDate: Date }, now: Date) {
    if (r.status === CrmRecordStatus.PENDING || r.status === CrmRecordStatus.IN_PROGRESS) return 'MISSING';
    const late =
      r.submittedAt &&
      (r.status === CrmRecordStatus.SUBMITTED || r.status === CrmRecordStatus.COMPLETE) &&
      reportStatus(r.submittedAt, storedDay(r.reportDate), now) === 'LATE';
    return late ? 'LATE' : r.status;
  }

  async list(query: EodReportListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = await this.where(query);
    const include = {
      rep: { select: { id: true, firstName: true, lastName: true, email: true } },
      _count: { select: { activityLines: true } },
    } as const;
    let total: number;
    let items;
    if ((query.sort ?? '').trim() === 'status') {
      // Late is worked out from the times, so sort the matching ids here, then load one page.
      // shortcut: reads id/status/times of up to 5,000 matching reports; move to a SQL sort key if EOD volume grows.
      const keys = await this.prisma.eodReport.findMany({
        where,
        take: 5000,
        orderBy: [{ reportDate: 'desc' }, { id: 'asc' }],
        select: { id: true, status: true, submittedAt: true, reportDate: true },
      });
      const now = new Date();
      const dir = query.direction === 'asc' ? 1 : -1;
      const ordered = keys
        .map((k) => ({ id: k.id, shown: this.shownStatus(k, now) }))
        .sort((a, b) => dir * a.shown.localeCompare(b.shown))
        .map((k) => k.id);
      const pageIds = ordered.slice(skip, skip + take);
      const rows = await this.prisma.eodReport.findMany({ where: { id: { in: pageIds } }, include });
      total = keys.length;
      items = pageIds.map((id) => rows.find((r) => r.id === id)!).filter(Boolean);
    } else {
      [total, items] = await this.prisma.$transaction([
        this.prisma.eodReport.count({ where }),
        this.prisma.eodReport.findMany({ where, skip, take, orderBy: this.orderBy(query), include }),
      ]);
    }
    const enriched = await this.attachLiveActivityCounts(items);
    return { data: paginate(enriched, total, page, pageSize) };
  }

  async listAttention() {
    const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.eodReport.findMany({
      where: {
        reportDate: { gte: cutoff },
        OR: [
          {
            status: {
              in: [CrmRecordStatus.PENDING, CrmRecordStatus.IN_PROGRESS],
            },
          },
          {
            status: {
              in: [CrmRecordStatus.SUBMITTED, CrmRecordStatus.COMPLETE],
            },
            submittedAt: { not: null },
          },
        ],
      },
      orderBy: { reportDate: 'desc' },
      take: 40,
      include: {
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    const items = rows
      .map((r) => {
        const submitted = r.submittedAt ? new Date(r.submittedAt) : null;
        // Due 6 PM yard time, as on the accountability page (the server clock is UTC).
        const day = storedDay(new Date(r.reportDate));
        const pending =
          r.status === CrmRecordStatus.PENDING ||
          r.status === CrmRecordStatus.IN_PROGRESS ||
          !submitted;
        const late = Boolean(submitted) && reportStatus(submitted, day, new Date()) === 'LATE';
        if (!pending && !late) return null;

        const lateMs = (pending ? Date.now() : submitted!.getTime()) - dueAt(day);
        const hoursLate = Math.max(0, Math.round(lateMs / 3_600_000));
        const detail = pending
          ? hoursLate >= 24
            ? `${Math.floor(hoursLate / 24)} Day${
                Math.floor(hoursLate / 24) === 1 ? '' : 's'
              } Late`
            : `Due 6:00 PM · ${Math.max(hoursLate, 1)} Hrs Late`
          : `Submitted ${submitted!.toLocaleTimeString('en-US', {
              timeZone: FLEET_TZ,
              hour: 'numeric',
              minute: '2-digit',
            })}`;
        return {
          id: r.id,
          reportCode: r.reportCode,
          reportDate: r.reportDate,
          submittedAt: r.submittedAt,
          status: r.status,
          kind: pending ? ('missing' as const) : ('late' as const),
          detail,
          rep: r.rep,
          repName: r.repName,
          selectedByDefault: true,
        };
      })
      .filter(Boolean);

    return { data: { items } };
  }

  async kpi() {
    // "Today" is the yard day (the server clock is UTC).
    const todayYmd = yardTodayYmd();
    const startOfToday = yardDayStart(todayYmd);
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [today, submitted, pending, activities, pipelineAgg] =
      await Promise.all([
        this.prisma.eodReport.count({
          where: yardDayRangeWhere('reportDate', todayYmd, '2999-12-31'),
        }),
        this.prisma.eodReport.count({
          where: {
            submittedAt: { gte: startOfToday },
            status: {
              in: [CrmRecordStatus.SUBMITTED, CrmRecordStatus.COMPLETE],
            },
          },
        }),
        this.prisma.eodReport.count({
          where: {
            status: {
              in: [CrmRecordStatus.PENDING, CrmRecordStatus.IN_PROGRESS],
            },
          },
        }),
        this.prisma.salesActivity.count({
          where: { ...REP_ACTIVITY, activityAt: { gte: weekAgo } },
        }),
        this.prisma.quote.aggregate({
          where: {
            archivedAt: null,
            status: {
              in: [
                CrmRecordStatus.DRAFT,
                CrmRecordStatus.SENT,
                CrmRecordStatus.OPEN,
                CrmRecordStatus.PENDING,
              ],
            },
            // Quotes dated this week (updatedAt is the import/edit time, not the quote's date).
            createdAt: { gte: weekAgo },
          },
          _sum: { amount: true },
        }),
      ]);

    const pipelineRaw =
      pipelineAgg._sum.amount == null
        ? 0
        : Number(pipelineAgg._sum.amount.toString());
    const pipeline =
      pipelineRaw <= 0
        ? '$0'
        : pipelineRaw >= 1000
          ? `$${Math.round(pipelineRaw / 1000)}K`
          : `$${Math.round(pipelineRaw)}`;

    return { data: { today, submitted, pending, activities, pipeline } };
  }

  async getById(id: string) {
    const report = await this.prisma.eodReport.findUnique({
      where: { id },
      include: {
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        activityLines: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!report) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'EOD report not found',
      });
    }
    const [enriched] = await this.attachLiveActivityCounts([report]);
    // The rest of the client's form (workday, miles, expenses, open WOs…) stays on its supplement rows.
    const [lines, [head]] = await Promise.all([
      this.prisma.$queryRaw<Array<{ s: number | null; f: Record<string, string | null> | null }>>`
        SELECT (payload->>'sortOrder')::int AS s, payload->'fields' AS f FROM "HandoffRecord"
        WHERE dataset = 'supp_eod_activity_lines' AND payload->>'eodReportCode' = ${report.reportCode}
        ORDER BY (payload->>'sortOrder')::int`,
      this.prisma.$queryRaw<Array<{ photos: number }>>`
        SELECT COALESCE(jsonb_array_length(payload->'photo_storage_keys'), 0)::int AS photos FROM "HandoffRecord"
        WHERE dataset = 'supp_eod_reports' AND payload->>'reportCode' = ${report.reportCode} LIMIT 1`,
    ]);
    // The customer typed on each line, linked when exactly one active customer has that name.
    const customerBySort = new Map(lines.map((l) => [l.s, lineCustomer(l.f)]));
    const names = [...new Set([...customerBySort.values()].filter(Boolean))];
    const matches = names.length
      ? await this.prisma.customer.findMany({
          where: { archivedAt: null, name: { in: names, mode: Prisma.QueryMode.insensitive } },
          select: { id: true, name: true },
        })
      : [];
    const customerId = (name: string) => {
      const hits = matches.filter((c) => c.name.trim().toLowerCase() === name.toLowerCase());
      return hits.length === 1 ? hits[0].id : null;
    };
    return {
      data: {
        ...enriched,
        activityLines: dropRepeatedLines(report.activityLines, enriched.activitiesCount).map((line) => {
          const customerName = customerBySort.get(line.sortOrder) || null;
          return { ...line, customerName, customerId: customerName ? customerId(customerName) : null };
        }),
        formDetails: eodFormDetails(lines.map((l) => l.f ?? {}), head?.photos ?? 0),
      },
    };
  }

  /** Prefer live SalesActivity totals for the report day; fall back to line count. */
  private async attachLiveActivityCounts<
    T extends {
      id: string;
      repId: string | null;
      reportDate: Date;
      activitiesCount: number;
      callsCount: number;
      visitsCount: number;
      meetingsCount: number;
      _count?: { activityLines: number };
    },
  >(items: T[]) {
    if (items.length === 0) return items;

    const dayKeys = items.map((r) => ({
      id: r.id,
      repId: r.repId,
      from: yardDayStart(yardYmd(r.reportDate)),
      to: yardDayEnd(yardYmd(r.reportDate)),
    }));
    const minFrom = new Date(Math.min(...dayKeys.map((d) => d.from.getTime())));
    const maxTo = new Date(Math.max(...dayKeys.map((d) => d.to.getTime())));
    const repIds = [
      ...new Set(items.map((r) => r.repId).filter((id): id is string => !!id)),
    ];

    const activities = await this.prisma.salesActivity.findMany({
      where: {
        ...REP_ACTIVITY,
        repId: { in: repIds },
        activityAt: { gte: minFrom, lte: maxTo },
      },
      select: { repId: true, type: true, activityAt: true },
    });

    return items.map((report, i) => {
      const from = dayKeys[i].from.getTime();
      const to = dayKeys[i].to.getTime();
      const dayActs = activities.filter(
        (a) =>
          report.repId != null &&
          a.repId === report.repId &&
          a.activityAt.getTime() >= from &&
          a.activityAt.getTime() <= to,
      );
      const lineFallback = report._count?.activityLines ?? 0;
      const calls = dayActs.filter((a) => a.type === SalesActivityType.CALL)
        .length;
      const visits = dayActs.filter((a) => a.type === SalesActivityType.VISIT)
        .length;
      const meetings = dayActs.filter(
        (a) => a.type === SalesActivityType.MEETING,
      ).length;
      const { _count, ...rest } = report;
      return {
        ...rest,
        // The report's own count first: lines can hold a form exported twice.
        activitiesCount: dayActs.length || report.activitiesCount || lineFallback,
        callsCount: dayActs.length > 0 ? calls : report.callsCount,
        visitsCount: dayActs.length > 0 ? visits : report.visitsCount,
        meetingsCount: dayActs.length > 0 ? meetings : report.meetingsCount,
      };
    });
  }

  async create(dto: CreateEodReportDto, user?: AuthUser) {
    refuseUnlessManager(user, carriesReview(dto));
    const reportCode = await this.codes.next('eodReport');
    const report = await this.prisma.eodReport.create({
      data: {
        reportCode,
        reportDate: new Date(dto.reportDate),
        repId: dto.repId,
        notes: dto.notes,
        status: (dto.status as CrmRecordStatus) ?? CrmRecordStatus.PENDING,
      },
    });
    return { data: report };
  }

  async update(id: string, dto: UpdateEodReportDto, user?: AuthUser) {
    const found = await this.ensureExists(id);
    refuseUnlessManager(user, carriesReview(dto, found));
    if (dto.status?.trim().toUpperCase() === CrmRecordStatus.COMPLETE) {
      throw new BadRequestException('Approve a report with POST /crm/eod-reports/:id/acknowledge { approve: true }, which records who approved it.');
    }
    const report = await this.prisma.eodReport.update({
      where: { id },
      data: {
        ...(dto.status !== undefined
          ? { status: dto.status as CrmRecordStatus }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.nextDayPlan !== undefined
          ? { nextDayPlan: dto.nextDayPlan }
          : {}),
        ...(dto.pipelineNote !== undefined
          ? { pipelineNote: dto.pipelineNote }
          : {}),
        ...(dto.quotesNote !== undefined
          ? { quotesNote: dto.quotesNote }
          : {}),
      },
    });
    return { data: report };
  }

  async remind(id: string, dto: RemindEodDto = {}) {
    const report = await this.prisma.eodReport.findUnique({
      where: { id },
      include: {
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    if (!report) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'EOD report not found',
      });
    }

    const viaEmail = dto.viaEmail !== false;
    const viaPush = dto.viaPush === true;
    const message =
      dto.message?.trim() ||
      `Your EOD report ${report.reportCode} is missing or late. Please submit it as soon as possible — reach out if you're blocked.`;

    const repName =
      [report.rep?.firstName, report.rep?.lastName].filter(Boolean).join(' ') ||
      report.repName ||
      'there';
    const to = report.rep?.email?.trim();

    let emailed = false;
    let pushed = false;
    let emailProblem: string | null = null;

    if (viaEmail) {
      if (!to) {
        return {
          data: {
            sent: false,
            emailed: false,
            pushed: false,
            id,
            reason: 'no_email' as const,
          },
        };
      }
      const result = await this.mail.sendCrmEmail({
        to,
        subject: `EOD reminder: ${report.reportCode}`,
        title: 'EOD Report Reminder',
        bodyHtml: `<p style="margin:0 0 16px;color:#d1d5db">Hi <strong style="color:#fff">${repName}</strong>,</p>
          <p style="margin:0 0 16px;color:#d1d5db">${message.replace(/\n/g, '<br/>')}</p>
          <p style="margin:0;color:#9ca3af;font-size:13px">Report <strong style="color:#fff">${report.reportCode}</strong> · ${isoDate(report.reportDate)}</p>`,
        kind: 'crm-eod-remind',
      });
      emailed = result.sent;
      if (!result.sent) emailProblem = result.reason;
    }

    if (viaPush && report.repId) {
      await this.prisma.salesActivity.create({
        data: {
          activityCode: await this.codes.next('salesActivity'),
          automatic: true,
          type: SalesActivityType.OTHER,
          subject: `EOD Push · ${report.reportCode}`,
          notes: message,
          status: CrmRecordStatus.PENDING,
          activityAt: new Date(),
          followUpAt: new Date(),
          repId: report.repId,
        },
      });
      pushed = true;
    }

    const stamp = new Date().toISOString();
    const channels = [
      emailed ? 'email' : null,
      pushed ? 'push' : null,
    ]
      .filter(Boolean)
      .join('+');
    const noteLine = `[REMINDER ${stamp}] via ${channels || 'none'}: ${message}`;
    await this.prisma.eodReport.update({
      where: { id },
      data: {
        notes: report.notes?.trim()
          ? `${report.notes.trim()}\n${noteLine}`
          : noteLine,
      },
    });

    return {
      data: {
        sent: emailed || pushed,
        emailProblem,
        emailed,
        pushed,
        id,
      },
    };
  }

  async bulkRemind(ids: string[], dto: RemindEodDto = {}) {
    const unique = [...new Set(ids.filter(Boolean))];
    let sent = 0;
    const results: Array<{
      sent: boolean;
      emailed?: boolean;
      pushed?: boolean;
      emailProblem?: string | null;
      id: string;
      reason?: 'no_email';
    }> = [];
    for (const id of unique) {
      const result = await this.remind(id, dto);
      results.push(result.data);
      if (result.data.sent) sent += 1;
    }
    return { data: { sent, ids: unique, results } };
  }

  async requestDetail(id: string, dto: RequestEodDetailDto) {
    const report = await this.prisma.eodReport.findUnique({
      where: { id },
      include: {
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    if (!report) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'EOD report not found',
      });
    }

    const missing = (dto.missing ?? []).map((m) => m.trim()).filter(Boolean);
    const note = dto.note?.trim() || '';
    const dueBackBy = dto.dueBackBy ? new Date(dto.dueBackBy) : null;
    const viaEmail = dto.viaEmail !== false;
    const viaPush = dto.viaPush !== false;
    // Nobody to send it to (a rep known by name only has no login or email): leave the report as it is.
    if (!(viaEmail && report.rep?.email?.trim()) && !(viaPush && report.repId)) {
      throw new BadRequestException(
        report.repId
          ? 'This rep has no email on file: send the request in-app instead.'
          : 'This rep has no login or email, so the request cannot reach them. Contact them directly.',
      );
    }

    const missingLabel = missing.length
      ? missing.map((m) => m.replace(/_/g, ' ')).join(', ')
      : 'additional detail';
    const bodyText = [
      `Manager requested more detail on ${report.reportCode}.`,
      `What's missing: ${missingLabel}.`,
      note ? `Note: ${note}` : null,
      dueBackBy && !Number.isNaN(dueBackBy.getTime())
        ? `Due back by: ${dueBackBy.toLocaleString('en-US', { timeZone: FLEET_TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`
        : null,
    ]
      .filter(Boolean)
      .join('\n');

    const stamp = new Date().toISOString();
    const noteLine = `[REQUEST DETAIL ${stamp}] missing=${missing.join('|') || 'other'}; due=${dueBackBy?.toISOString() ?? '—'}; ${note}`;
    const updated = await this.prisma.eodReport.update({
      where: { id },
      data: {
        status: CrmRecordStatus.NEEDS_REVIEW,
        notes: report.notes?.trim()
          ? `${report.notes.trim()}\n${noteLine}`
          : noteLine,
      },
      include: {
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    const repName =
      [report.rep?.firstName, report.rep?.lastName].filter(Boolean).join(' ') ||
      report.repName ||
      'there';
    let emailed = false;
    let pushed = false;
    let emailProblem: string | null = null;

    if (viaEmail && report.rep?.email?.trim()) {
      const result = await this.mail.sendCrmEmail({
        to: report.rep.email.trim(),
        subject: `EOD detail requested: ${report.reportCode}`,
        title: 'Request More Detail',
        bodyHtml: `<p style="margin:0 0 16px;color:#d1d5db">Hi <strong style="color:#fff">${repName}</strong>,</p>
          <p style="margin:0 0 16px;color:#d1d5db">${bodyText.replace(/\n/g, '<br/>')}</p>`,
        kind: 'crm-eod-request-detail',
      });
      emailed = result.sent;
      if (!result.sent) emailProblem = result.reason;
    }

    if (viaPush && report.repId) {
      await this.prisma.salesActivity.create({
        data: {
          activityCode: await this.codes.next('salesActivity'),
          automatic: true,
          type: SalesActivityType.OTHER,
          subject: `EOD Detail Request · ${report.reportCode}`,
          notes: bodyText,
          status: CrmRecordStatus.PENDING,
          activityAt: new Date(),
          followUpAt:
            dueBackBy && !Number.isNaN(dueBackBy.getTime())
              ? dueBackBy
              : new Date(Date.now() + 24 * 60 * 60 * 1000),
          repId: report.repId,
        },
      });
      pushed = true;
    }

    return {
      data: {
        report: updated,
        emailProblem,
        emailed,
        pushed,
        missing,
        dueBackBy: dueBackBy?.toISOString() ?? null,
      },
    };
  }

  /**
   * Acknowledge a report, or approve it (`approve`: also marks it COMPLETE), as the signed-in user. The first
   * acknowledgement and the approval are kept: repeating either changes nothing.
   */
  async acknowledge(id: string, body: { note?: string; approve?: boolean }, user: { id: string; email?: string | null }) {
    const [report, me] = await Promise.all([
      this.prisma.eodReport.findUnique({ where: { id } }),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true, email: true } }),
    ]);
    const by = actorLabel(me?.firstName, me?.lastName, me?.email ?? user.email);
    if (!report) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'EOD report not found',
      });
    }
    const include = { rep: { select: { id: true, firstName: true, lastName: true, email: true } } } as const;
    const prev = readAck(report.notes);
    const approve = body.approve === true;
    if (approve ? prev?.approvedBy && report.status === CrmRecordStatus.COMPLETE : prev) {
      return { data: await this.prisma.eodReport.findUniqueOrThrow({ where: { id }, include }) };
    }
    const stamp = new Date().toISOString();
    const ack = {
      ...(prev ?? { by, at: stamp, note: body.note ?? null }),
      ...(approve ? { approvedBy: by, approvedAt: stamp } : {}),
    };
    let notes = report.notes ?? '';
    if (/---ACK---/.test(notes)) {
      notes = notes.replace(/---ACK---\s*\{[\s\S]*?\}\s*$/m, '').trim();
    }
    notes = `${notes}\n---ACK---\n${JSON.stringify(ack)}`.trim();
    const updated = await this.prisma.eodReport.update({
      where: { id },
      data: {
        notes,
        status: approve
          ? CrmRecordStatus.COMPLETE
          : report.status === CrmRecordStatus.PENDING
            ? CrmRecordStatus.SUBMITTED
            : report.status,
      },
      include,
    });
    return { data: updated };
  }

  async exportCsv(
    query: EodReportListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.EodReportWhereInput = ids?.length
      ? { id: { in: ids } }
      : await this.where(query);
    const rows = await this.prisma.eodReport.findMany({
      where,
      orderBy: [{ reportDate: 'desc' }, { id: 'asc' }],
      take: 5000,
      include: {
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    type Row = (typeof rows)[number];
    const now = new Date();
    const columns = [
      {
        key: 'reportCode',
        header: 'Report Code',
        value: (r: Row) => r.reportCode,
      },
      {
        key: 'date',
        header: 'Date',
        value: (r: Row) => isoDate(r.reportDate),
      },
      {
        key: 'rep',
        header: 'Rep',
        value: (r: Row) => userLabel(r.rep) || r.repName || '',
      },
      // As the table shows it: Missing, Late, or the stored status.
      { key: 'status', header: 'Status', value: (r: Row) => this.shownStatus(r, now) },
      {
        key: 'activities',
        header: 'Activities',
        value: (r: Row) => r.activitiesCount,
      },
      {
        key: 'calls',
        header: 'Calls',
        value: (r: Row) => r.callsCount,
      },
      {
        key: 'visits',
        header: 'Visits',
        value: (r: Row) => r.visitsCount,
      },
      {
        key: 'meetings',
        header: 'Meetings',
        value: (r: Row) => r.meetingsCount,
      },
      {
        key: 'quotesSent',
        header: 'Quotes Sent',
        value: (r: Row) => r.quotesSent,
      },
      {
        key: 'pipelineValue',
        header: 'Pipeline Value',
        value: (r: Row) =>
          r.pipelineValue == null ? '' : Number(r.pipelineValue),
      },
      {
        key: 'closedToday',
        header: 'Closed Today',
        value: (r: Row) =>
          r.closedToday == null ? '' : Number(r.closedToday),
      },
      {
        key: 'submittedAt',
        header: 'Submitted At',
        // Yard date and time: when it came in is the point of an EOD report.
        value: (r: Row) =>
          r.submittedAt
            ? `${yardYmd(r.submittedAt)} ${r.submittedAt.toLocaleTimeString('en-US', { timeZone: FLEET_TZ, hour: 'numeric', minute: '2-digit' })} CT`
            : '',
      },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'EOD Reports',
      'eod-reports',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.eodReport.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'EOD report not found',
      });
    }
    return found;
  }
}
