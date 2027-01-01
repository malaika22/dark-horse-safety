import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ExportService } from '../../common/services/export.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { isLive, livePackets, type FlagItem } from '../../hr/closeouts/closeout-packet';
import { PrismaService } from '../../prisma/prisma.service';
import { REVIEW_KINDS, REVIEW_STATES, type ReviewKind, type ReviewQueryDto, type ReviewState } from './review.dto';

type Row = {
  kind: ReviewKind; id: string; state: State; code: string | null; what: string | null; round: number | null; urgency: string | null; stopped: boolean;
  note: string | null; reason: string | null; decidedBy: string | null; decidedAt: Date | null; sentAt: Date; since: Date;
  employeeId: string | null; person: string | null; workOrderId: string | null; jobCode: string | null; customerId: string | null; customer: string | null;
};
type State = Exclude<ReviewState, 'all'>;
type Count = { kind: ReviewKind; state: State; n: number; found: number };

/**
 * Everything from the phone that the office decides on, as one list. The client's own records are left out by the marks
 * of common/client-record, so history is never "waiting". The states repeat the rules of the routes that decide:
 * form-review reviewOf, closeouts decide, sales-tickets OPEN_STATUSES, form-requests FROM.
 * note: what the technician wrote. reason: what the office wrote last; on a form or ticket sent again, why it was returned.
 */
