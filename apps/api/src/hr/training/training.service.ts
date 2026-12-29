import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TrainingRecordStatus,
  TrainingTopicKind,
  TrainingVerification,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { containsCi, paginate, parsePage } from '../../common/utils/pagination.util';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import { today, weekStart } from '../../safety/records/safety-input';
import { csvCell } from '../payroll-review/payroll-review.service';
import { loadSseForms, sseProgrammeFromForms } from './sse-forms';
import {
  AssignTrainingDto,
  CreateCertificateDto,
  CreateSsePairingDto,
  CreateTrainingRecordDto,
  TrainingQueryDto,
} from './dto/training.dto';
import { NOT_STAFF } from '../employees/staff';

function parseDate(value?: string | null) {
  if (!value?.trim()) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`Invalid date: ${value}`);
  }
  return d;
}

/** "A. LEE"; a person with one name (some trainees) shows that name. */
export function shortName(first: string, last: string) {
  const f = first.trim();
  const l = last.trim();
  if (!l) return f.toUpperCase() || '—';
  return `${f.charAt(0).toUpperCase()}. ${l.toUpperCase()}`;
}

/** "SEP 25, 2026" for a stored day (date-only values keep their UTC day; others their yard day). */
export function dayLabel(d: Date) {
  return new Date(`${yardYmd(d)}T12:00:00Z`)
    .toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
    .toUpperCase();
}

/** Today's yard day as a @db.Date value (UTC midnight). */
const yardToday = () => new Date(`${yardTodayYmd()}T00:00:00.000Z`);
const DAY = 86_400_000;

function kindLabel(kind: TrainingTopicKind, topic?: string) {
  switch (kind) {
    case TrainingTopicKind.BBS:
      return 'BBS';
    case TrainingTopicKind.FIT_TEST:
      return 'Fit Test';
    case TrainingTopicKind.SSE:
      return 'SSE';
    case TrainingTopicKind.ALL:
      return 'All';
    default: {
      const t = (topic || '').toUpperCase();
      if (t.includes('H2S') || t.includes('H₂S')) return 'H₂S';
      if (t.includes('FIRST AID') || t.includes('CPR')) return 'First Aid';
      if (t.includes('FALL')) return 'Fall Prot';
      return 'General';
    }
  }
}

/** The Employees page's active rule. */
const ACTIVE_STAFF: Prisma.EmployeeWhereInput = { archivedAt: null, status: 'ACTIVE', NOT: NOT_STAFF };
/** Records that count as done: completed, or reported current at a check. */
const DONE_STATUSES: TrainingRecordStatus[] = [TrainingRecordStatus.COMPLETE, TrainingRecordStatus.CURRENT];
const ASSIGNMENT_DONE = ['COMPLETE', 'COMPLETED'];

type RecordOrder = Prisma.TrainingRecordOrderByWithRelationInput;
const RECORD_SORT: Record<string, (dir: Prisma.SortOrder) => RecordOrder | RecordOrder[]> = {
  date: (dir) => ({ completedAt: { sort: dir, nulls: 'last' } }),
  employee: (dir) => ({ employee: { lastName: dir } }),
  topic: (dir) => ({ topic: dir }),
  type: (dir) => ({ kind: dir }),
  // By value over the scale (140/140 above 98/130), then the PASS / FAIL results, then records with no score.
  score: (dir) => [{ scoreValue: { sort: dir, nulls: 'last' } }, { score: { sort: dir, nulls: 'last' } }],
  status: (dir) => ({ status: dir }),
  verification: (dir) => ({ verification: dir }),
  expiry: (dir) => ({ expiryAt: { sort: dir, nulls: 'last' } }),
};

/**
 * Safety / Certifications result groups. Only completed or current-at-check records whose expiry (if any) has not
 * passed count as certified; rostered (signed up), failed and not-current records are listed apart.
 */
