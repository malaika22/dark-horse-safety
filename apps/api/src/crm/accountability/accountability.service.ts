import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, CrmRecordStatus, SalesActivityType } from '@prisma/client';
import { MailService } from '../../auth/mail.service';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import { FLEET_TZ } from '../../fleet/common/fleet.util';
import { filingIn, isFilingFact } from '../../forms/filing-facts';
import { PrismaService } from '../../prisma/prisma.service';
import { yardDayStart } from '../../common/utils/yard-time.util';
import { BookClubDto, RemindDto, ReviewDto, WeeklyReportDto } from './accountability.dto';

/** Reports are due at 6 PM yard time (EOD on the day, weekly on Friday, book club on the month's last day). */
const DUE_HOUR = 18;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const FULL_MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

export type ReportStatus = 'SUBMITTED' | 'LATE' | 'MISSING' | 'UPCOMING';

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: FLEET_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFormat = new Intl.DateTimeFormat('en-US', { timeZone: FLEET_TZ, hour: 'numeric', hourCycle: 'h23' });
const timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: FLEET_TZ, hour: 'numeric', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: FLEET_TZ, month: 'short', day: 'numeric', year: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat('en-US', { timeZone: FLEET_TZ, weekday: 'short' });

export const localDay = (date: Date) => dayFormat.format(date);
const localHour = (date: Date) => Number(hourFormat.format(date)) % 24;

/** Date-only values are stored at UTC midnight; anything else is a real moment read in yard time. */
export const storedDay = (date: Date) =>
  date.getUTCHours() === 0 && date.getUTCMinutes() === 0 ? date.toISOString().slice(0, 10) : localDay(date);

export function reportStatus(submittedAt: Date | null, dueDay: string, now: Date): ReportStatus {
  if (submittedAt) {
    const day = localDay(submittedAt);
    return day < dueDay || (day === dueDay && localHour(submittedAt) < DUE_HOUR) ? 'SUBMITTED' : 'LATE';
  }
  const today = localDay(now);
  return today > dueDay || (today === dueDay && localHour(now) >= DUE_HOUR) ? 'MISSING' : 'UPCOMING';
}

/** On time counts 1, late counts half; reports not due yet don't count. Null when nothing is due. */
export function accountabilityScore(statuses: ReportStatus[]) {
  const due = statuses.filter((status) => status !== 'UPCOMING');
  if (!due.length) return null;
  const points = due.reduce((sum, status) => sum + (status === 'SUBMITTED' ? 1 : status === 'LATE' ? 0.5 : 0), 0);
  return Math.round((points / due.length) * 100);
}

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** Monday to Friday of the week holding `day`. */
export function workWeek(day: string) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const monday = addDays(day, -((weekday + 6) % 7));
  return [0, 1, 2, 3, 4].map((offset) => addDays(monday, offset));
}
const lastDayOfMonth = (month: string) => {
  const [year, index] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
};
const dayLabel = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
/** "SEP 7–11", or "JUN 29 – JUL 3" when the week crosses a month. */
export const weekLabel = (monday: string, friday: string) =>
  monday.slice(5, 7) === friday.slice(5, 7) ? `${dayLabel(monday)}–${Number(friday.slice(8, 10))}` : `${dayLabel(monday)} – ${dayLabel(friday)}`;
