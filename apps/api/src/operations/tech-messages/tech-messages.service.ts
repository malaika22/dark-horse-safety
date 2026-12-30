import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isAdmin } from '../../auth/guards/admin.guard';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { assignmentOf, tell, type NoticeText } from '../../mobile/notices';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import type { ReplyDto, TechMessagesQueryDto } from './dto/tech-message.dto';
import { checkInPlace, isRequest, kindWords, yourWords, type SentKind, type SentState } from './sent';

type Tx = Prisma.TransactionClient;
type Row = {
  id: string; kind: SentKind; state: SentState; issueType: string | null; subject: string | null; text: string | null; code: string | null; photoUrl: string | null; createdAt: Date;
  employeeId: string; employee: string | null; workOrderId: string | null; jobCode: string | null; shiftId: string | null; shiftDate: Date | null;
  address: string | null; lat: number | null; lng: number | null; handledAt: Date | null; handledBy: string | null; note: string | null; replies: number;
};

const TABLE: Record<SentKind, Prisma.Sql> = {
  MESSAGE: Prisma.sql`"SupervisorMessage"`,
  HELP: Prisma.sql`"SupervisorMessage"`,
  CHECK_IN: Prisma.sql`"SupervisorMessage"`,
  HOME_ADDRESS: Prisma.sql`"HomeLocationChangeRequest"`,
  LOCATION_ACCESS: Prisma.sql`"LocationAccessRequest"`,
};

/** The three tables as one list, with names. New home addresses only for an admin: they are not even counted for others. */
const sent = (admin: boolean) => Prisma.sql`(
  SELECT item.*, w.code AS "jobCode", a.date AS "shiftDate",
    COALESCE(NULLIF(trim(e."displayName"), ''), NULLIF(trim(concat(e."firstName", ' ', e."lastName")), '')) AS employee,
    (SELECT count(*)::int FROM "SupervisorMessageReply" r WHERE r."messageId" = item.id) AS replies
  FROM (
    SELECT m.id, CASE m.kind WHEN 'JOB_HELP' THEN 'HELP' WHEN 'ONCALL_CHECKIN' THEN 'CHECK_IN' ELSE 'MESSAGE' END AS kind,
      CASE WHEN m.kind = 'ONCALL_CHECKIN' THEN 'NOTED' WHEN m."doneAt" IS NULL THEN 'OPEN' ELSE 'DONE' END AS state,
      m."issueType", CASE WHEN m.kind = 'MESSAGE' THEN m.subject END AS subject, m.body AS text, m.code, m."photoUrl", m."createdAt", m."employeeId", m."workOrderId",
      CASE WHEN m.kind = 'ONCALL_CHECKIN' THEN m.subject END AS "shiftId", NULL::text AS address, NULL::float8 AS lat, NULL::float8 AS lng,
      m."doneAt" AS "handledAt", m."doneByName" AS "handledBy", m."doneNote" AS note
    FROM "SupervisorMessage" m
    UNION ALL
    SELECT id, 'LOCATION_ACCESS', CASE status WHEN 'APPROVED' THEN 'APPROVED' WHEN 'DENIED' THEN 'REJECTED' ELSE 'OPEN' END,
      NULL, NULL, note, NULL, NULL, "createdAt", "employeeId", NULL, NULL, NULL, NULL, NULL, "decidedAt", reviewer, "decisionNote"
    FROM "LocationAccessRequest"
    ${admin
      ? Prisma.sql`UNION ALL
    SELECT id, 'HOME_ADDRESS', CASE status WHEN 'APPROVED' THEN 'APPROVED' WHEN 'REJECTED' THEN 'REJECTED' ELSE 'OPEN' END,
      NULL, NULL, reason, NULL, NULL, "createdAt", "employeeId", NULL, NULL, address, lat, lng, "decidedAt", reviewer, "decisionNote"
    FROM "HomeLocationChangeRequest"`
      : Prisma.empty}
  ) item
  LEFT JOIN "Employee" e ON e.id = item."employeeId"
  LEFT JOIN "WorkOrder" w ON w.id = item."workOrderId"
  LEFT JOIN "OnCallAssignment" a ON a.id = item."shiftId"
)`;

const shown = (row: Row) => {
  const place = row.kind === 'CHECK_IN' ? checkInPlace(row.text ?? '') : null;
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: kindWords(row.kind, row.issueType),
    safety: row.kind === 'HELP' && row.issueType === 'SAFETY_ISSUE',
    state: row.state,
    employee: { id: row.employeeId, name: row.employee },
    subject: row.subject,
    text: place?.text ?? row.text,
    /** The number of a reported issue, and its photo. */
    code: row.code,
    photoUrl: row.photoUrl,
    address: row.address,
    lat: place?.lat ?? row.lat,
    lng: place?.lng ?? row.lng,
    job: row.jobCode && row.workOrderId ? { id: row.workOrderId, code: row.jobCode } : null,
    shift: row.shiftId && row.shiftDate ? { id: row.shiftId, date: row.shiftDate.toISOString().slice(0, 10) } : null,
    sentAt: row.createdAt.toISOString(),
    handledAt: row.handledAt?.toISOString() ?? null,
    handledBy: row.handledBy,
    note: row.note,
    replyCount: row.replies,
  };
};