export function resultWhere(
  result?: string,
  todayYmd = yardTodayYmd(),
): Prisma.TrainingRecordWhereInput | null {
  const today = new Date(`${todayYmd}T00:00:00.000Z`); // expiryAt is a date-only column
  switch (result) {
    case 'certified':
      return {
        status: { in: DONE_STATUSES },
        OR: [{ expiryAt: null }, { expiryAt: { gte: today } }],
      };
    case 'expired':
      return {
        OR: [
          { status: TrainingRecordStatus.EXPIRED },
          { status: { in: DONE_STATUSES }, expiryAt: { lt: today } },
        ],
      };
    case 'rostered':
      return { status: TrainingRecordStatus.PENDING };
    case 'failed':
      return { status: TrainingRecordStatus.FAILED };
    case 'not_current':
      return {
        status: {
          in: [
            TrainingRecordStatus.NEEDS_REVIEW,
            TrainingRecordStatus.BBS_MISSING,
          ],
        },
      };
    default:
      return null;
  }
}

const RECORD_INCLUDE = {
  employee: { select: { id: true, code: true, firstName: true, lastName: true } },
} satisfies Prisma.TrainingRecordInclude;
type RecordRow = Prisma.TrainingRecordGetPayload<{ include: typeof RECORD_INCLUDE }>;

const n = (v: number) => v.toLocaleString('en-US');

@Injectable()
export class TrainingService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboard() {
    const now = yardToday();
    const in30 = new Date(now.getTime() + 30 * DAY);

    const [
      activeEmployees,
      enrolled,
      recordsOnFile,
      topics,
      expiringSoon,
      withExpiry,
      expired,
      assignmentTotal,
      assignmentDone,
      overdueCount,
      overdue,
      certificates,
      topCourses,
      topScored,
      expiryRows,
    ] = await Promise.all([
      // Same active rule as the Employees page (training-only and external people are not staff).
      this.prisma.employee.count({ where: ACTIVE_STAFF }),
      this.prisma.employee.count({ where: { ...ACTIVE_STAFF, trainingRecords: { some: {} } } }),
      this.prisma.trainingRecord.count(),
      this.prisma.trainingCourse.count(),
      this.prisma.trainingRecord.count({ where: { expiryAt: { gte: now, lte: in30 } } }),
      this.prisma.trainingRecord.count({ where: { expiryAt: { not: null } } }),
      this.prisma.trainingRecord.count({ where: { expiryAt: { lt: now } } }),
      this.prisma.trainingAssignment.count(),
      this.prisma.trainingAssignment.count({ where: { status: { in: ASSIGNMENT_DONE } } }),
      this.prisma.trainingAssignment.count({ where: { status: { notIn: ASSIGNMENT_DONE }, dueDate: { lt: now } } }),
      this.prisma.trainingAssignment.findMany({
        where: { status: { notIn: ASSIGNMENT_DONE }, dueDate: { lt: now } },
        take: 10,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        include: { employee: { select: { firstName: true, lastName: true } } },
      }),
      this.newestCertificates(),
      // The most-taken courses, by record count.
      this.prisma.trainingRecord.groupBy({
        by: ['courseId'],
        where: { courseId: { not: null } },
        _count: { _all: true },
        orderBy: [{ _count: { courseId: 'desc' } }, { courseId: 'asc' }],
        take: 3,
      }),
      // The courses with the most scored records (the client's PASS / FAIL and SSE ratings).
      this.prisma.trainingRecord.groupBy({
        by: ['courseId'],
        where: { courseId: { not: null }, score: { not: null } },
        _count: { _all: true },
        orderBy: [{ _count: { courseId: 'desc' } }, { courseId: 'asc' }],
        take: 3,
      }),
      this.prisma.trainingRecord.findMany({
        where: { expiryAt: { not: null } },
        take: 3,
        orderBy: [{ expiryAt: 'asc' }, { id: 'asc' }],
        include: {
          employee: { select: { firstName: true, lastName: true } },
          course: { select: { name: true } },
        },
      }),
    ]);

