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
import { blocksOf, byOutcome, checkId, jobChecks, noTruck, onTimeOff, personChecks, personName, sentences, type CertificateFact, type Check, type PersonFacts } from './checks';

/** One choice to check. */
export type Asked = {
  /** Null: a job that is still being written on the create form. */
  job: { id: string | null; code?: string } & PoJob;
  employeeId?: string | null;
  /** The yard day, "YYYY-MM-DD". Null while none is picked: then nothing about the person can be checked. */
  day: string | null;
  startTime?: string | null;
  endTime?: string | null;
  truck?: string | null;
  /** The assignment that is moved or posted: it never counts as another job, and its overrides stand. */
  assignmentId?: string | null;
};

/** What a check needs to know of a saved job. */
export const JOB_FACTS = {
  id: true, code: true, status: true, recordKind: true, poRequired: true, poNumber: true, poRequestedAt: true, poReceivedAt: true,
  customer: { select: { requiresPo: true } },
  quote: { select: { hasPo: true, poNumber: true } },
} satisfies Prisma.WorkOrderSelect;

/** An assignment that takes up the person's day. A declined one does not, nor does an old one saved with a conflict: it was never sent. */
const TAKES_THE_DAY = ['TO_DISPATCH', 'POSTED', 'ACCEPTED', 'NO_RESPONSE'] as const;
/** The jobs still to be worked, as dispatchRefusal() has them. */
const TO_BE_WORKED = ['DRAFT', 'PENDING', 'OPEN', 'IN_PROGRESS'] as const;

