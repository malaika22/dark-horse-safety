import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AdditionalFormStatus, FormStage, Prisma } from '@prisma/client';
import { isClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { isAdded, isJobOver } from '../../mobile/form-request-view';
import { employeeNamed, settle, tell, type NoticeText } from '../../mobile/notices';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import { historyOf, isWorkStopped, type HistoryEntry } from './request-history';

type Tx = Prisma.TransactionClient;
type Step = 'FORM_ADDED' | 'DENIED' | 'NEEDS_INFO';

/** Which status each step may start from; anything else is a 409 (a decided request never changes). */
const FROM: Record<Step, AdditionalFormStatus[]> = {
  FORM_ADDED: ['PENDING', 'NEEDS_INFO'],
  DENIED: ['PENDING', 'NEEDS_INFO'],
  NEEDS_INFO: ['PENDING'],
};
const ALREADY: Record<AdditionalFormStatus, string> = {
  PENDING: 'This request just changed. Open it again.',
  NEEDS_INFO: 'The technician was already asked about this request. It waits for the answer.',
  APPROVED: 'This request is already approved.',
  FORM_ADDED: 'This request is already approved.',
  DENIED: 'This request is already denied.',
};

const INCLUDE = {
  workOrder: { select: { id: true, code: true, status: true, archivedAt: true, customer: { select: { id: true, name: true } } } },
  form: { select: { id: true, title: true, code: true, status: true } },
} as const;
type Row = Prisma.AdditionalFormRequestGetPayload<{ include: typeof INCLUDE }>;

/** Oldest first; an entry of an old row without a real time keeps its place at the end. */
export function historyForDisplay(value: Prisma.JsonValue | null) {
  const time = (entry: HistoryEntry) => {
    const at = Date.parse(entry.when);
    return Number.isNaN(at) ? Infinity : at;
  };
  return historyOf(value)
    .map((entry) => ({ at: time(entry), entry }))
    .sort((a, b) => (a.at === b.at ? 0 : a.at - b.at))
    .map(({ at, entry }) => ({ when: at === Infinity ? null : new Date(at).toISOString(), text: entry.text, url: entry.url ?? null }));
}

@Injectable()
export class FormRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  async one(id: string) {
    const row = await this.find(this.prisma, id);
    const customer = row.workOrder?.customer;
    return {
      data: {
        id: row.id,
        code: row.code,
        status: row.status,
        formRequested: row.formRequested,
        /** The form the technician picked, or the one that was added. `live`: published, so it can be added. */
        form: row.form ? { id: row.form.id, title: row.form.title, live: canBeAdded(row.form) } : null,
        urgency: row.urgency,
        workStopped: isWorkStopped(row.history),
        /** When the added form has to be in. Before the decision: what the approval picks when nobody chooses. */
        stage: isAdded(row.status) ? (row.stage ?? FormStage.BEFORE_CLOSEOUT) : stageFor(row),
        reasonShort: row.reasonShort,
        reason: row.reason,
        rule: row.rule,
        reviewer: row.reviewer === 'UNASSIGNED' ? null : row.reviewer,
        technician: { id: row.technicianId, name: row.technicianName },
        job: row.workOrder ? { id: row.workOrder.id, code: row.workOrder.code } : null,
        customer: { id: customer?.id ?? null, name: customer?.name ?? row.customerName },
        location: row.locationLabel === '—' ? null : row.locationLabel,
        sentAt: row.createdAt.toISOString(),
        history: historyForDisplay(row.history),
        /** What can be done now. Without a job, or on a finished one, there is nothing to add a form to. */
        can: {
          approve: !!row.workOrder && !isJobOver(row.workOrder) && FROM.FORM_ADDED.includes(row.status),
          deny: FROM.DENIED.includes(row.status),
          ask: FROM.NEEDS_INFO.includes(row.status),
        },
      },
    };
  }

  /** From then on the job needs that very form (required-forms requiredFormsOf). */
  async approve(id: string, dto: { formId?: string; stage?: FormStage; note?: string }, user: AuthUser) {
    if (!dto.formId) throw new BadRequestException({ code: 'FORM_REQUIRED', message: 'Choose the form to add to the job.' });
    const note = dto.note?.trim();
    return this.step(id, 'FORM_ADDED', user, async (tx, row, by) => {
      if (!row.workOrder) throw new ConflictException({ code: 'NO_JOB', message: 'This request has no job, so there is nothing to add a form to.' });
      if (isJobOver(row.workOrder)) throw new ConflictException({ code: 'JOB_OVER', message: `${row.workOrder.code} is finished, so no form can be added to it. Deny the request, or open the job again first.` });
      const form = await tx.safetyForm.findUnique({ where: { id: dto.formId }, select: { id: true, title: true, code: true, status: true } });
      if (!form || !canBeAdded(form)) throw new BadRequestException({ code: 'FORM_NOT_PUBLISHED', message: 'This form is not published, so technicians can not fill it in. Choose another one.' });
      const stage = dto.stage ?? stageFor(row);
      const first = stage === FormStage.BEFORE_WORK ? `${form.title} was added to your job. Complete it before you continue work` : `${form.title} was added to your job`;
      return {
        data: { formId: form.id, stage },
        text: `Approved by ${by}: ${form.title} added to ${row.workOrder.code}${note ? `. Note: ${note}` : ''}`,
        notice: { type: 'ADDITIONAL_FORM_APPROVED', title: 'Additional form approved', body: `${first}${note ? `: ${note}` : '.'}` },
      };
    });
  }

  async deny(id: string, reason: string | undefined, user: AuthUser) {
    const words = needed(reason, 'Write down a reason.');
    return this.step(id, 'DENIED', user, (_tx, row, by) => ({
      text: `Denied by ${by}: ${words}`,
      notice: { type: 'ADDITIONAL_FORM_DENIED', title: 'Additional form denied', body: `${row.formRequested} was not added: ${words}` },
    }));
  }

  async ask(id: string, message: string | undefined, user: AuthUser) {
    const words = needed(message, 'Write down what you need to know.');
    return this.step(id, 'NEEDS_INFO', user, (_tx, row, by) => ({
      text: `More info requested by ${by}: ${words}`,
      notice: { type: 'ADDITIONAL_FORM_NEEDS_INFO', title: 'More info needed', body: `${row.formRequested}: ${words}`, actionLabel: 'Reply', at: new Date() },
    }));
  }

  private async find(db: Tx | PrismaService, id: string): Promise<Row> {
    const row = await db.additionalFormRequest.findFirst({ where: { OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }] }, include: INCLUDE });
    if (!row) throw new NotFoundException('Request not found');
    return row;
  }

  /** The step, its line in the history and the notice are saved together. Two people at once: the second is judged by what the first one saved. */
  private async step(
    id: string,
    status: Step,
    user: AuthUser,
    work: (tx: Tx, row: Row, by: string) => MadeStep | Promise<MadeStep>,
  ) {
    const found = await this.find(this.prisma, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "AdditionalFormRequest" WHERE id = ${found.id} FOR UPDATE`;
      const row = await this.find(tx, found.id);
      if (!FROM[status].includes(row.status)) throw new ConflictException({ code: 'ALREADY_ACTIONED', message: ALREADY[row.status] });
      const person = await tx.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
      const by = actorLabel(person?.firstName, person?.lastName, user.email);
      const { data, text, notice } = await work(tx, row, by);
      await tx.additionalFormRequest.update({
        where: { id: row.id },
        data: { ...data, status, reviewer: by, history: [...historyOf(row.history), { when: new Date().toISOString(), text }] },
      });
      // A request from before the person was kept has only the name.
      const to = row.technicianId ?? (await employeeNamed(tx, row.technicianName));
      if (status !== 'NEEDS_INFO') await settle(tx, [to], [`afr:${row.id}:NEEDS_INFO`]);
      await tell(tx, user.id, [{ to, thread: `afr:${row.id}:${status}`, ...notice, reference: { type: 'ADDITIONAL_FORM_REQUEST', id: row.id } }]);
    });
    return this.one(found.id);
  }
}

type MadeStep = { data?: { formId: string; stage: FormStage }; text: string; notice: Omit<NoticeText, 'thread' | 'reference'> };

/** Published, so it is on the phones. The forms behind the client's own records never are. */
const canBeAdded = (form: { status: string; code: string }) => form.status === 'ACTIVE' && !isClientRecord('FORM', { formCode: form.code });

/** Work that stands still waits for the form, so it comes first there. */
const stageFor = (row: Row) => (isWorkStopped(row.history) ? FormStage.BEFORE_WORK : FormStage.BEFORE_CLOSEOUT);

function needed(text: string | undefined, message: string) {
  const words = text?.trim();
  if (!words) throw new BadRequestException({ code: 'REASON_REQUIRED', message });
  return words;
}
