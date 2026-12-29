import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { yardDayEnd, yardDayStart, yardTodayYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { checkInPlace } from '../tech-messages/sent';
import { filterWhere, parseDay } from './dispatch.service';
import type { DispatchPositionsQueryDto } from './dto/dispatch.dto';
import { lastPositions, milesBetween, placeOf, type PositionSource } from './positions';

type Name = { firstName: string; lastName: string };
type JobFacts = { id: string; code: string; title: string | null; customer: string; site: string | null; latitude: number | null; longitude: number | null };
type Row = Name & {
  source: PositionSource; personId: string; lat: number | null; lng: number | null; body: string | null;
  at: Date | null; captured: string | null; until: Date | null; received: Date;
  jobId: string | null; code: string | null; title: string | null; customer: string | null; site: string | null; latitude: number | null; longitude: number | null;
};

const utc = (at: Date) => Prisma.sql`${at.toISOString()}::timestamp`;

/**
 * Everything the phone sent with a place from `from` up to `to`, in one read, with the person and the job. Only rows the
 * phone itself wrote: the client's imported rows never have clockInAt, takenById or the form's source MOBILE.
 * Clock-ins of the day before are read too: they say who was on a night shift.
 */
const sentByPhones = (from: Date, to: Date) => {
  const dayBefore = new Date(from.getTime() - 86_400_000);
  const shift = Prisma.sql`t.source <> 'IMPORTED' AND t."archivedAt" IS NULL AND t."clockInAt" IS NOT NULL
    AND ((t."clockInAt" >= ${utc(dayBefore)} AND t."clockInAt" < ${utc(to)}) OR (t."clockOutAt" >= ${utc(from)} AND t."clockOutAt" < ${utc(to)}))`;
  // The phone writes when a form was filled in as text. Days compare as text; the exact time is read afterwards.
  const [firstDay, dayAfter] = [dayBefore, new Date(to.getTime() + 86_400_000)].map((at) => at.toISOString().slice(0, 10));
  return Prisma.sql`
    SELECT sent.*, e."firstName", e."lastName", w.id AS "jobId", w.code, w.title, c.name AS customer, l.name AS site, l.latitude, l.longitude
    FROM (
      SELECT 'CLOCK_IN' AS source, t."employeeId" AS "personId", t."clockInLat" AS lat, t."clockInLng" AS lng, NULL AS body,
        t."clockInAt" AS at, NULL AS captured, t."clockOutAt" AS until, t."createdAt" AS received,
        (SELECT id FROM "WorkOrder" WHERE code = t."workOrderCode") AS "workOrderId"
      FROM "TimeEntry" t WHERE ${shift}
      UNION ALL
      SELECT 'CLOCK_OUT', t."employeeId", t."clockOutLat", t."clockOutLng", NULL, t."clockOutAt", NULL, NULL, t."updatedAt",
        (SELECT id FROM "WorkOrder" WHERE code = t."workOrderCode")
      FROM "TimeEntry" t WHERE t."clockOutAt" IS NOT NULL AND ${shift}
      UNION ALL
      SELECT 'PHOTO', p."takenById", p.lat, p.lng, NULL, p."capturedAt", NULL, NULL, p."createdAt", p."workOrderId"
      FROM "WorkOrderPhoto" p WHERE p."takenById" IS NOT NULL AND p."capturedAt" >= ${utc(from)} AND p."capturedAt" < ${utc(to)}
      UNION ALL
      SELECT 'CHECK_IN', m."employeeId", NULL, NULL, m.body, m."createdAt", NULL, NULL, m."createdAt", NULL
      FROM "SupervisorMessage" m WHERE m.kind = 'ONCALL_CHECKIN' AND m."createdAt" >= ${utc(from)} AND m."createdAt" < ${utc(to)}
      UNION ALL
      SELECT 'FORM', f."submittedById",
        CASE WHEN jsonb_typeof(f.meta->'gps'->'lat') = 'number' THEN (f.meta->'gps'->>'lat')::float8 END,
        CASE WHEN jsonb_typeof(f.meta->'gps'->'lng') = 'number' THEN (f.meta->'gps'->>'lng')::float8 END,
        NULL, NULL, f.meta->>'capturedAt', NULL, f.received, f."workOrderId"
      FROM (
        SELECT s.id, s."submittedById", s."workOrderId", s.meta, s."updatedAt" AS received, NULL::int AS round
        FROM "SafetyFormSubmission" s WHERE s.status <> 'DRAFT' AND s."updatedAt" >= ${utc(from)}
        UNION ALL
        SELECT s.id, s."submittedById", s."workOrderId", r.meta, r."decidedAt", r.round
        FROM "FormReview" r JOIN "SafetyFormSubmission" s ON s.id = r."submissionId" WHERE r."decidedAt" >= ${utc(from)}
      ) f
      WHERE f.meta->>'source' = 'MOBILE' AND f.meta->>'capturedAt' COLLATE "C" >= ${firstDay} AND f.meta->>'capturedAt' COLLATE "C" < ${dayAfter}
        -- A returned form that is sent again without a place keeps the old place with a new time: only the first time is true.
        AND NOT EXISTS (
          SELECT 1 FROM "FormReview" early
          WHERE early."submissionId" = f.id AND (f.round IS NULL OR early.round < f.round) AND early.meta->'gps' = f.meta->'gps'
            AND early.meta->>'capturedAt' <> f.meta->>'capturedAt')
    ) sent
    JOIN "Employee" e ON e.id = sent."personId"
    LEFT JOIN "WorkOrder" w ON w.id = sent."workOrderId"
    LEFT JOIN "Customer" c ON c.id = w."customerId"
    LEFT JOIN "Location" l ON l.id = w."locationId"
    WHERE w."isTest" IS NOT TRUE`;
};

const jobOf = (job: JobFacts) => ({
  id: job.id,
  code: job.code,
  customerName: job.customer,
  siteName: job.site ?? job.title,
  place: placeOf(job.latitude, job.longitude),
});
type Job = ReturnType<typeof jobOf>;

/** Where the technicians of one day were when their phone last sent a place, and the job sites of that day. */
@Injectable()
export class DispatchPositions {
  constructor(private readonly prisma: PrismaService) {}

  async ofDay(query: DispatchPositionsQueryDto) {
    const scheduledDate = parseDay(query.day ?? yardTodayYmd())!;
    const day = scheduledDate.toISOString().slice(0, 10);
    const [from, to] = [yardDayStart(day), new Date(yardDayEnd(day).getTime() + 1)];
    const filters = filterWhere(query);

    const [assignments, rows, homes] = await Promise.all([
      this.prisma.dispatchAssignment.findMany({
        where: { scheduledDate, status: { notIn: ['CANCELLED', 'REASSIGNED'] }, workOrder: { isTest: false }, AND: filters },
        orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
        select: {
          status: true,
          employeeId: true,
          employee: { select: { firstName: true, lastName: true } },
          workOrder: { select: { id: true, code: true, title: true, customer: { select: { name: true } }, location: { select: { name: true, latitude: true, longitude: true } } } },
        },
      }),
      this.prisma.$queryRaw<Row[]>(sentByPhones(from, to)),
      this.prisma.hrGpsFlag.findMany({ where: { eventType: 'CLOCK-IN FROM HOME' }, select: { employeeId: true, clockLat: true, clockLng: true } }),
    ]);

    const jobs = new Map<string, Job & { technicians: string[] }>();
    const people = new Map<string, Name & { jobs: Job[] }>();
    for (const { status, employeeId, employee, workOrder: { customer, location, ...workOrder } } of assignments) {
      const job = jobs.get(workOrder.id) ?? {
        ...jobOf({ ...workOrder, customer: customer.name, site: location?.name ?? null, latitude: location?.latitude ?? null, longitude: location?.longitude ?? null }),
        technicians: [],
      };
      jobs.set(job.id, job);
      if (!employeeId || !employee || status === 'DECLINED' || status === 'PTO') continue;
      const person = people.get(employeeId) ?? { ...employee, jobs: [] };
      people.set(employeeId, person);
      if (person.jobs.some(({ id }) => id === job.id)) continue;
      person.jobs.push(job);
      job.technicians.push(fullName(employee));
    }

    const sent = rows.flatMap((row) => {
      const at = row.at ?? new Date(row.captured ?? '');
      if (Number.isNaN(at.getTime())) return [];
      const { lat, lng } = row.source === 'CHECK_IN' ? checkInPlace(row.body ?? '') : row;
      // A phone clock that runs ahead can't have sent it later than it arrived.
      return [{ row, source: row.source, personId: row.personId, jobId: row.jobId, until: row.until, place: placeOf(lat, lng), at: at < row.received ? at : row.received }];
    });
    const { last, nearHome } = lastPositions(sent, homes.map((flag) => ({ personId: flag.employeeId, place: placeOf(flag.clockLat, flag.clockLng) })), from, to);
    // Also who works that day without being on the board. Under a search or filter only the people of the jobs found, as on the board.
    if (!filters.length) for (const [id, { row }] of last) if (!people.has(id)) people.set(id, { firstName: row.firstName, lastName: row.lastName, jobs: [] });

    const listed = [...people].sort(([, a], [, b]) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
    return {
      data: {
        day,
        technicians: listed.flatMap(([id, person]) => {
          const position = last.get(id);
          if (!position) return [];
          const { source, at, place, row } = position;
          // Sent for no job: measured to the one job this person has that day.
          const job = row.jobId ? jobOf({ ...row, id: row.jobId, code: row.code!, customer: row.customer! }) : person.jobs.length === 1 ? person.jobs[0] : null;
          return [{
            id,
            name: fullName(person),
            source,
            at: at.toISOString(),
            place,
            job: job && { id: job.id, code: job.code, customerName: job.customerName, siteName: job.siteName },
            milesToSite: job?.place ? milesBetween(place, job.place) : null,
          }];
        }),
        withoutPosition: listed.flatMap(([id, person]) =>
          last.has(id) ? [] : [{ id, name: fullName(person), nearHome: nearHome.has(id), jobs: person.jobs.map((job) => ({ id: job.id, code: job.code })) }],
        ),
        jobs: [...jobs.values()],
      },
    };
  }
}

const fullName = ({ firstName, lastName }: Name) => `${firstName} ${lastName}`.trim();