const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
const ymd = (date: Date | null) => date && date.toISOString().slice(0, 10);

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
    const [people, trucks, forms] = await Promise.all([
      this.people(asked),
      this.readiness.trucks(asked.map((one) => one.truck)),
      requiredFormsOf(this.prisma, asked.flatMap((one) => one.job.id ?? [])),
    ]);
    return asked.map((one) => {
      const person = one.employeeId && one.day ? people.get(one.employeeId) : undefined;
      const facts = person && {
        ...person,
        otherJobs: person.assignments.filter((row) => row.day === one.day && row.workOrderId !== one.job.id && row.assignmentId !== one.assignmentId),
      };
      const truck = truckKey(one.truck);
      return byOutcome([
        ...(facts ? personChecks(facts, one.day!) : []),
        ...(truck ? trucks.get(truck)!.checks : [noTruck]),
        ...jobChecks({ id: one.job.id, po: poState(one.job), beforeWork: forms.get(one.job.id ?? '')?.filter((form) => form.stage === 'BEFORE_WORK') ?? null }),
      ]);
    });
  }

  /** The checks of saved assignments, without what a manager already overrode for that day. */
  async standing(asked: Asked[]): Promise<Check[][]> {
    const checks = await this.check(asked);
    const blocked = asked.filter((one, index) => one.assignmentId && blocksOf(checks[index]).length);
    if (!blocked.length) return checks;
    const others = checks.flat().filter((check) => check.key === 'OTHER_JOB' && check.outcome === 'BLOCK').map((check) => check.ref);
    const events = await this.prisma.recordEvent.findMany({
      where: {
        recordType: 'WORK_ORDER',
        action: 'OVERRIDE',
        recordId: { in: [...blocked.flatMap((one) => one.job.id ?? []), ...(await this.jobsOf(others))] },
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
    const has = (assignmentId: string, day: string | null, id: string) => passed.get(`${assignmentId} ${day}`)?.includes(id) ?? false;
    return checks.map((list, index) => {
      const { assignmentId, day } = asked[index];
      if (!assignmentId) return list;
      return list.filter(
        (check) =>
          check.outcome !== 'BLOCK' ||
          !(has(assignmentId, day, checkId(check)) || (check.key === 'OTHER_JOB' && has(check.ref, day, checkId({ key: 'OTHER_JOB', ref: assignmentId })))),
      );
    });
  }

  private async jobsOf(assignmentIds: string[]) {
    if (!assignmentIds.length) return [];
    const rows = await this.prisma.dispatchAssignment.findMany({ where: { id: { in: assignmentIds } }, select: { workOrderId: true } });
    return rows.map((row) => row.workOrderId);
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
    if (blocks.some((list) => list.length) && !overrideReason?.trim()) throw blockedBy(checks.flat());
    return blocks;
  }

  /** The columns of an assignment that goes ahead against a block; the ones that take an old override off when none is left. */
  overrideColumns(blocks: Check[], reason: string | undefined, by: string) {
    return blocks.length ? { overrideReason: reason!.trim(), overrideByName: by, overriddenAt: new Date() } : { overrideReason: null, overrideByName: null, overriddenAt: null };
  }

  /** The line in the job's history: who let what through, and why. Posting and releasing read `blocks` back. */
  async noteOverride(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    row: { id: string; workOrderId: string; status: string; scheduledDate: Date; technician: string | null },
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
        day: ymd(row.scheduledDate),
        ...(blocks.length ? { blocks: blocks.map(checkId) } : {}),
      },
      reason: reason?.trim(),
      user,
    });
  }

  /** For the dialogs: why this job takes nobody (held, finished, the client's), or the checks of one choice. */
  async preview(asked: { workOrderId?: string; customerId?: string; poRequired?: boolean; poNumber?: string } & Omit<Asked, 'job'>) {
    const job = asked.workOrderId ? await this.prisma.workOrder.findUnique({ where: { id: asked.workOrderId }, select: JOB_FACTS }) : null;
    if (asked.workOrderId && !job) throw new NotFoundException('Work order not found');
    const refusal = job ? dispatchRefusal(job) : null;
    if (refusal) return { data: { refusal, checks: [] as Check[] } };
    const customer = !job && asked.customerId ? await this.prisma.customer.findUnique({ where: { id: asked.customerId }, select: { requiresPo: true } }) : null;
    const written = { id: null, recordKind: null, poRequired: asked.poRequired ?? null, poNumber: asked.poNumber ?? null, poRequestedAt: null, poReceivedAt: null, customer: customer ?? { requiresPo: false }, quote: null };
    const [checks] = await this.check([{ ...asked, job: job ?? written }]);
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
    const found = new Map<string, Omit<PersonFacts, 'otherJobs'> & { assignments: Array<PersonFacts['otherJobs'][number] & { day: string }> }>();
    if (!ids.length) return found;
    const employeeId = { in: ids };
    const [employees, away, records, cards, assignments] = await Promise.all([
      this.prisma.employee.findMany({
        where: { id: employeeId },
        select: { id: true, firstName: true, lastName: true, archivedAt: true, status: true, onLeave: true, certificationHeld: true, certExpiryDate: true },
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
      this.prisma.dispatchAssignment.findMany({
        where: {
          employeeId,
          scheduledDate: { in: days.map(dateOf) },
          status: { in: [...TAKES_THE_DAY] },
          workOrder: { ...NOT_CLIENT.JOB, status: { in: [...TO_BE_WORKED] } },
        },
        orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
        select: { id: true, employeeId: true, workOrderId: true, scheduledDate: true, startTime: true, endTime: true, workOrder: { select: { code: true } } },
      }),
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
        archived: Boolean(person.archivedAt),
        active: person.status === 'ACTIVE',
        onLeave: person.onLeave,
        timeOff: away.filter((time) => time.employeeId === person.id && days.some((day) => onTimeOff(time, day))),
        certificates,
        assignments: assignments
          .filter((row) => row.employeeId === person.id)
          .map((row) => ({ assignmentId: row.id, workOrderId: row.workOrderId, code: row.workOrder.code, day: ymd(row.scheduledDate)!, startTime: row.startTime, endTime: row.endTime })),
      });
    }
    return found;
  }
}

/** 409: what stops it in one sentence each, and every check for the dialog to show. */
export function blockedBy(checks: Check[]) {
  const once = [...new Map(checks.map((check) => [checkId(check), check])).values()];
  return new ConflictException({ code: 'DISPATCH_BLOCKED', message: sentences(blocksOf(once)), details: { checks: byOutcome(once) } });
}

@Module({ imports: [RecordEventsModule, ReadinessModule], providers: [DispatchChecks], exports: [DispatchChecks] })
export class DispatchChecksModule {}