    const courseIds = [...new Set([...topCourses, ...topScored].map((c) => c.courseId!))];
    const [courses, perStatus, perScore] = courseIds.length
      ? await Promise.all([
          this.prisma.trainingCourse.findMany({ where: { id: { in: courseIds } }, select: { id: true, name: true } }),
          this.prisma.trainingRecord.groupBy({ by: ['courseId', 'status'], where: { courseId: { in: courseIds } }, _count: { _all: true } }),
          this.prisma.trainingRecord.groupBy({
            by: ['courseId', 'score'],
            where: { courseId: { in: courseIds }, score: { in: ['PASS', 'FAIL'] } },
            _count: { _all: true },
          }),
        ])
      : [[], [], []];
    const nameOf = new Map(courses.map((c) => [c.id, c.name]));
    const countOf = (id: string, pick: (s: TrainingRecordStatus) => boolean) =>
      perStatus.filter((r) => r.courseId === id && pick(r.status)).reduce((a, r) => a + r._count._all, 0);
    const scoreOf = (id: string, score: string) => perScore.find((r) => r.courseId === id && r.score === score)?._count._all ?? 0;

    return {
      data: {
        kpis: {
          activeEmployees,
          enrolledLabel: `${n(enrolled)} with training on file`,
          recordsOnFile,
          topicsLabel: `Across ${n(topics)} topics`,
          expiringSoon,
          dueLabel: withExpiry === 0 ? 'No expiry dates on file' : `${n(expired)} already expired`,
        },
        widgets: {
          completion: topCourses.map((c) => {
            const id = c.courseId!;
            const failed = countOf(id, (s) => s === TrainingRecordStatus.FAILED);
            const rostered = countOf(id, (s) => s === TrainingRecordStatus.PENDING);
            return {
              id,
              title: `${nameOf.get(id) ?? 'Course'} · ${n(c._count._all)} records`,
              subtitle: [
                `${n(countOf(id, (s) => DONE_STATUSES.includes(s)))} complete`,
                rostered ? `${n(rostered)} rostered` : null,
                failed ? `${n(failed)} failed` : null,
              ]
                .filter(Boolean)
                .join(' · '),
              action: '',
            };
          }),
          assignments: {
            completed: assignmentDone,
            total: assignmentTotal,
            summaryLabel: assignmentTotal ? 'Assignments completed' : 'No training assigned yet',
            overdueLabel: `${n(overdueCount)} overdue`,
            rows: overdue.map((a) => ({
              id: a.id,
              name: `${shortName(a.employee.firstName, a.employee.lastName)} · ${a.courseName}${a.dueDate ? ` · due ${yardYmd(a.dueDate)}` : ''}`,
              status: a.status,
            })),
          },
          certificates: certificates.map((c) => ({
            id: c.id,
            label: `${c.label} · ${shortName(c.employee.firstName, c.employee.lastName)}`,
            subtitle: `${c.issuingBody || 'Issuer not set'} · ${c.expiryAt ? `Expires ${yardYmd(c.expiryAt)}` : 'No expiry on file'}`,
            verification: c.verification,
            verificationLabel: c.verification,
            fileUrl: c.fileUrl,
          })),
          expiry: expiryRows.map((r) => {
            const days = Math.round((r.expiryAt!.getTime() - now.getTime()) / DAY);
            const expiredRow = days < 0;
            return {
              id: r.id,
              title: `${shortName(r.employee.firstName, r.employee.lastName)} · ${r.course?.name ?? r.topic}`,
              subtitle: `${expiredRow ? 'Expired' : 'Expires'} ${yardYmd(r.expiryAt!)} · ${Math.abs(days)}d`,
              action: expiredRow || days <= 14 ? 'RENEW' : 'PLAN',
            };
          }),
          quizzes: topScored.map((c) => {
            const id = c.courseId!;
            const pass = scoreOf(id, 'PASS');
            const fail = scoreOf(id, 'FAIL');
            return {
              id,
              title: nameOf.get(id) ?? 'Course',
              subtitle: [`${n(c._count._all)} of ${n(countOf(id, () => true))} scored`, pass ? `${n(pass)} pass` : null, fail ? `${n(fail)} fail` : null]
                .filter(Boolean)
                .join(' · '),
              action: '',
            };
          }),
        },
      },
    };
  }

  /**
   * The 10 newest certificates by completion date: imported ones share a load time, so take the date of the
   * training record they came from; one added in the app (no record) counts from the day it was added.
   */
  private async newestCertificates() {
    const ids = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT c.id FROM "TrainingCertificate" c
      LEFT JOIN LATERAL (
        SELECT max(t."completedAt") AS d FROM "TrainingRecord" t
        WHERE t."employeeId" = c."employeeId" AND t.topic = c.label AND (c."fileName" IS NULL OR t."submissionNumber" = c."fileName")
      ) r ON true
      ORDER BY COALESCE(r.d, c."createdAt"::date) DESC, c.id DESC
      LIMIT 10`;
    const rows = await this.prisma.trainingCertificate.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      include: { employee: { select: { firstName: true, lastName: true } } },
    });
    const at = new Map(ids.map((r, i) => [r.id, i]));
    return rows.sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  }

  /** SSE scores are ratings of a person: null unless `manager`. */
  private mapRecord(r: RecordRow, manager: boolean) {
    return {
      id: r.id,
      employee: shortName(r.employee.firstName, r.employee.lastName),
      employeeId: r.employeeId,
      employeeCode: r.employee.code,
      type: kindLabel(r.kind, r.topic),
      topic: r.topic,
      // The client's submission number; the loader's HO-<hash> key means nothing to a user.
      reference: r.submissionNumber ?? (r.topicCode && !r.topicCode.startsWith('HO-') ? r.topicCode : null),
      date: r.completedAt ? dayLabel(r.completedAt) : null,
      dateRaw: r.completedAt ? yardYmd(r.completedAt) : null,
      expiry: r.expiryAt ? yardYmd(r.expiryAt) : null,
      // Imported certificates name the course instructor, not a mentor.
      mentor: r.mentorName ?? r.instructor ?? null,
      score: manager || r.kind !== TrainingTopicKind.SSE ? r.score : null,
      verification: r.status === TrainingRecordStatus.EXPIRED ? 'EXPIRED' : r.verification,
      status: r.status,
      kind: r.kind,
      source: r.issuingBody,
      certificateUrl: r.certificateUrl,
      certType: r.certType,
      // The loader keeps an imported trainee's companies in notes; app records' notes are free text.
      company: r.topicCode?.startsWith('HO-') ? r.notes : null,
    };
  }

  private recordsWhere(query: TrainingQueryDto) {
    const where: Prisma.TrainingRecordWhereInput = {};
    if (query.kind && query.kind !== TrainingTopicKind.ALL) where.kind = query.kind;
    const q = containsCi(query.q);
    if (q) {
      where.OR = [
        { topic: q },
        { mentorName: q },
        { instructor: q },
        { submissionNumber: q },
        { employee: { OR: [{ firstName: q }, { lastName: q }, { displayName: q }, { code: q }] } },
      ];
    }
    if (query.people)
      where.employee =
        query.people === 'outside' ? { OR: NOT_STAFF } : { NOT: NOT_STAFF };
    const result = resultWhere(query.result);
    return result ? { AND: [where, result] } : where;
  }

  private recordsOrder(query: TrainingQueryDto, manager: boolean): RecordOrder[] {
    // Sorting by score would rank the people whose SSE ratings are left out.
    const by = query.sort === 'score' && !manager ? '' : (query.sort ?? '');
    const sort = RECORD_SORT[by] ?? RECORD_SORT.date;
    const dir: Prisma.SortOrder = RECORD_SORT[by] && query.direction === 'asc' ? 'asc' : 'desc';
    // The id tiebreak keeps pages stable: hundreds of records share a date.
    return [...[sort(dir)].flat(), { id: 'asc' }];
  }

  async listRecords(query: TrainingQueryDto, manager: boolean) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize ?? 20);
    const where = this.recordsWhere(query);
    const [total, rows] = await Promise.all([
      this.prisma.trainingRecord.count({ where }),
      this.prisma.trainingRecord.findMany({ where, skip, take, orderBy: this.recordsOrder(query, manager), include: RECORD_INCLUDE }),
    ]);
    return { data: paginate(rows.map((r) => this.mapRecord(r, manager)), total, page, pageSize) };
  }

  /** Every record matching the list's filters as CSV, read in pages so the whole table is never loaded at once. */
  async exportRecords(query: TrainingQueryDto, manager: boolean) {
    const where = this.recordsWhere(query);
    const orderBy = this.recordsOrder(query, manager);
    const lines = [
      ['Employee', 'Employee code', 'Type', 'Topic', 'Submission', 'Date', 'Instructor', 'Score', 'Verification', 'Status', 'Source form'].join(','),
    ];
    for (let skip = 0; ; skip += 2000) {
      const rows = await this.prisma.trainingRecord.findMany({ where, orderBy, skip, take: 2000, include: RECORD_INCLUDE });
      for (const r of rows.map((row) => this.mapRecord(row, manager))) {
        lines.push(
          [r.employee, r.employeeCode, r.type, r.topic, r.reference, r.dateRaw, r.mentor, r.score, r.verification, r.status, r.source]
            .map(csvCell)
            .join(','),
        );
      }
      if (rows.length < 2000) break;
    }
    return { data: { csv: lines.join('\n'), filename: `training-compliance-${yardTodayYmd()}.csv` } };
  }

  async listCourses() {
    const courses = await this.prisma.trainingCourse.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, kind: true },
    });
    return { data: courses };
  }

  async createRecord(dto: CreateTrainingRecordDto) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    let courseName = dto.topic?.trim() || '';
    let kind = dto.kind ?? TrainingTopicKind.GENERAL;
    let courseId = dto.courseId || null;

    if (dto.courseId) {
      const course = await this.prisma.trainingCourse.findUnique({
        where: { id: dto.courseId },
      });
      if (!course) throw new NotFoundException('Course not found');
      courseName = dto.topic?.trim() || course.name;
      kind = dto.kind ?? course.kind;
      courseId = course.id;
    }
    if (!courseName) throw new BadRequestException('Choose a course');

    // No made-up completion date: the person adding the record enters it.
    const completedAt = parseDate(dto.completedAt);
    if (!completedAt) throw new BadRequestException('Enter the completion date');
    const expiryAt = parseDate(dto.expiryAt);
    if (yardYmd(completedAt) > yardTodayYmd()) throw new BadRequestException('The completion date is in the future');
    if (expiryAt && expiryAt <= completedAt) throw new BadRequestException('The expiry date must be after the completion date');

    const created = await this.prisma.trainingRecord.create({
      data: {
        employeeId: dto.employeeId,
        courseId,
        topic: courseName,
        kind,
        issuingBody: dto.issuingBody?.trim() || null,
        instructor: dto.instructor?.trim() || null,
        completedAt,
        expiryAt,
        score: dto.score?.trim() || null,
        cost: dto.cost?.trim() || null,
        certificateName: dto.certificateName?.trim() || null,
        certificateSize: dto.certificateSize?.trim() || null,
        certificateUrl: dto.certificateUrl?.trim() || null,
        reminderLead: dto.reminderLead?.trim() || null,
        notes: dto.notes?.trim() || null,
        verification: TrainingVerification.PENDING,
        status: TrainingRecordStatus.COMPLETE,
      },
      include: RECORD_INCLUDE,
    });

    return { data: this.mapRecord(created, true) };
  }

  async assign(dto: AssignTrainingDto) {
    if (!dto.employeeIds?.length) {
      throw new BadRequestException('Select at least one technician');
    }

    let courseName = dto.courseName?.trim() || '';
    let courseId = dto.courseId || null;
    if (dto.courseId) {
      const course = await this.prisma.trainingCourse.findUnique({
        where: { id: dto.courseId },
      });
      if (!course) throw new NotFoundException('Course not found');
      courseName = dto.courseName?.trim() || course.name;
      courseId = course.id;
    }
    if (!courseName) throw new BadRequestException('Select a course');

    const dueDate = parseDate(dto.dueDate);
    const created = await this.prisma.$transaction(
      dto.employeeIds.map((employeeId) =>
        this.prisma.trainingAssignment.create({
          data: {
            employeeId,
            courseId,
            courseName,
            dueDate,
            reason: dto.reason,
            notify: dto.notify ?? true,
            linkedSource: dto.linkedSource?.trim() || null,
            status: 'ASSIGNED',
          },
        }),
      ),
    );
    return { data: { count: created.length, items: created } };
  }

  async createCertificate(dto: CreateCertificateDto) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const created = await this.prisma.trainingCertificate.create({
      data: {
        employeeId: dto.employeeId,
        label: dto.label.trim(),
        expiryAt: parseDate(dto.expiryAt),
        verification: dto.verification ?? TrainingVerification.PENDING,
        issuingBody: dto.issuingBody?.trim() || null,
        fileName: dto.fileName?.trim() || null,
        fileSize: dto.fileSize?.trim() || null,
        fileUrl: dto.fileUrl?.trim() || null,
        renewalReminder: dto.renewalReminder ?? true,
      },
    });
    return { data: created };
  }

  /** The client's SSE / mentor rating forms, plus any pairings set up in the app (these never hide the forms). */
  async getSseDashboard(manager: boolean) {
    const [forms, pairings] = await Promise.all([
      loadSseForms(this.prisma),
      this.prisma.ssePairing.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include: {
          mentor: { select: { firstName: true, lastName: true } },
          mentee: { select: { firstName: true, lastName: true } },
        },
      }),
    ]);
    const view = sseProgrammeFromForms(forms, weekStart(today()), manager);
    if (!pairings.length) return { data: view };

    const { kpis, widgets } = view;
    const due = pairings.filter((p) => p.evalStatus === 'DUE');
    kpis.activePairings += pairings.length;
    kpis.pairingsLabel = `${kpis.pairingsLabel} · ${pairings.length} set up in app`;
    widgets.pairings.unshift(
      ...pairings.map((p) => ({
        id: p.id,
        label: `${shortName(p.mentor.firstName, p.mentor.lastName)} <-> ${shortName(p.mentee.firstName, p.mentee.lastName)}`,
        status: `Set up in app ${yardYmd(p.createdAt)} · ${p.status.replace(/_/g, ' ')}`,
        action: '',
        employeeId: p.menteeId,
      })),
    );
    widgets.evaluationsDue.total += due.length;
    widgets.evaluationsDue.rows.unshift(
      ...due.map((p) => ({
        id: p.id,
        label: `${shortName(p.mentee.firstName, p.mentee.lastName)} — ${p.evalDueLabel ?? 'Evaluation'}`,
        status: p.evalStatus,
        action: '',
        employeeId: p.menteeId,
      })),
    );
    widgets.graduation.push(
      ...pairings.map((p) => ({
        id: p.id,
        name: shortName(p.mentee.firstName, p.mentee.lastName),
        label: p.graduationLabel ?? `In progress — ${p.progressPct}%`,
        action: '',
        employeeId: p.menteeId,
      })),
    );
    widgets.decisions.push(
      ...pairings
        .filter((p) => manager && p.decisionLabel)
        .map((p) => ({ id: p.id, label: p.decisionLabel!, detail: `Updated ${yardYmd(p.updatedAt)}`, action: '' })),
    );
    return { data: view };
  }

  async createSsePairing(dto: CreateSsePairingDto) {
    if (dto.mentorId === dto.menteeId) {
      throw new BadRequestException('Mentor and mentee must differ');
    }
    const [mentor, mentee] = await Promise.all([
      this.prisma.employee.findUnique({ where: { id: dto.mentorId } }),
      this.prisma.employee.findUnique({ where: { id: dto.menteeId } }),
    ]);
    if (!mentor || !mentee) {
      throw new NotFoundException('Mentor or mentee not found');
    }

    const created = await this.prisma.ssePairing.create({
      data: {
        mentorId: dto.mentorId,
        menteeId: dto.menteeId,
        status: 'ACTIVE',
        progressPct: 0,
        evalDueLabel: 'Mentor scorecard due',
        evalStatus: 'DUE',
        scorecardStatus: 'PENDING',
        graduationLabel: 'In progress — 0%',
        feedbackStatus: 'PENDING',
      },
    });
    return { data: created };
  }
}