const ITEMS = Prisma.sql`(
  SELECT item.kind, item.id, item.state, item.code, item.what, item.round, item.urgency, item.stopped,
    NULLIF(trim(item.note), '') AS note, NULLIF(trim(item.reason), '') AS reason, item."sentAt",
    CASE WHEN item.state <> 'waiting' THEN NULLIF(trim(item."decidedBy"), '') END AS "decidedBy",
    CASE WHEN item.state <> 'waiting' THEN item."decidedAt" END AS "decidedAt",
    CASE WHEN item.state <> 'waiting' THEN COALESCE(item."decidedAt", item."sentAt") ELSE item."sentAt" END AS since,
    item."employeeId", COALESCE(NULLIF(trim(e."displayName"), ''), NULLIF(trim(concat(e."firstName", ' ', e."lastName")), ''), item.person) AS person,
    w.id AS "workOrderId", w.code AS "jobCode", c.id AS "customerId", COALESCE(c.name, item.customer) AS customer
  FROM (
    -- The app makes a closeout for a technician; on a client's job one without a technician came with the client's files.
    SELECT 'closeout' AS kind, r.id, CASE r.status WHEN 'PENDING' THEN 'waiting' WHEN 'HELD' THEN 'held' WHEN 'RETURNED' THEN 'returned' ELSE 'approved' END AS state,
      NULL::text AS code, NULL::text AS what, GREATEST(sent.n, 1) AS round, NULL::text AS urgency, false AS stopped,
      r."submissionNote" AS note, r."decisionNote" AS reason, COALESCE(sent.at, r."submittedAt") AS "sentAt", r."decidedByName" AS "decidedBy", r."decidedAt",
      r."submittedById" AS "employeeId", NULL::text AS person, r."workOrderId", r."customerId", NULL::text AS customer
    FROM "CloseoutReview" r
    JOIN "WorkOrder" j ON j.id = r."workOrderId" AND (j."recordKind" IS NULL OR r."submittedById" IS NOT NULL)
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS n, max(v."createdAt") AS at FROM "RecordEvent" v
      WHERE v."recordType" = 'WORK_ORDER' AND v."recordId" = r."workOrderId" AND v.action = 'CLOSEOUT_SENT'
    ) sent
    UNION ALL
    SELECT 'ticket', t.id, CASE WHEN t.status IN ('SUBMITTED', 'UNDER_REVIEW', 'ADJUSTED') THEN 'waiting' WHEN t.status = 'RETURNED' THEN 'returned' WHEN t.status = 'CANCELLED' THEN 'denied' ELSE 'approved' END,
      t.code, t."serviceItem", past.version + 1, NULL, false,
      NULL, CASE t.status WHEN 'RETURNED' THEN COALESCE(NULLIF(t."returnNote", ''), (
        SELECT string_agg(concat_ws(': ', one->>'field', one->>'issue'), '; ') FROM jsonb_array_elements(CASE jsonb_typeof(t.corrections) WHEN 'array' THEN t.corrections ELSE '[]' END) one)) WHEN 'APPROVED' THEN NULL WHEN 'CANCELLED' THEN NULL ELSE past."returnNote" END,
      -- The phone writes when it was sent, and again when it was corrected.
      CASE WHEN t."detailPacket"->>'verifiedAt' ~ '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}' THEN (t."detailPacket"->>'verifiedAt')::timestamp ELSE t."createdAt" END,
      CASE t.status WHEN 'RETURNED' THEN t."returnedByName" WHEN 'APPROVED' THEN accepted.by END,
      CASE t.status WHEN 'RETURNED' THEN t."returnedAt" WHEN 'APPROVED' THEN COALESCE(accepted.at, t."updatedAt") ELSE t."updatedAt" END,
      t."employeeId", NULL, t."workOrderId", t."customerId", NULL
    FROM "SalesTicket" t
    LEFT JOIN "WorkOrder" j ON j.id = t."workOrderId"
    LEFT JOIN LATERAL (
      SELECT one->>'detail' AS by, (one->>'when')::timestamp AS at FROM jsonb_array_elements(CASE jsonb_typeof(t."detailPacket"->'auditNotes') WHEN 'array' THEN t."detailPacket"->'auditNotes' ELSE '[]' END) one
      WHERE one->>'title' = 'Accepted for Billing' AND one->>'when' ~ '^\\d{4}-\\d{2}-\\d{2}T' LIMIT 1
    ) accepted ON true
    LEFT JOIN LATERAL (SELECT v.version, v."returnNote" FROM "SalesTicketVersion" v WHERE v."salesTicketId" = t.id ORDER BY v.version DESC LIMIT 1) past ON true
    WHERE t."archivedAt" IS NULL AND t."netsuiteStatus" IS DISTINCT FROM 'PRE_PLATFORM' AND (j."recordKind" IS NULL OR t."detailPacket"->>'verifiedAt' IS NOT NULL)
    UNION ALL
    SELECT CASE WHEN past."returnedAt" IS NULL THEN 'form' ELSE 'correction' END, s.id,
      CASE now.decision WHEN 'APPROVED' THEN 'approved' WHEN 'RETURNED' THEN 'returned' ELSE 'waiting' END,
      s.code, f.title, COALESCE(now.round, past.round + 1, 1), NULL, false,
      s.meta->>'note', CASE WHEN now.id IS NULL THEN past.reason ELSE now.reason END, COALESCE(past."sentAgainAt", s."submittedAt", s."createdAt"), now."decidedByName", now."decidedAt",
      s."submittedById", s."submittedByName", s."workOrderId", j."customerId", s."customerName"
    FROM "SafetyFormSubmission" s
    JOIN "SafetyForm" f ON f.id = s."formId" AND f.code NOT LIKE 'SF-HANDOFF-%'
    LEFT JOIN "WorkOrder" j ON j.id = s."workOrderId"
    LEFT JOIN "FormReview" now ON now."submissionId" = s.id AND now."endedAt" IS NULL
    CROSS JOIN LATERAL (
      SELECT max(v.round) AS round, max(v."decidedAt") FILTER (WHERE v.decision = 'RETURNED') AS "returnedAt",
        max(v."endedAt") FILTER (WHERE v.decision = 'RETURNED') AS "sentAgainAt",
        (array_agg(v.reason ORDER BY v.round DESC) FILTER (WHERE v.decision = 'RETURNED'))[1] AS reason
      FROM "FormReview" v WHERE v."submissionId" = s.id
    ) past
    -- One that needs no approval waits for nobody, until a manager returned it: then somebody looks at the correction.
    WHERE s.status <> 'DRAFT' AND (s."needsApproval" OR past.round IS NOT NULL)
    UNION ALL
    -- Only a step changes a request, so its last change is when it was sent, answered or decided; its last line says why.
    SELECT 'request', a.id, CASE a.status WHEN 'PENDING' THEN 'waiting' WHEN 'NEEDS_INFO' THEN 'returned' WHEN 'DENIED' THEN 'denied' ELSE 'approved' END,
      a.code, COALESCE(f.title, a."formRequested"), NULL, a.urgency::text, jsonb_path_exists(a.history, '$[*].text ? (@ like_regex "^Requested by .* — WORK STOPPED: ")'),
      CASE WHEN starts_with(a.reason, a."reasonShort") THEN a.reason ELSE concat_ws(': ', a."reasonShort", a.reason) END,
      CASE WHEN a.status <> 'PENDING' THEN regexp_replace(CASE jsonb_typeof(a.history) WHEN 'array' THEN a.history->-1->>'text' END, '^(Approved|Denied|More info requested) by [^:]*: ', '') END,
      a."updatedAt", NULLIF(a.reviewer, 'UNASSIGNED'), a."updatedAt",
      a."technicianId", a."technicianName", a."workOrderId", j."customerId", a."customerName"
    FROM "AdditionalFormRequest" a
    LEFT JOIN "WorkOrder" j ON j.id = a."workOrderId"
    LEFT JOIN "SafetyForm" f ON f.id = a."formId"
  ) item
  LEFT JOIN "Employee" e ON e.id = item."employeeId"
  LEFT JOIN "WorkOrder" w ON w.id = item."workOrderId"
  LEFT JOIN "Customer" c ON c.id = item."customerId"
)`;

