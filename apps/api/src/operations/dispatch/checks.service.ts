import { ConflictException, Injectable, Module, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NOT_CLIENT } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsModule } from '../../common/record-events.module';
import { RecordEventsService } from '../../common/services/record-events.service';
import { yardYmd } from '../../common/utils/yard-time.util';
import { dispatchRefusal } from '../../crm/work-orders/job-flow';
import { poState, type PoJob } from '../../crm/work-orders/job-po';
import { ReadinessModule } from '../../fleet/readiness/readiness.module';
import { ReadinessService } from '../../fleet/readiness/readiness.service';
import { requiredFormsOf } from '../../forms/required-forms';
import { truckKey } from '../../fleet/trucks/trucks.snapshot';
import { PrismaService } from '../../prisma/prisma.service';
import { CheckSettingsController, CheckSettingsService } from './check-settings.controller';
import { atLevels, levelsFrom } from './check-levels';
import { blocksOf, byOutcome, checkId, jobChecks, noTruck, onTimeOff, otherJobs, personChecks, personName, sentences, type CertificateFact, type Check, type OtherJobFact, type PersonFacts } from './checks';
import { spanOf, type JobDates, type Span } from './job-hours';

/** One choice to check. */
export type Asked = {
  /** Null: a job that is still being written on the create form. */
  job: { id: string | null; code?: string } & PoJob & JobDates;
  employeeId?: string | null;
  /** The yard day, "YYYY-MM-DD". Null while none is picked: then nothing about the person can be checked. */
  day: string | null;
  /** In yard time; the job says on which day it ends. */
  startTime?: string | null;
  endTime?: string | null;
  truck?: string | null;
  /** The assignment that is moved or posted: it never counts as another job, and its overrides stand. */
  assignmentId?: string | null;
};

/** What a check needs to know of a saved job. */
export const JOB_FACTS = {
  id: true, code: true, status: true, recordKind: true, poRequired: true, poNumber: true, poRequestedAt: true, poReceivedAt: true,
  serviceDate: true, serviceEndDate: true, scheduledStart: true, scheduledEnd: true,
  customer: { select: { requiresPo: true } },
  quote: { select: { hasPo: true, poNumber: true } },
} satisfies Prisma.WorkOrderSelect;

type Db = PrismaService | Prisma.TransactionClient;

/** An assignment that takes up the person's hours. A declined one does not, nor does an old one saved with a conflict: it was never sent. */
const TAKES_HOURS = ['TO_DISPATCH', 'POSTED', 'ACCEPTED', 'NO_RESPONSE'] as const;
/** The jobs still to be worked, as dispatchRefusal() has them. */
const TO_BE_WORKED = ['DRAFT', 'PENDING', 'OPEN', 'IN_PROGRESS'] as const;

const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
const ymd = (date: Date | null) => date && date.toISOString().slice(0, 10);

/** The hours asked for. Only where there is a person and a day to put them on. */
const spanAsked = (one: Asked): Span | null => (one.employeeId && one.day ? spanOf({ day: one.day, startTime: one.startTime, endTime: one.endTime, job: one.job }) : null);
/** Not this job itself, nor the assignment that is moved. */
const others = (jobs: OtherJobFact[] = [], one: Asked) => jobs.filter((job) => job.workOrderId !== one.job.id && job.assignmentId !== one.assignmentId);

/**
 * The checks before somebody is put on a job, moved, posted, or a held job goes on. Every caller asks here, so the
 * calendar, the create form and posting can't give different answers. The rules are in checks.ts; this reads for them.
 */