const monthLabel = (month: string) => `${FULL_MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const dateOnly = (day: string) => new Date(`${day}T00:00:00Z`);
/** 6 PM yard time on `day`, as a moment. */
export const dueAt = (day: string) => {
  const guess = Date.parse(`${day}T${DUE_HOUR}:00:00Z`);
  return guess + ((DUE_HOUR - localHour(new Date(guess)) + 24) % 24) * 3_600_000;
};
export const lateBy = (ms: number) => {
  const hours = Math.max(1, Math.floor(ms / 3_600_000));
  if (hours < 48) return `${hours} HR${hours === 1 ? '' : 'S'} LATE`;
  return `${Math.floor(hours / 24)} DAYS LATE`;
};
/** "MAR 26, 2026 · 8:19 AM" in yard time. */
const submittedOn = (at: Date) =>
  `${dateFormat.format(at).toUpperCase()} · ${timeFormat.format(at)}`;
/** Book club answers shown elsewhere on the row. */
const ON_THE_ROW = new Set(['MONTH', 'OVERALL RATING', 'BOOK TITLE & AUTHOR']);
const submittedLabel = (at: Date) => `${weekdayFormat.format(at).toUpperCase()} ${timeFormat.format(at).replace(' ', '').toUpperCase()}`;

/**
 * "YYYY-MM" an imported book club form is for: its MONTH answer ("FEB", "February") in the year that puts it closest to
 * the filing date (a December entry filed in January, or a January entry filed early in October), else the filing month.
 */
export function bookClubMonth(monthField: string | null | undefined, submissionDate: string) {
  const filed = submissionDate.slice(0, 7);
  const index = MONTHS.indexOf(String(monthField ?? '').trim().slice(0, 3).toUpperCase());
  if (index < 0) return filed;
  const filedAt = Number(filed.slice(0, 4)) * 12 + Number(filed.slice(5, 7)) - 1;
  // Candidates in the year before, the year filed and the year after; on a 6-month tie the earlier one wins.
  const year = [-1, 0, 1]
    .map((shift) => Number(filed.slice(0, 4)) + shift)
    .reduce((best, y) => (Math.abs(y * 12 + index - filedAt) < Math.abs(best * 12 + index - filedAt) ? y : best));
  return `${year}-${String(index + 1).padStart(2, '0')}`;
}

/** When an imported form was filed: its "YYYY-MM-DD" day at its TIME ("08:19 AM") in yard time, else midday. */
export function formFiledAt(day: string, time?: string | null) {
  const m = /^(\d{1,2}):(\d{2})\s*([AP])M$/i.exec(String(time ?? '').trim());
  const minutes = m ? ((Number(m[1]) % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0)) * 60 + Number(m[2]) : 12 * 60;
  return new Date(yardDayStart(day.slice(0, 10)).getTime() + minutes * 60_000);
}

/** "C. RUIZ" for a full name typed on a form or report; a single word stays as it is. */
export const shortRepName = (name: string | null | undefined) => {
  const [first, ...rest] = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return (rest.length ? `${first[0]}. ${rest[rest.length - 1]}` : first || '—').toUpperCase();
};

export type Attention = {
  repId: string;
  rep: string;
  /** False for a rep known by name only: there is nobody to remind. */
  hasLogin: boolean;
  kind: 'EOD' | 'WEEKLY' | 'MONTHLY';
  label: string;
  status: 'MISSING' | 'LATE';
  detail: string;
  /** The weekly report or book club entry, when one was filed late. */
  reportId?: string;
};

/** Missing or late reports need attention; on time and not-yet-due ones don't. */
export function attentionFor(
  base: Omit<Attention, 'status' | 'detail'>,
  status: ReportStatus,
  dueDay: string,
  submittedAt: Date | null,
  now: Date,
): Attention | null {
  if (status === 'MISSING') return { ...base, status, detail: `DUE 6:00 PM · ${lateBy(now.getTime() - dueAt(dueDay))}` };
  if (status === 'LATE' && submittedAt) return { ...base, status, detail: `SUBMITTED ${submittedLabel(submittedAt)}` };
  return null;
}

type Rep = { id: string; firstName: string | null; lastName: string | null; email: string | null; hasLogin?: boolean };
const repName = (rep: Rep) => {
  const first = rep.firstName?.trim();
  const last = rep.lastName?.trim();
  if (first && last) return `${first[0]}. ${last}`.toUpperCase();
  // Name-only reps keep their full name in lastName.
  if (rep.hasLogin === false) return shortRepName(last);
  return (first || last || rep.email || '—').toUpperCase();
};

@Injectable()
export class AccountabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly codes: CodeGeneratorService,
  ) {}

  /** Active users who sell: they own customers or have filed any rep report or sales activity. */
  private reps() {
    return this.prisma.user.findMany({
      where: {
        status: AccountStatus.ACTIVE,
        OR: [
          { customersOwned: { some: {} } },
          { eodReports: { some: {} } },
          { salesActivities: { some: { automatic: false } } },
          { weeklyReports: { some: {} } },
          { bookClubEntries: { some: {} } },
        ],
      },
      select: { id: true, firstName: true, lastName: true, email: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  async overview(anchor?: string) {
    const now = new Date();
    const today = localDay(now);
    const asked = anchor && /^\d{4}-\d{2}-\d{2}$/.test(anchor) ? anchor : null;
    let day = asked ?? today;
    // No week asked for and no EOD or sales activity since this week began: open on the week of the latest data.
    let latestData = false;
    if (!asked) {
      const [row] = await this.prisma.$queryRaw<{ at: Date | null }[]>`
        SELECT max(d) AS at FROM (SELECT max("reportDate") d FROM "EodReport"
          UNION ALL SELECT max("activityAt") FROM "SalesActivity" WHERE "archivedAt" IS NULL AND NOT "automatic") x`;
      const latest = row?.at ? storedDay(row.at) : null;
      if (latest && latest < workWeek(today)[0]) {
        day = latest;
        latestData = true;
      }
    }
    const days = workWeek(day);
    const friday = days[4];
    const month = friday.slice(0, 7);
    const start = dateOnly(addDays(days[0], -1));
    const end = dateOnly(addDays(friday, 2));
    const users = await this.reps();
    const ids = users.map((rep) => rep.id);
    // Reps with no login (handoff v8.7) are known by name: those with an EOD report or sales activity this week.
    const names = await this.prisma.$queryRaw<{ name: string }[]>`
      SELECT DISTINCT upper(trim(name)) AS name FROM (
        SELECT "repName" AS name FROM "EodReport" WHERE "repId" IS NULL AND "reportDate" >= ${start} AND "reportDate" < ${end}
        UNION ALL SELECT "repName" FROM "SalesActivity"
          WHERE "repId" IS NULL AND "archivedAt" IS NULL AND NOT "automatic" AND "activityAt" >= ${start} AND "activityAt" < ${end}) n
      WHERE trim(name) <> '' ORDER BY 1`;
    const reps: Rep[] = [...users, ...names.map(({ name }) => ({ id: name, firstName: null, lastName: name, email: null, hasLogin: false }))];
    const [eods, weeklies, books, importedBooks] = await Promise.all([
      this.prisma.eodReport.findMany({
        where: { OR: [{ repId: { in: ids } }, { repId: null }], reportDate: { gte: start, lt: end } },
        select: { repId: true, repName: true, reportDate: true, submittedAt: true, status: true },
      }),
      this.prisma.weeklyReport.findMany({ where: { repId: { in: ids }, weekEnding: dateOnly(friday) }, select: { id: true, repId: true, submittedAt: true } }),
      this.prisma.bookClubSubmission.findMany({ where: { repId: { in: ids }, month: dateOnly(`${month}-01`) }, select: { id: true, repId: true, submittedAt: true } }),
      // The client's GoCanvas book club forms (supplement extra_forms_v8), matched to reps by the name on the form.
      this.prisma.$queryRaw<Array<{ name: string; date: string; time: string | null; month: string | null }>>`
        SELECT upper(trim(payload->>'employee_name')) AS name, payload->>'submission_date' AS date, payload->'fields'->>'TIME' AS time,
          payload->'fields'->>'MONTH' AS month
        FROM "HandoffRecord" WHERE dataset = 'supp_extra_forms_v8' AND payload->>'form_name' LIKE 'BOOK SUBMISSION%'`,
    ]);
    const importedBook = (rep: Rep) => {
      const name = (rep.firstName ? `${rep.firstName} ${rep.lastName ?? ''}` : rep.lastName ?? '').trim().toUpperCase();
      const dates = importedBooks
        .filter((b) => b.name === name && bookClubMonth(b.month, b.date) === month)
        .map((b) => formFiledAt(b.date, b.time))
        .sort((a, b) => a.getTime() - b.getTime());
      return dates[0] ?? null;
    };
    const filed = new Map<string, Date | null>();
    for (const row of eods) {
      const done = row.status === CrmRecordStatus.SUBMITTED || row.status === CrmRecordStatus.COMPLETE;
      const key = `${row.repId ?? row.repName?.trim().toUpperCase()}|${storedDay(row.reportDate)}`;
      const at = done ? (row.submittedAt ?? null) : null;
      // Several reports on one day: the first one submitted counts.
      const prev = filed.get(key) ?? null;
      filed.set(key, prev && (!at || prev < at) ? prev : at);
    }
    const attention: Attention[] = [];
    const flag = (item: Attention | null) => item && attention.push(item);
    const rows = reps.map((rep) => {
      const name = repName(rep);
      const hasLogin = rep.hasLogin !== false;
      const daily = days.map((day) => {
        const submittedAt = filed.get(`${rep.id}|${day}`) ?? null;
        const status = reportStatus(submittedAt, day, now);
        flag(attentionFor({ repId: rep.id, rep: name, hasLogin, kind: 'EOD', label: dayLabel(day) }, status, day, submittedAt, now));
        return { day, label: dayLabel(day), status };
      });
      const weeklyRow = weeklies.find((row) => row.repId === rep.id);
      const weekly = reportStatus(weeklyRow?.submittedAt ?? null, friday, now);
      flag(attentionFor({ repId: rep.id, rep: name, hasLogin, kind: 'WEEKLY', label: dayLabel(friday), reportId: weeklyRow?.id }, weekly, friday, weeklyRow?.submittedAt ?? null, now));
      const bookRow = books.find((row) => row.repId === rep.id);
      const bookAt = bookRow?.submittedAt ?? importedBook(rep);
      const monthly = reportStatus(bookAt, lastDayOfMonth(month), now);
      flag(attentionFor({ repId: rep.id, rep: name, hasLogin, kind: 'MONTHLY', label: monthLabel(month), reportId: bookRow?.id }, monthly, lastDayOfMonth(month), bookAt, now));
      return { id: rep.id, name, hasLogin, daily, weekly, monthly, score: accountabilityScore([...daily.map((item) => item.status), weekly, monthly]) };
    });
    return {
      data: {
        week: { days, label: weekLabel(days[0], friday), previous: addDays(days[0], -7), next: addDays(days[0], 7), latestData },
        month: monthLabel(month),
        reps: rows,
        attention,
      },
    };
  }

  async weekly(query: { q?: string; sort?: string; attention?: string }) {
    const rows = await this.prisma.weeklyReport.findMany({
      include: { rep: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: [{ weekEnding: query.sort === 'oldest' ? 'asc' : 'desc' }, { submittedAt: 'desc' }],
      take: 500,
    });
    const items = rows.map((row) => {
      const week = row.weekEnding.toISOString().slice(0, 10);
      return {
        id: row.id,
        repId: row.repId,
        rep: repName(row.rep),
        weekEnding: week,
        weekLabel: `${dayLabel(week)}, ${week.slice(0, 4)}`,
        submittedLabel: submittedLabel(row.submittedAt),
        status: reportStatus(row.submittedAt, week, new Date()),
        wins: row.wins,
        issuesCount: row.issuesCount,
        nextFocus: row.nextFocus,
        pipelineCommentary: row.pipelineCommentary,
        pipelineAreas: row.pipelineAreas,
        reviewed: Boolean(row.reviewedAt),
        reviewNote: row.reviewNote,
      };
    });
    return { data: { items: this.search(items, query.q, (row) => [row.rep, row.weekLabel, row.wins, row.nextFocus]), attention: await this.missing('WEEKLY', query.attention) } };
  }

  async monthly(query: { q?: string; sort?: string; attention?: string }) {
    const rows = await this.prisma.bookClubSubmission.findMany({
      include: { rep: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: [{ month: query.sort === 'oldest' ? 'asc' : 'desc' }, { submittedAt: 'desc' }],
      take: 500,
    });
    const items = rows.map((row) => {
      const month = row.month.toISOString().slice(0, 7);
      return {
        id: row.id,
        repId: row.repId,
        rep: repName(row.rep),
        month,
        monthLabel: monthLabel(month),
        status: reportStatus(row.submittedAt, lastDayOfMonth(month), new Date()),
        book: row.book,
        rating: row.rating,
        takeaway: row.takeaway,
        submittedAt: row.submittedAt,
        submittedLabel: submittedOn(row.submittedAt),
        answers: [] as Array<{ question: string; answer: string }>,
        reviewed: Boolean(row.reviewedAt),
        reviewNote: row.reviewNote,
      };
    });
    // The client's GoCanvas book club forms (supplement extra_forms_v8); read-only, so ids start with "import:".
    const imported = await this.prisma.$queryRaw<Array<{ sub: string; name: string | null; date: string; f: Record<string, string | null> }>>`
      SELECT payload->>'submission_number' AS sub, payload->>'employee_name' AS name, payload->>'submission_date' AS date, payload->'fields' AS f
      FROM "HandoffRecord" WHERE dataset = 'supp_extra_forms_v8' AND payload->>'form_name' LIKE 'BOOK SUBMISSION%'`;
    const now = new Date();
    for (const row of imported) {
      const month = bookClubMonth(row.f.MONTH, row.date);
      const sent = { by: row.name, day: row.date, ...filingIn([row.f]) };
      const filed = formFiledAt(row.date, sent.time);
      items.push({
        id: `import:${row.sub}`,
        repId: '',
        rep: shortRepName(row.name),
        month,
        monthLabel: monthLabel(month),
        status: reportStatus(filed, lastDayOfMonth(month), now),
        book: row.f['BOOK TITLE & AUTHOR']?.trim() || '—',
        rating: Number(row.f['OVERALL RATING']) || 0,
        takeaway: row.f['WRITE ONE CONCRETE CHANGE.']?.trim() || null,
        submittedAt: filed,
        submittedLabel: submittedOn(filed),
        answers: Object.entries(row.f)
          .filter(([question, answer]) => !ON_THE_ROW.has(question) && answer?.trim() && !isFilingFact(question, answer, sent))
          .map(([question, answer]) => ({ question, answer: answer!.trim() })),
        reviewed: false,
        reviewNote: null,
      });
    }
    const dir = query.sort === 'oldest' ? 1 : -1;
    items.sort((a, b) => dir * (a.month.localeCompare(b.month) || a.submittedAt.getTime() - b.submittedAt.getTime()));
    return { data: { items: this.search(items, query.q, (row) => [row.rep, row.monthLabel, row.book]), attention: await this.missing('MONTHLY', query.attention) } };
  }

  /**
   * This period's missing or late reports of one kind, from the overview. `attention=0` leaves them out (undefined):
   * a search or sort doesn't change them, and the overview is the slow part of these requests.
   */
  private async missing(kind: 'WEEKLY' | 'MONTHLY', attention?: string) {
    if (attention === '0') return undefined;
    const { data } = await this.overview();
    return data.attention.filter((item) => item.kind === kind);
  }

  private search<T>(items: T[], q: string | undefined, fields: (row: T) => Array<string | null>) {
    const needle = q?.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((row) => fields(row).some((value) => value?.toLowerCase().includes(needle)));
  }

  async submitWeekly(dto: WeeklyReportDto, userId: string) {
    const repId = dto.repId ?? userId;
    const weekEnding = dateOnly(workWeek(dto.weekEnding ?? localDay(new Date()))[4]);
    const data = {
      wins: dto.wins.trim(),
      issuesCount: dto.issuesCount ?? 0,
      nextFocus: dto.nextFocus.trim(),
      pipelineCommentary: dto.pipelineCommentary?.trim() || null,
      pipelineAreas: dto.pipelineAreas?.trim() || null,
    };
    if (!data.wins || !data.nextFocus) throw new BadRequestException('Wins and next focus are required');
    const row = await this.prisma.weeklyReport.upsert({
      where: { repId_weekEnding: { repId, weekEnding } },
      create: { repId, weekEnding, ...data },
      update: data,
    });
    return { data: row };
  }

  async submitBook(dto: BookClubDto, userId: string) {
    const repId = dto.repId ?? userId;
    const month = dateOnly(`${dto.month ?? localDay(new Date()).slice(0, 7)}-01`);
    const data = { book: dto.book.trim().toUpperCase(), rating: dto.rating, takeaway: dto.takeaway?.trim() || null };
    if (!data.book) throw new BadRequestException('Book is required');
    const row = await this.prisma.bookClubSubmission.upsert({
      where: { repId_month: { repId, month } },
      create: { repId, month, ...data },
      update: data,
    });
    return { data: row };
  }

  async reviewWeekly(id: string, dto: ReviewDto, reviewer: string) {
    if (!(await this.prisma.weeklyReport.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Weekly report not found');
    const row = await this.prisma.weeklyReport.update({ where: { id }, data: { reviewedAt: new Date(), reviewedBy: reviewer, reviewNote: dto.note?.trim() || null } });
    return { data: row };
  }

  async reviewBook(id: string, dto: ReviewDto, reviewer: string) {
    if (!(await this.prisma.bookClubSubmission.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Book club entry not found');
    const row = await this.prisma.bookClubSubmission.update({ where: { id }, data: { reviewedAt: new Date(), reviewedBy: reviewer, reviewNote: dto.note?.trim() || null } });
    return { data: row };
  }

  /** Email each rep once, listing every report they were reminded about. */
  async remind(dto: RemindDto) {
    const byRep = new Map<string, string[]>();
    for (const target of dto.targets) {
      const what = target.kind === 'EOD' ? `EOD report${target.label ? ` · ${target.label}` : ''}` : target.kind === 'WEEKLY' ? `Weekly report${target.label ? ` · week ending ${target.label}` : ''}` : `Book club entry${target.label ? ` · ${target.label}` : ''}`;
      byRep.set(target.repId, [...(byRep.get(target.repId) ?? []), what]);
    }
    const users = await this.prisma.user.findMany({ where: { id: { in: [...byRep.keys()] } }, select: { id: true, firstName: true, email: true } });
    // A rep with no login (known by name only) can't be reminded.
    const skipped: string[] = [...byRep.keys()].filter((id) => !users.some((user) => user.id === id));
    const message = dto.message?.trim() || "Your report is missing or late. Please submit it as soon as possible — reach out if you're blocked.";
    const viaEmail = dto.viaEmail !== false;
    const viaPush = dto.viaPush === true;
    if (!viaEmail && !viaPush) throw new BadRequestException('Choose in-app, email or both');
    const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    let sent = 0;
    let pushed = 0;
    let notEmailed = 0;
    let emailProblem: string | null = null;
    for (const user of users) {
      const items = byRep.get(user.id) ?? [];
      if (viaPush) {
        await this.prisma.salesActivity.create({
          data: {
            activityCode: await this.codes.next('salesActivity'),
            automatic: true,
            type: SalesActivityType.OTHER,
            subject: `Reminder · ${items.join(' · ')}`.slice(0, 190),
            notes: message,
            status: CrmRecordStatus.PENDING,
            activityAt: new Date(),
            followUpAt: new Date(),
            repId: user.id,
          },
        });
        pushed += 1;
      }
      if (!viaEmail) continue;
      const to = user.email?.trim();
      if (!to) {
        skipped.push(user.id);
        continue;
      }
      const result = await this.mail.sendCrmEmail({
        to,
        subject: items.length === 1 ? `Reminder: ${items[0]}` : `Reminder: ${items.length} reports due`,
        title: 'Report Reminder',
        bodyHtml: `<p style="margin:0 0 16px;color:#d1d5db">Hi <strong style="color:#fff">${escape(user.firstName?.trim() || 'there')}</strong>,</p>
          <p style="margin:0 0 16px;color:#d1d5db">${escape(message).replace(/\n/g, '<br/>')}</p>
          <ul style="margin:0;color:#9ca3af;font-size:13px">${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`,
        kind: 'crm-accountability-remind',
      });
      if (result.sent) sent += 1;
      else {
        notEmailed += 1;
        emailProblem = result.reason;
      }
    }
    return { data: { sent, pushed, skipped, notEmailed, emailProblem } };
  }
}