const matching = (q?: string) =>
  q?.trim() ? Prisma.sql`concat_ws(' ', code, what, person, "jobCode", customer, note, reason, "decidedBy") ILIKE ${`%${q.trim().replace(/[\\%_]/g, '\\$&')}%`}` : Prisma.sql`TRUE`;

@Injectable()
export class ReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly exports: ExportService,
  ) {}

  /** How many there are of each kind in each state; `found`: of those, how many match the search. The menu, the list and the Operations dashboard all count here. */
  counts(q?: string) {
    return this.prisma.$queryRaw<Count[]>`
      SELECT kind, state, count(*)::int AS n, (count(*) FILTER (WHERE ${matching(q)}))::int AS found FROM ${ITEMS} i GROUP BY 1, 2`;
  }

  /** The oldest first, and work that stands still before anything else. What is decided is history: the newest first. */
  private rows({ q, type, state = 'waiting' }: ReviewQueryDto, take: number, skip = 0) {
    const where = Prisma.join([state === 'all' ? Prisma.sql`TRUE` : Prisma.sql`state = ${state}`, matching(q), ...(type ? [Prisma.sql`kind = ${type}`] : [])], ' AND ');
    const order = ['waiting', 'held', 'returned'].includes(state) ? Prisma.sql`stopped DESC, since ASC` : Prisma.sql`since DESC`;
    return this.prisma.$queryRaw<Row[]>`SELECT * FROM ${ITEMS} i WHERE ${where} ORDER BY ${order}, id LIMIT ${take} OFFSET ${skip}`;
  }

  async list({ page: asked, pageSize: size, ...query }: ReviewQueryDto) {
    const { page, pageSize, skip, take } = parsePage(asked, size);
    const { type, state = 'waiting' } = query;
    // The figures above a list of closeouts are about all of them, not about one page.
    const [counts, rows, all] = await Promise.all([this.counts(query.q), this.rows(query, take, skip), type === 'closeout' ? this.rows(query, MOST_CLOSEOUTS) : ([] as Row[])]);
    const packets = await this.packets([...rows, ...all]);
    const sum = (match: (row: Count) => boolean, of: 'n' | 'found' = 'found') => counts.filter(match).reduce((total, row) => total + row[of], 0);
    const is = (row: Count, one: ReviewState) => one === 'all' || row.state === one;
    const miles = all.flatMap((row) => packets.get(row.id)?.miles ?? []);
    return {
      data: {
        ...paginate(rows.map((row) => shown(row, packets.get(row.id)?.flags)), sum((row) => is(row, state) && (!type || row.kind === type)), page, pageSize),
        /** Whatever the filters: the number in the menu, and what the office put aside. */
        waiting: sum((row) => row.state === 'waiting', 'n'),
        held: sum((row) => row.state === 'held', 'n'),
        types: REVIEW_KINDS.map((kind) => ({ value: kind, n: sum((row) => is(row, state) && row.kind === kind) })),
        states: REVIEW_STATES.map((one) => ({ value: one, n: sum((row) => is(row, one) && (!type || row.kind === type)) })),
        /** Only on a list of closeouts: what there is to check on all of them, and how far from the job people clocked in. */
        closeouts: all.length
          ? { flags: all.reduce((total, row) => total + (packets.get(row.id)?.flags.length ?? 0), 0), clockInMiles: miles.length ? Math.round((miles.reduce((a, b) => a + b, 0) / miles.length) * 10) / 10 : null }
          : null,
      },
    };
  }

  /** The list with its filters, whole. */
  async export(query: ReviewQueryDto) {
    // shortcut: the first 5,000 rows, like the other exports; page it when a list gets that long.
    const rows = await this.rows(query, 5000);
    const packets = await this.packets(rows);
    const column = (header: string, value: (row: Row) => string | number | null | undefined) => ({ key: header, header, value });
    const csv = this.exports.toCsv(rows, [
      column('Type', (row) => KIND_WORDS[row.kind]),
      column('Number', (row) => row.code),
      column('What', (row) => row.what),
      column('State', (row) => STATE_WORDS[row.state]),
      column('Round', (row) => row.round),
      column('Urgency', (row) => row.urgency),
      column('Work stopped', (row) => (row.stopped ? 'Yes' : null)),
      column('Technician', (row) => row.person),
      column('Job', (row) => row.jobCode),
      column('Customer', (row) => row.customer),
      column('From the technician', (row) => row.note),
      column('To check', (row) => packets.get(row.id)?.flags.join('; ')),
      column('Reason from the office', (row) => row.reason),
      column('Decided by', (row) => row.decidedBy),
      column('Sent', (row) => row.sentAt.toISOString()),
      column('Decided', (row) => row.decidedAt?.toISOString()),
    ]);
    return { data: { csv, filename: `review-${query.state ?? 'waiting'}.csv` } };
  }

  /** What the checks say about these closeouts: worked out now while one is open, as it was once accepted (closeout-packet). */
  private async packets(rows: Row[]) {
    const ids = [...new Set(rows.filter((row) => row.kind === 'closeout').map((row) => row.id))];
    if (!ids.length) return new Map<string, { flags: string[]; miles: number[] }>();
    const stored = await this.prisma.closeoutReview.findMany({ where: { id: { in: ids } }, include: { workOrder: { select: { code: true, recordKind: true } } } });
    const live = await livePackets(this.prisma, stored.filter(isLive), false);
    return new Map(
      stored.map((row) => {
        const { flags, avgDistanceMi } = live.get(row.id) ?? row;
        return [row.id, { flags: (Array.isArray(flags) ? (flags as FlagItem[]) : []).map((flag) => flag.message), miles: avgDistanceMi == null ? [] : [Number(avgDistanceMi)] }];
      }),
    );
  }
}

