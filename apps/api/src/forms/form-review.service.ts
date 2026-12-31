import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type FormDecision } from '@prisma/client';
import { assertNotClientRecord } from '../common/client-record';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { RecordEventsService } from '../common/services/record-events.service';
import { JobFlowService, technicianUser } from '../crm/work-orders/job-flow.service';
import { definitionOf } from '../mobile/mobile-form-schema';
import { assignmentOf, settle, tell } from '../mobile/notices';
import { PrismaService } from '../prisma/prisma.service';
import { actorLabel } from '../safety/records/safety-input';
import { reviewOf, tooLate, type ReviewState } from './form-review';

type Tx = Prisma.TransactionClient;
type Ref = { id: string; workOrderId: string | null };

const threadOf = (submissionId: string) => `form:${submissionId}`;

/** The office approves a form filed in the app, or returns it; the technician sends a returned one again. */
@Injectable()
export class FormReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flow: JobFlowService,
    private readonly events: RecordEventsService,
  ) {}

  /** `round`: the round the reviewer has on the screen. Without it only the state is compared. */
  approve(id: string, user: AuthUser, seen: ReviewState = 'WAITING', round?: number, note?: string) {
    return this.decide(id, 'APPROVED', user, seen, round, note?.trim() || null);
  }

  async returnToTechnician(id: string, user: AuthUser, reason?: string, round?: number, sections: string[] = []) {
    if (!reason?.trim()) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Write down a reason.' });
    return this.decide(id, 'RETURNED', user, 'WAITING', round, reason.trim(), [...new Set(sections)]);
  }

  /** `id`: the form's id or its code, as the review page knows it. */
  private async decide(id: string, decision: FormDecision, user: AuthUser, seen: ReviewState, round?: number, reason: string | null = null, sections: string[] = []) {
    const found = await this.prisma.safetyFormSubmission.findFirst({
      where: { OR: [{ id }, { code: id }] },
      select: { id: true, status: true, workOrderId: true, form: { select: { code: true } } },
    });
    if (!found) throw new NotFoundException('Form not found');
    assertNotClientRecord('FORM', { formCode: found.form.code });
    if (found.status === 'DRAFT') throw new ConflictException({ code: 'INVALID_STATE', message: 'This form is still a draft. The technician has not sent it yet.' });

    return this.flow.run(async (tx) => {
      const form = await this.locked(tx, found);
      const review = reviewOf(form.reviews);
      const late = tooLate(review, seen, round);
      if (late) throw new ConflictException({ code: 'ALREADY_ACTIONED', message: late });
      const blocked = decision === 'RETURNED' ? await whyNotReturnable(tx, form) : null;
      if (blocked) throw new ConflictException(blocked);
      const known = new Set(definitionOf(form.meta, form.form).sections.map((section) => section.key));
      if (sections.some((key) => !known.has(key))) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'This form has no such section.', details: { sections: 'Unknown section' } });

      const by = await tx.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
      const at = new Date();
      if (review.standing) await tx.formReview.update({ where: { id: review.standing.id }, data: { endedAt: at } });
      const saved = await tx.formReview.create({
        data: {
          submissionId: form.id, round: review.round, decision, reason, sections, decidedAt: at,
          decidedById: user.id, decidedByName: actorLabel(by?.firstName, by?.lastName, user.email),
          values: form.values as Prisma.InputJsonValue, meta: (form.meta ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
      await this.note(tx, form, `FORM_${decision}`, user, review.round, reason);

      const about = `${form.form.title}${form.workOrderCode ? ` for ${form.workOrderCode}` : ''}`;
      const text = decision === 'APPROVED'
        ? { type: 'FORM_APPROVED', title: 'Form approved', body: `${about} was approved.${reason ? ` ${reason}` : ''}` }
        : { type: 'FORM_RETURNED', title: 'Form returned', body: `${about} came back: ${reason}`, actionLabel: 'Correct' };
      const reference = {
        type: 'FORM', id: form.id, formId: form.formId, workOrderId: form.workOrderId,
        assignmentId: form.submittedById ? await assignmentOf(tx, form.submittedById, form.workOrderId) : null,
      };
      await settle(tx, [form.submittedById], [threadOf(form.id)]);
      await tell(tx, user.id, [{ to: form.submittedById, thread: threadOf(form.id), at, ...text, reference }]);
      // A returned form was not filed; approved after all, it is.
      if (decision === 'APPROVED' && form.workOrderId) await this.flow.completeIfDone(tx, form.workOrderId, 'FORM_APPROVED', user);
      return { data: { id: form.id, code: form.code, state: decision as ReviewState, round: saved.round, reason, decidedBy: saved.decidedByName, decidedAt: at.toISOString() } };
    });
  }

  /** The corrected answers take the place of the returned ones, which stay with their round. The filing date stays. */
  async sendAgain(ref: Ref, userId: string, data: { values: Prisma.InputJsonValue; meta: Prisma.InputJsonValue }) {
    return this.flow.run(async (tx) => {
      const form = await this.locked(tx, ref);
      const { state, standing } = reviewOf(form.reviews);
      if (state !== 'RETURNED') throw notReturned();
      await tx.formReview.update({ where: { id: standing!.id }, data: { endedAt: new Date(), draft: Prisma.DbNull } });
      await tx.safetyFormSubmission.update({ where: { id: form.id }, data });
      const user = technicianUser(userId);
      const round = standing!.round + 1;
      await this.note(tx, form, 'FORM_SENT_AGAIN', user, round);
      await settle(tx, [form.submittedById], [threadOf(form.id)]);
      if (form.workOrderId) await this.flow.completeIfDone(tx, form.workOrderId, 'FORM_FILED', user);
      return { state: 'WAITING' as const, round, reason: null, decidedAt: null, decidedBy: null };
    });
  }

  /** A correction saved before it is sent, kept with the return it answers. The filed answers stay as they are. */
  async saveCorrection(ref: Ref, draft: { values: Record<string, unknown>; note: string | null; savedAt: string }) {
    return this.flow.run(async (tx) => {
      const { state, standing } = reviewOf((await this.locked(tx, ref)).reviews);
      if (state !== 'RETURNED') throw notReturned();
      await tx.formReview.update({ where: { id: standing!.id }, data: { draft: draft as Prisma.InputJsonValue } });
    });
  }

  /** The job first, as every step that can finish a job does, then the form: whoever comes second sees what the first one saved. */
  private async locked(tx: Tx, { id, workOrderId }: Ref) {
    if (workOrderId) await this.flow.lock(tx, workOrderId);
    await tx.$queryRaw`SELECT id FROM "SafetyFormSubmission" WHERE id = ${id} FOR UPDATE`;
    return tx.safetyFormSubmission.findUniqueOrThrow({
      where: { id },
      include: {
        form: { select: { title: true, definition: true } },
        reviews: { select: { id: true, round: true, decision: true, reason: true, decidedAt: true, decidedByName: true, endedAt: true } },
      },
    });
  }

  /** A line in the job's history, where people look for why it waits; in the form's own when it has no job. */
  private async note(tx: Tx, form: Ref & { form: { title: string } }, action: string, user: AuthUser, round: number, reason?: string | null) {
    await this.events.record(tx, {
      ...(form.workOrderId ? { type: 'WORK_ORDER' as const, id: form.workOrderId } : { type: 'FORM' as const, id: form.id }),
      action, new: { form: form.form.title, round }, reason: reason ?? undefined, user,
    });
  }
}

/** Why a form can't go back to the technician at all, or null. The review bar says it instead of offering the button. */
export async function whyNotReturnable(db: Tx, form: { workOrderId: string | null; submittedById: string | null }) {
  const job = form.workOrderId ? await db.workOrder.findUnique({ where: { id: form.workOrderId }, select: { code: true, status: true } }) : null;
  // Nothing leaves COMPLETE (job-flow), so a finished job can't go back to waiting for a form.
  if (job?.status === 'COMPLETE') return { code: 'JOB_COMPLETE', message: `${job.code} is already complete, so its forms can't be returned.` };
  const technician = form.submittedById
    ? await db.employee.findFirst({ where: { id: form.submittedById, userId: { not: null }, mobileAppAccess: true, archivedAt: null }, select: { id: true } })
    : null;
  return technician ? null : { code: 'NO_TECHNICIAN', message: 'Whoever filed this form has no app access, so there is no one to send it back to.' };
}

export const notReturned = () => new ConflictException({ code: 'INVALID_STATE', message: 'The office is not waiting for a correction of this form.' });