/** What technicians send from the phone: the office reads it here, answers it, and the technician is told. */
@Injectable()
export class TechMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
  ) {}

  async list(query: TechMessagesQueryDto, user: AuthUser) {
    const all = sent(await isAdmin(this.prisma, user.id));
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const q = query.q?.trim();
    const like = `%${q?.replace(/[\\%_]/g, '\\$&')}%`;
    const where = Prisma.join(
      [
        Prisma.sql`TRUE`,
        ...(query.kind ? [Prisma.sql`kind = ${query.kind}`] : []),
        ...(query.state === 'open' ? [Prisma.sql`state = 'OPEN'`] : query.state === 'done' ? [Prisma.sql`state IN ('DONE', 'APPROVED', 'REJECTED')`] : []),
        ...(query.employeeId ? [Prisma.sql`"employeeId" = ${query.employeeId}`] : []),
        ...(query.workOrderId ? [Prisma.sql`"workOrderId" = ${query.workOrderId}`] : []),
        ...(q ? [Prisma.sql`concat_ws(' ', employee, subject, text, code, "jobCode", address) ILIKE ${like}`] : []),
      ],
      ' AND ',
    );
    const [rows, [count], [open], people] = await Promise.all([
      this.prisma.$queryRaw<Row[]>`
        SELECT * FROM ${all} s WHERE ${where}
        ORDER BY (state = 'OPEN') DESC, (state = 'OPEN' AND COALESCE("issueType", '') = 'SAFETY_ISSUE') DESC, "createdAt" DESC, id
        LIMIT ${take} OFFSET ${skip}`,
      this.prisma.$queryRaw<[{ n: number }]>`SELECT count(*)::int AS n FROM ${all} s WHERE ${where}`,
      // Whatever the filters: how many wait for the office.
      this.prisma.$queryRaw<[{ n: number }]>`SELECT count(*)::int AS n FROM ${all} s WHERE state = 'OPEN'`,
      this.prisma.$queryRaw<Array<{ id: string; name: string }>>`
        SELECT "employeeId" AS id, employee AS name FROM ${all} s WHERE employee IS NOT NULL GROUP BY 1, 2 ORDER BY 2, 1`,
    ]);
    return { data: { ...paginate(rows.map(shown), count.n, page, pageSize), open: open.n, people } };
  }

  async one(id: string, user: AuthUser) {
    const row = await this.find(this.prisma, id, await isAdmin(this.prisma, user.id));
    const replies = await this.prisma.supervisorMessageReply.findMany({
      where: { messageId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, body: true, userName: true, createdAt: true },
    });
    return { data: { ...shown(row), replies: replies.map((reply) => ({ id: reply.id, text: reply.body, by: reply.userName, at: reply.createdAt.toISOString() })) } };
  }

  /** Answers it. It stays open until someone marks it as done, so that a question back is not lost. */
  async reply(id: string, dto: ReplyDto, user: AuthUser) {
    const text = dto.text?.trim();
    if (!text) throw new BadRequestException({ code: 'TEXT_REQUIRED', message: 'Write the answer first.' });
    return this.handle(id, user, async (tx, row, by) => {
      if (isRequest(row.kind)) throw new BadRequestException({ code: 'NOT_A_MESSAGE', message: 'This is a request: approve or reject it.' });
      if (dto.expectedReplies !== undefined && dto.expectedReplies < row.replies) {
        throw new ConflictException({ code: 'ALREADY_ACTIONED', message: 'Someone else answered this while you had it open. Read that answer first.' });
      }
      const at = new Date();
      await tx.supervisorMessageReply.create({ data: { messageId: id, body: text, userId: user.id, userName: by, createdAt: at } });
      await this.events.record(tx, { type: 'TECH_MESSAGE', id, action: 'ANSWERED', new: { answer: text }, user });
      await this.told(tx, row, user, { thread: 'ANSWER', at, type: 'MESSAGE_ANSWERED', title: 'Answer from the office', body: `The office answered ${yourWords(row)}: ${text}` });
    });
  }

  async done(id: string, note: string | undefined, user: AuthUser) {
    const words = note?.trim() || null;
    return this.handle(id, user, async (tx, row, by) => {
      if (isRequest(row.kind)) throw new BadRequestException({ code: 'NOT_A_MESSAGE', message: 'This is a request: approve or reject it.' });
      assertOpen(row);
      const at = new Date();
      await tx.supervisorMessage.update({ where: { id }, data: { doneAt: at, doneByName: by, doneNote: words } });
      await this.events.record(tx, { type: 'TECH_MESSAGE', id, action: 'DONE', reason: words ?? undefined, user });
      await this.told(tx, row, user, { thread: 'DONE', at, type: 'MESSAGE_DONE', title: 'Handled by the office', body: `The office marked ${yourWords(row)} as done${words ? `: ${words}` : '.'}` });
    });
  }

  async decide(id: string, approved: boolean, note: string | undefined, user: AuthUser) {
    const words = note?.trim() || null;
    if (!approved && !words) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Write down a reason.' });
    return this.handle(id, user, async (tx, row, by) => {
      if (!isRequest(row.kind)) throw new BadRequestException({ code: 'NOT_A_REQUEST', message: 'This is a message: answer it or mark it as done.' });
      assertOpen(row);
      const at = new Date();
      const decision = { reviewer: by, decidedAt: at, decisionNote: words };
      const home = row.kind === 'HOME_ADDRESS';
      if (home) await this.decideHome(tx, id, approved, decision);
      else await tx.locationAccessRequest.update({ where: { id }, data: { status: approved ? 'APPROVED' : 'DENIED', ...decision } });
      await this.events.record(tx, { type: home ? 'HOME_ADDRESS_REQUEST' : 'TECH_MESSAGE', id, action: approved ? 'APPROVED' : 'REJECTED', reason: words ?? undefined, user });
      const extra = words ? ` ${words}` : '';
      await this.told(tx, row, user, {
        thread: 'DECISION', at,
        ...(home
          ? approved
            ? { type: 'HOME_LOCATION_APPROVED', title: 'Home address changed', body: `Your new home address was approved and is in use now.${extra}` }
            : { type: 'HOME_LOCATION_REJECTED', title: 'Home address not changed', body: `Your new home address was not approved:${extra}` }
          : approved
            ? { type: 'LOCATION_ACCESS_APPROVED', title: 'Location access approved', body: `Your request was approved. Allow location for this app in your phone's settings.${extra}` }
            : { type: 'LOCATION_ACCESS_DENIED', title: 'Location access not approved', body: `Your request for location access was not approved:${extra}` }),
      });
    });
  }

  /** Approved, it becomes the home the clock-in check measures from, as the phone's own first one (mobile-profile setHome). */
  private async decideHome(tx: Tx, id: string, approved: boolean, decision: { reviewer: string; decidedAt: Date; decisionNote: string | null }) {
    const request = await tx.homeLocationChangeRequest.update({ where: { id }, data: { status: approved ? 'APPROVED' : 'REJECTED', ...decision } });
    if (!approved) return;
    const newer = await tx.homeLocationChangeRequest.count({ where: { userId: request.userId, status: 'APPROVED', createdAt: { gt: request.createdAt } } });
    if (newer) throw new ConflictException({ code: 'NEWER_ADDRESS', message: 'A newer address of this technician is already in use. Reject this one.' });
    const home = { homeAddress: request.address, homeLat: request.lat, homeLng: request.lng, homeLocationSetAt: decision.decidedAt };
    await tx.mobileProfile.upsert({ where: { userId: request.userId }, update: home, create: { userId: request.userId, ...home } });
  }

  /** The step, its history and the notice are saved together. Two people at once: the second is judged by what the first one saved. */
  private async handle(id: string, user: AuthUser, work: (tx: Tx, row: Row, by: string) => Promise<void>) {
    const admin = await isAdmin(this.prisma, user.id);
    const { kind } = await this.find(this.prisma, id, admin);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ${TABLE[kind]} WHERE id = ${id} FOR UPDATE`;
      const person = await tx.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
      await work(tx, await this.find(tx, id, admin), actorLabel(person?.firstName, person?.lastName, user.email));
    });
    return this.one(id, user);
  }

  private async told(tx: Tx, row: Row, user: AuthUser, notice: Omit<NoticeText, 'reference'>) {
    const type = { HOME_ADDRESS: 'HOME_LOCATION_REQUEST', LOCATION_ACCESS: 'LOCATION_ACCESS_REQUEST' }[row.kind as string] ?? 'MESSAGE';
    await tell(tx, user.id, [
      {
        ...notice,
        to: row.employeeId,
        thread: `sent:${row.id}:${notice.thread}`,
        reference: { type, id: row.id, ...(type === 'MESSAGE' ? { workOrderId: row.workOrderId, assignmentId: await assignmentOf(tx, row.employeeId, row.workOrderId) } : {}) },
      },
    ]);
  }

  /** A supervisor who asks for a home address request gets the same answer as for one that does not exist. */
  private async find(db: Tx | PrismaService, id: string, admin: boolean) {
    const [row] = await db.$queryRaw<Row[]>`SELECT * FROM ${sent(admin)} s WHERE id = ${id}`;
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This message does not exist, or you cannot see it.' });
    return row;
  }
}

function assertOpen(row: Row) {
  if (row.state === 'OPEN') return;
  if (row.state === 'NOTED') throw new BadRequestException({ code: 'NO_ANSWER_NEEDED', message: 'A check-in is not open, so there is nothing to mark as done.' });
  const did = { DONE: 'marked this as done', APPROVED: 'approved this', REJECTED: 'rejected this' }[row.state];
  throw new ConflictException({ code: 'ALREADY_ACTIONED', message: `${row.handledBy ?? 'Someone else'} already ${did}.` });
}