/** shortcut: the figures above the list count the first 200 closeouts, as the page before this one did; count them in SQL when more are open at once. */
const MOST_CLOSEOUTS = 200;

const KIND_WORDS: Record<ReviewKind, string> = { form: 'Filed form', correction: 'Corrected form', closeout: 'Closeout', ticket: 'Sales ticket', request: 'Extra form request' };
const STATE_WORDS: Record<State, string> = { waiting: 'Waiting for the office', held: 'On hold', returned: 'With the technician', approved: 'Approved', denied: 'Denied' };

const shown = (row: Row, flags: string[] = []) => ({
  kind: row.kind,
  id: row.id,
  state: row.state,
  code: row.code,
  what: row.what,
  round: row.round,
  urgency: row.urgency,
  workStopped: row.stopped,
  /** What the technician wrote with it. */
  note: row.note,
  /** What the office wrote last; on a form or ticket sent again, why it was returned. */
  reason: row.reason,
  /** What the checks found on a closeout. */
  flags,
  decidedBy: row.decidedBy,
  decidedAt: row.decidedAt?.toISOString() ?? null,
  sentAt: row.sentAt.toISOString(),
  /** Since when it is in this state. */
  since: row.since.toISOString(),
  person: row.person ? { id: row.employeeId, name: row.person } : null,
  job: row.workOrderId && row.jobCode ? { id: row.workOrderId, code: row.jobCode } : null,
  customer: row.customer ? { id: row.customerId, name: row.customer } : null,
});