@Injectable()
export class DispatchChecks {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
    private readonly readiness: ReadinessService,
  ) {}

  /** The checks of each choice, what stops first. One batched read, however many choices there are. */
  async check(asked: Asked[]): Promise<Check[][]> {
    if (!asked.length) return [];
    const [levels, people, trucks, forms] = await Promise.all([
      this.levels(this.prisma),
      this.people(asked),
      this.readiness.trucks(asked.map((one) => one.truck)),
      requiredFormsOf(this.prisma, asked.flatMap((one) => one.job.id ?? [])),
    ]);
    return asked.map((one) => {
      const person = one.employeeId && one.day ? people.get(one.employeeId) : undefined;
      const truck = truckKey(one.truck);
      const checks = [
        ...(person ? personChecks({ ...person, otherJobs: others(person.otherJobs, one) }, one.day!, spanAsked(one)!) : []),
        ...(truck ? trucks.get(truck)!.checks : [noTruck]),
        ...jobChecks({ id: one.job.id, po: poState(one.job), beforeWork: forms.get(one.job.id ?? '')?.filter((form) => form.stage === 'BEFORE_WORK') ?? null }),
      ];
      return byOutcome(atLevels(checks, levels));
    });
  }

  private async levels(db: Db) {
    const row = await db.globalDefaults.findUnique({ where: { id: 'default' }, select: { dispatchChecks: true } });
    return levelsFrom(row?.dispatchChecks);
  }

  /**
   * Call in the transaction that puts people on a job, before anything about them is saved. It locks each person, so of
   * two managers at once the second waits here and then sees what the first one saved: hours that overlap by now, and
   * were not in what was `seen` before, refuse it. The job is locked first, as every step of a job does.
   */
  async lockPeople(tx: Prisma.TransactionClient, asked: Asked[], seen: Check[][]) {
    const people = [...new Set(asked.flatMap((one) => (one.day && one.employeeId ? one.employeeId : [])))];
    if (!people.length) return;
    const jobs = [...new Set(asked.flatMap((one) => one.job.id ?? []))];
    if (jobs.length) await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id IN (${Prisma.join(jobs)}) ORDER BY id FOR UPDATE`;
    const rows = await tx.$queryRaw<Array<{ id: string; firstName: string; lastName: string }>>`
      SELECT id, "firstName", "lastName" FROM "Employee" WHERE id IN (${Prisma.join(people)}) ORDER BY id FOR NO KEY UPDATE`;
    const levels = await this.levels(tx);
    const jobsOf = await this.otherJobs(asked, tx);
    const now = asked.map((one) => {
      const person = rows.find((row) => row.id === one.employeeId);
      if (!person || !one.day) return [];
      return atLevels(otherJobs({ id: person.id, name: personName(person.firstName, person.lastName), otherJobs: others(jobsOf.get(person.id), one) }, spanAsked(one)!), levels);
    });
    const known = new Set(seen.flat().map(checkId));
    const fresh = (await this.withoutOverridden(asked, now, tx)).flat().filter((check) => !known.has(checkId(check)));
    if (blocksOf(fresh).length) throw blockedBy(fresh);
  }

  /** The checks of saved assignments, without what a manager already overrode for that day. */
  async standing(asked: Asked[]): Promise<Check[][]> {
    return this.withoutOverridden(asked, await this.check(asked), this.prisma);
  }

  private async withoutOverridden(asked: Asked[], checks: Check[][], db: Db): Promise<Check[][]> {
    const blocked = asked.filter((one, index) => one.assignmentId && blocksOf(checks[index]).length);
    if (!blocked.length) return checks;
    const pairs = checks.flat().filter((check) => check.key === 'OTHER_JOB' && check.outcome === 'BLOCK').map((check) => check.ref);
    const otherRows = pairs.length ? await db.dispatchAssignment.findMany({ where: { id: { in: pairs } }, select: { id: true, workOrderId: true, scheduledDate: true } }) : [];
    const events = await db.recordEvent.findMany({
      where: {
        recordType: 'WORK_ORDER',
        action: 'OVERRIDE',
        recordId: { in: [...blocked.flatMap((one) => one.job.id ?? []), ...otherRows.map((row) => row.workOrderId)] },
      },
      select: { new: true },
    });
    const passed = new Map<string, string>();
    for (const event of events) {
      const { assignmentId, day, blocks } = (event.new ?? {}) as { assignmentId?: string; day?: string; blocks?: unknown };
      if (!assignmentId || !blocks) continue;
      const key = `${assignmentId} ${day}`;
      passed.set(key, `${passed.get(key) ?? ''} ${JSON.stringify(blocks)}`);
    }
    const dayOf = (assignmentId: string) => ymd(otherRows.find((row) => row.id === assignmentId)?.scheduledDate ?? null);
    const has = (assignmentId: string, day: string | null, id: string) => passed.get(`${assignmentId} ${day}`)?.includes(id) ?? false;
    return checks.map((list, index) => {
      const { assignmentId, day } = asked[index];
      if (!assignmentId) return list;
      return list.filter(
        (check) =>
          check.outcome !== 'BLOCK' ||
          check.final ||
          // Two jobs in each other's way: letting either one through, on its own day, settles it for both.
          !(has(assignmentId, day, checkId(check)) || (check.key === 'OTHER_JOB' && has(check.ref, dayOf(check.ref), checkId({ key: 'OTHER_JOB', ref: assignmentId })))),
      );
    });
  }

  /**
   * Refuses with 409 DISPATCH_BLOCKED when a check blocks, unless the manager wrote why it goes ahead. Gives back what
   * was overridden for each choice; the caller saves that with noteOverride, in the transaction of the change.
   */
  async allow(asked: Asked[], overrideReason?: string, only: (check: Check) => boolean = () => true): Promise<Check[][]> {
    const checks = (await this.check(asked)).map((list) => list.filter(only));
    return this.refuse(checks, overrideReason);
  }

  refuse(checks: Check[][], overrideReason?: string): Check[][] {
    const blocks = checks.map(blocksOf);
    const stopped = overrideReason?.trim() ? blocks.flat().some((check) => check.final) : blocks.flat().length > 0;
    if (stopped) throw blockedBy(checks.flat());
    return blocks;
  }

  /** The columns of an assignment that goes ahead against a block; the ones that take an old override off when none is left. */
  overrideColumns(blocks: Check[], reason: string | undefined, by: string) {
    return blocks.length ? { overrideReason: reason!.trim(), overrideByName: by, overriddenAt: new Date() } : { overrideReason: null, overrideByName: null, overriddenAt: null };
  }

  /**
   * The line in the job's history: who let what through, and why. Posting and releasing read `blocks` back, and the
   * Override Log is these lines. The person and the truck each get a line of their own, with only what was about them.
   */
  async noteOverride(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    row: { id: string; workOrderId: string; status: string; scheduledDate: Date; technician: string | null; employeeId: string | null; truckName: string | null },
    blocks: Check[],
    reason: string | undefined,
    was?: { dispatchStatus: string; conflict: string | null },
  ) {
    if (!blocks.length && !was) return;
    await this.events.record(tx, {
      type: 'WORK_ORDER',
      id: row.workOrderId,
      action: 'OVERRIDE',
      old: { dispatchStatus: was?.dispatchStatus ?? null, conflict: was?.conflict ?? (sentences(blocks) || null) },
      new: {
        dispatchStatus: row.status,
        conflict: null,
        assignmentId: row.id,
        technician: row.technician,
        employeeId: row.employeeId,
        day: ymd(row.scheduledDate),
        ...(blocks.length ? { blocks: blocks.map(checkId) } : {}),
      },
      reason: reason?.trim(),
      user,
    });
    const about = [
      { type: 'EMPLOYEE' as const, id: row.employeeId, passed: blocks.filter((check) => check.about === 'PERSON') },
      { type: 'TRUCK' as const, id: truckKey(row.truckName), passed: blocks.filter((check) => check.about === 'TRUCK') },
    ].filter(({ id, passed }) => id && passed.length);
    if (!about.length) return;
    const { code } = await tx.workOrder.findUniqueOrThrow({ where: { id: row.workOrderId }, select: { code: true } });
    for (const { type, id, passed } of about) {
      await this.events.record(tx, { type, id: id!, action: 'OVERRIDE', old: { conflict: sentences(passed) }, new: { job: code, jobId: row.workOrderId, day: ymd(row.scheduledDate) }, reason: reason?.trim(), user });
    }
  }

  /** For the dialogs: why this job takes nobody (held, finished, the client's), or the checks of one choice. */
  async preview(asked: { workOrderId?: string; customerId?: string; poRequired?: boolean; poNumber?: string; endDate?: string | null } & Omit<Asked, 'job'>) {
    const job = asked.workOrderId ? await this.prisma.workOrder.findUnique({ where: { id: asked.workOrderId }, select: JOB_FACTS }) : null;
    if (asked.workOrderId && !job) throw new NotFoundException('Work order not found');
    const refusal = job ? dispatchRefusal(job) : null;
    if (refusal) return { data: { refusal, checks: [] as Check[] } };
    const customer = !job && asked.customerId ? await this.prisma.customer.findUnique({ where: { id: asked.customerId }, select: { requiresPo: true } }) : null;
    const written = { id: null, recordKind: null, poRequired: asked.poRequired ?? null, poNumber: asked.poNumber ?? null, poRequestedAt: null, poReceivedAt: null, customer: customer ?? { requiresPo: false }, quote: null, serviceDate: asked.day ? dateOf(asked.day) : null, serviceEndDate: asked.endDate ? dateOf(asked.endDate) : null };
    // Times left out: the assignment's own, or the job's, as they are saved.
    const saved = asked.assignmentId ? await this.prisma.dispatchAssignment.findUnique({ where: { id: asked.assignmentId }, select: { startTime: true, endTime: true } }) : null;
    const startTime = asked.startTime || saved?.startTime || job?.scheduledStart;
    const endTime = asked.endTime || saved?.endTime || job?.scheduledEnd;
    const [checks] = await this.check([{ ...asked, startTime, endTime, job: job ?? written }]);
    return { data: { refusal: null, checks } };
  }

  /** Trainings with an end date or marked expired; and, where one has run out, the later ones of that name without a date. */
  private async trainings(who: Pick<Prisma.TrainingRecordWhereInput, 'employeeId'>, lastDay: string) {
    const base = { ...who, verification: { not: 'REJECTED' } } satisfies Prisma.TrainingRecordWhereInput;
    const select = { id: true, employeeId: true, topic: true, completedAt: true, expiryAt: true, status: true } as const;
    const rows = await this.prisma.trainingRecord.findMany({
      where: { ...base, OR: [{ status: 'EXPIRED' }, { status: { in: ['CURRENT', 'COMPLETE'] }, expiryAt: { not: null } }] },
      select,
    });
    const over = rows.filter((row) => (row.expiryAt ? ymd(row.expiryAt)! < lastDay : true));
    if (!over.length) return rows;
    const renewed = await this.prisma.trainingRecord.findMany({
      where: { ...base, topic: { in: [...new Set(over.map((row) => row.topic))] }, status: { in: ['CURRENT', 'COMPLETE'] }, expiryAt: null },
      select,
    });
    return [...rows, ...renewed];
  }

  /** What the rules need to know of the people asked about, on the days asked about. */
  private async people(asked: Asked[]) {
    const ids = [...new Set(asked.flatMap((one) => (one.day && one.employeeId ? one.employeeId : [])))];
    const days = [...new Set(asked.flatMap((one) => one.day ?? []))].sort();
    const found = new Map<string, PersonFacts>();
    if (!ids.length) return found;
    const employeeId = { in: ids };
    const [employees, away, records, cards, jobs] = await Promise.all([
      this.prisma.employee.findMany({
        where: { id: employeeId },
        select: { id: true, firstName: true, lastName: true, archivedAt: true, terminatedAt: true, status: true, onLeave: true, certificationHeld: true, certExpiryDate: true },
      }),
      this.prisma.timeOffRequest.findMany({
        where: { employeeId, status: 'APPROVED', startDate: { lte: dateOf(days[days.length - 1]) }, endDate: { gte: dateOf(days[0]) } },
        select: { id: true, employeeId: true, startDate: true, endDate: true },
      }),
      this.trainings({ employeeId }, days[days.length - 1]),
      this.prisma.trainingCertificate.findMany({
        where: { employeeId, verification: { not: 'REJECTED' }, expiryAt: { not: null } },
        select: { id: true, employeeId: true, label: true, createdAt: true, expiryAt: true },
      }),
      this.otherJobs(asked, this.prisma),
    ]);
    for (const person of employees) {
      const certificates: CertificateFact[] = [
        ...records.filter((row) => row.employeeId === person.id).map((row) => ({ id: row.id, label: row.topic, given: ymd(row.completedAt), expires: ymd(row.expiryAt), expired: row.status === 'EXPIRED' })),
        ...cards.filter((row) => row.employeeId === person.id).map((row) => ({ id: row.id, label: row.label, given: ymd(row.createdAt), expires: ymd(row.expiryAt), expired: false })),
      ];
      if (person.certExpiryDate) certificates.push({ id: person.id, label: person.certificationHeld?.trim() || 'Certification', given: null, expires: yardYmd(person.certExpiryDate), expired: false });
      found.set(person.id, {
        id: person.id,
        name: personName(person.firstName, person.lastName),
        // Hired back: active again, the old end date may still be there.
        gone: Boolean(person.archivedAt) || (Boolean(person.terminatedAt) && person.status !== 'ACTIVE'),
        // Somebody on leave is saved as offline too; that is the time off check's to say.
        active: person.status === 'ACTIVE' || person.onLeave,
        onLeave: person.onLeave,
        timeOff: away.filter((time) => time.employeeId === person.id && days.some((day) => onTimeOff(time, day))),
        certificates,
        otherJobs: jobs.get(person.id) ?? [],
      });
    }
    return found;
  }

  /** Every live job of the people asked about that can touch the hours asked for, by person. */
  private async otherJobs(asked: Asked[], db: Db): Promise<Map<string, OtherJobFact[]>> {
    const spans = asked.flatMap((one) => spanAsked(one) ?? []);
    const from = new Date(Math.min(...spans.map((span) => Date.parse(span.from))) - 86_400_000);
    const to = new Date(Math.max(...spans.map((span) => Date.parse(span.to))));
    const rows = await db.dispatchAssignment.findMany({
      where: {
        employeeId: { in: [...new Set(asked.flatMap((one) => one.employeeId ?? []))] },
        status: { in: [...TAKES_HOURS] },
        workOrder: { ...NOT_CLIENT.JOB, status: { in: [...TO_BE_WORKED] } },
        scheduledDate: { lte: to },
        // One from the day before can run past midnight; one over several days can start long before.
        OR: [{ scheduledDate: { gte: from } }, { workOrder: { serviceEndDate: { not: null } } }, { workOrder: { scheduledEnd: { not: null } } }],
      },
      orderBy: [{ scheduledDate: 'asc' }, { startTime: 'asc' }, { id: 'asc' }],
      select: {
        id: true, employeeId: true, workOrderId: true, scheduledDate: true, startTime: true, endTime: true,
        workOrder: { select: { code: true, serviceDate: true, serviceEndDate: true, scheduledStart: true, scheduledEnd: true } },
      },
    });
    const found = new Map<string, OtherJobFact[]>();
    for (const row of rows) {
      const span = spanOf({ day: ymd(row.scheduledDate)!, startTime: row.startTime, endTime: row.endTime, job: row.workOrder });
      found.set(row.employeeId!, [...(found.get(row.employeeId!) ?? []), { assignmentId: row.id, workOrderId: row.workOrderId, code: row.workOrder.code, span }]);
    }
    return found;
  }
}

/** 409: what stops it in one sentence each, and every check for the dialog to show. */
export function blockedBy(checks: Check[]) {
  const once = [...new Map(checks.map((check) => [checkId(check), check])).values()];
  return new ConflictException({ code: 'DISPATCH_BLOCKED', message: sentences(blocksOf(once)), details: { checks: byOutcome(once) } });
}

@Module({ imports: [RecordEventsModule, ReadinessModule], controllers: [CheckSettingsController], providers: [DispatchChecks, CheckSettingsService], exports: [DispatchChecks] })
export class DispatchChecksModule {}
