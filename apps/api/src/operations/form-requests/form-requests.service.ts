import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdditionalFormStatus,
  FormCorrectionStatus,
  Prisma,
} from '@prisma/client';
import { normalizeDefinition } from '../../mobile/mobile-form-schema';
import { employeeNamed, settle, tell } from '../../mobile/notices';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import {
  compareAnswers,
  correctionHistory,
  withCorrectionEvent,
  type CorrectionEvent,
} from './correction-history';

type HistoryEntry = { when: string; text: string; url?: string };

type Resubmission = {
  version: string;
  resubmittedBy: string;
  submitted: string;
  status: string;
};

/** Which status each action may start from; anything else is a 409 (final states never change). */
export const ADDITIONAL_FROM: Record<
  'FORM_ADDED' | 'DENIED' | 'NEEDS_INFO',
  AdditionalFormStatus[]
> = {
  FORM_ADDED: ['PENDING', 'NEEDS_INFO'],
  DENIED: ['PENDING', 'NEEDS_INFO'],
  NEEDS_INFO: ['PENDING'],
};

export const CORRECTION_FROM: Record<
  'APPROVED' | 'REJECTED' | 'NEEDS_INFO',
  FormCorrectionStatus[]
> = {
  APPROVED: ['RESUBMITTED'],
  REJECTED: ['RESUBMITTED'],
  NEEDS_INFO: ['OPEN', 'RESUBMITTED'],
};

const ADDITIONAL_DONE: AdditionalFormStatus[] = [
  'APPROVED',
  'DENIED',
  'FORM_ADDED',
];
const CORRECTION_DONE: FormCorrectionStatus[] = ['APPROVED', 'REJECTED'];
const CORRECTION_ACTIVE: FormCorrectionStatus[] = [
  'OPEN',
  'RESUBMITTED',
  'NEEDS_INFO',
];

function asciiSafe(s: string) {
  return s
    .replace(/\uFFFD/g, '')
    .replace(/[·•]/g, ' - ')
    .replace(/[—–−]/g, '-')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
}

function fmtWhen(d: Date) {
  return d
    .toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'America/Chicago',
    })
    .replace(/,/g, '')
    .toUpperCase();
}

/** Yard (Texas) day; imported date-only values (UTC midnight) keep their UTC day. */
export function fmtDay(d: Date) {
  const dateOnly = d.toISOString().endsWith('T00:00:00.000Z');
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: dateOnly ? 'UTC' : 'America/Chicago',
    })
    .replace(/,/g, '')
    .toUpperCase();
}

/** Age of a request; resolved requests stop counting at their last change. */
export function ageLabel(from: Date, to: Date = new Date()) {
  const ms = Math.max(0, to.getTime() - from.getTime());
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  const days = Math.floor(h / 24);
  if (days >= 1) return `${days} DAY${days === 1 ? '' : 'S'}`;
  if (h >= 1) return `${h}H ${String(m % 60).padStart(2, '0')}M`;
  return `${Math.max(m, 1)}M`;
}

function historyOf(value: Prisma.JsonValue | null): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => x && typeof x === 'object')
    .map((x) => {
      const row = x as Record<string, unknown>;
      return {
        when: String(row.when ?? ''),
        text: String(row.text ?? ''),
        ...(typeof row.url === 'string' && row.url ? { url: row.url } : {}),
      };
    });
}

/**
 * History oldest first, `when` as an ISO instant (the dashboard shows it in yard time) or null.
 * Older dashboard rows stored the literal "NOW"; they have no time and keep their place at the end.
 */
export function historyForDisplay(value: Prisma.JsonValue | null) {
  return historyOf(value)
    .map((h, i) => {
      const t = Date.parse(h.when);
      return {
        i,
        t: Number.isNaN(t) ? null : t,
        text: h.text,
        url: h.url ?? null,
      };
    })
    .sort((a, b) =>
      a.t !== null && b.t !== null
        ? a.t - b.t || a.i - b.i
        : a.t === null && b.t === null
          ? a.i - b.i
          : a.t === null
            ? 1
            : -1,
    )
    .map((h) => ({
      when: h.t === null ? null : new Date(h.t).toISOString(),
      text: h.text,
      url: h.url,
    }));
}

/** The mobile app writes "Requested by <name> — WORK STOPPED: <reason>" when the tech picked HIGH_WORK_STOPPED. */
export function isWorkStopped(value: Prisma.JsonValue | null) {
  return historyOf(value).some((h) =>
    /^Requested by .*? — WORK STOPPED: /.test(h.text),
  );
}

function resubmissionOf(value: Prisma.JsonValue | null): Resubmission | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!row.version) return null;
  const submitted = String(row.submitted ?? '');
  const at = Date.parse(submitted);
  return {
    version: String(row.version),
    resubmittedBy: String(row.resubmittedBy ?? ''),
    submitted: Number.isNaN(at) ? submitted || '—' : fmtWhen(new Date(at)),
    status: String(row.status ?? ''),
  };
}

const HISTORY_LABEL: Record<CorrectionEvent['type'], string> = {
  REQUESTED: 'CORRECTION REQUESTED',
  RESUBMITTED: 'RESUBMITTED BY TECHNICIAN',
  NEEDS_INFO: 'RETURNED FOR CORRECTION',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 'S'}`;

@Injectable()
export class FormRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  private statusLabel(status: string) {
    return status.replace(/_/g, ' ');
  }

  /** The signed-in user as audit fields show people ("R. CRAWFORD"). */
  async actorName(userId: string) {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true },
    });
    return asciiSafe(actorLabel(row?.firstName, row?.lastName, row?.email));
  }

  async listCorrections() {
    const rows = await this.prisma.formCorrectionRequest.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { workOrder: { select: { id: true, code: true } } },
    });
    const items = rows.map((r) => ({
      id: r.id,
      code: r.code,
      workOrderId: r.workOrderId,
      workOrderCode: r.workOrder?.code ?? null,
      customerName: r.customerName,
      formLabel: r.formLabel,
      reasonShort: r.reasonShort,
      reasonAge: ageLabel(
        r.createdAt,
        CORRECTION_DONE.includes(r.status) ? r.updatedAt : undefined,
      ),
      requestedBy: r.requestedBy,
      requestedByStatus: r.requestedByStatus,
      status: r.status,
      statusLabel: this.statusLabel(r.status),
      requestedLabel: fmtDay(r.createdAt),
      originalStatus: r.originalStatus,
      version: r.version,
    }));

    const of = (s: FormCorrectionStatus) => items.filter((i) => i.status === s);
    const openRows = of('OPEN');
    const rejectedRows = of('REJECTED');
    const customers = new Set(openRows.map((i) => i.customerName)).size;
    const woCount = new Set(
      rejectedRows.map((i) => i.workOrderId).filter(Boolean),
    ).size;

    return {
      data: {
        kpis: {
          open: openRows.length,
          openMeta: `ACROSS ${plural(customers, 'CUSTOMER')}`,
          resubmitted: of('RESUBMITTED').length,
          resubmittedMeta: 'AWAITING REVIEW',
          approved: of('APPROVED').length,
          approvedMeta: 'CORRECTED VERSION ACCEPTED',
          rejected: rejectedRows.length,
          rejectedMeta: `ACROSS ${plural(woCount, 'WORK ORDER')}`,
          needsInfo: of('NEEDS_INFO').length,
          needsInfoMeta: 'WAITING ON TECHNICIAN',
        },
        items,
      },
    };
  }

  /** Submitted forms an office user can raise a correction on: by id, or a search. */
  async correctionSources(query: { q?: string; id?: string }) {
    const q = query.q?.trim();
    const ci = (v: string) => ({ contains: v, mode: 'insensitive' as const });
    const rows = await this.prisma.safetyFormSubmission.findMany({
      where: {
        status: { not: 'DRAFT' },
        ...(query.id
          ? { id: query.id }
          : q
            ? {
                OR: [
                  { code: ci(q) },
                  { submissionNumber: ci(q) },
                  { workOrderCode: ci(q) },
                  { formName: ci(q) },
                  { submittedByName: ci(q) },
                  { customerName: ci(q) },
                ],
              }
            : {}),
      },
      orderBy: [
        { submittedAt: { sort: 'desc', nulls: 'last' } },
        { id: 'desc' },
      ],
      take: 20,
      include: { form: { select: { title: true } } },
    });
    return {
      data: {
        items: rows.map((r) => ({
          id: r.id,
          code: r.code,
          label: `${r.submissionNumber ?? r.code} - ${r.formName ?? r.form.title}`,
          workOrderCode: r.workOrderCode,
          customerName: r.customerName,
          submittedBy: r.submittedByName,
          submittedLabel: r.submittedAt ? fmtDay(r.submittedAt) : '—',
        })),
      },
    };
  }

  /** Office raises a correction on a submitted form; the tech sees it in the app (matched by name). */
  async createCorrection(
    dto: { submissionId: string; issue: string; instructions: string },
    actor: string,
    userId: string,
  ) {
    const issue = dto.issue.trim();
    const instructions = dto.instructions.trim();
    if (!issue || !instructions)
      throw new BadRequestException('Issue and instructions are required.');
    const sub = await this.prisma.safetyFormSubmission.findUnique({
      where: { id: dto.submissionId },
      include: { form: { select: { title: true } } },
    });
    if (!sub) throw new NotFoundException('Submitted form not found');
    if (sub.status === 'DRAFT')
      throw new BadRequestException('A draft has not been submitted yet.');
    const tech = sub.submittedByName?.trim();
    if (!tech)
      throw new BadRequestException(
        'This form has no technician on file, so there is no one to send the correction to.',
      );
    const open = await this.prisma.formCorrectionRequest.findFirst({
      where: { submissionId: sub.id, status: { in: CORRECTION_ACTIVE } },
      select: { code: true },
    });
    if (open)
      throw new ConflictException(
        `${open.code} is already open for this form.`,
      );
    const wo = sub.workOrderId
      ? await this.prisma.workOrder.findUnique({
          where: { id: sub.workOrderId },
          select: {
            id: true,
            customer: { select: { name: true } },
            location: { select: { name: true } },
          },
        })
      : null;
    const row = await this.prisma.$transaction(async (tx) => {
      const made = await tx.formCorrectionRequest.create({
        data: {
          code: `FCR-${Date.now().toString(36).toUpperCase()}`,
          formLabel: sub.formName ?? sub.form.title,
          formTitle: sub.submissionNumber ?? sub.code,
          workOrderId: wo?.id ?? null,
          customerName: sub.customerName ?? wo?.customer.name ?? '—',
          locationLabel: sub.locationLabel ?? wo?.location?.name ?? null,
          reasonShort: issue.slice(0, 120),
          requestedBy: actor,
          issueFlagged: issue,
          correctionInstruction: instructions,
          rule: 'Office correction request',
          submittedBy: tech,
          submissionId: sub.id,
        },
      });
      await this.tellCorrection(tx, made, 'REQUESTED', issue, userId);
      return made;
    });
    return { data: { id: row.id, code: row.code } };
  }

  /** Whoever filled in the form is told: by the form's employee, else by the name on the request. */
  private async tellCorrection(
    tx: Prisma.TransactionClient,
    row: {
      id: string;
      formLabel: string;
      submissionId: string | null;
      submittedBy: string;
    },
    status: 'REQUESTED' | 'REJECTED',
    text: string,
    userId: string,
  ) {
    const form = row.submissionId
      ? await tx.safetyFormSubmission.findUnique({
          where: { id: row.submissionId },
          select: { submittedById: true },
        })
      : null;
    await tell(tx, userId, [
      {
        to: form?.submittedById ?? (await employeeNamed(tx, row.submittedBy)),
        at: new Date(),
        body: `${row.formLabel}: ${text}`,
        reference: { type: 'FORM_CORRECTION', id: row.id },
        ...(status === 'REJECTED'
          ? {
              thread: `fcr:${row.id}:REJECTED`,
              type: 'FORM_CORRECTION_REJECTED',
              title: 'Form correction not accepted',
            }
          : {
              thread: `fcr:${row.id}`,
              type: 'FORM_CORRECTION_REQUESTED',
              title: 'Form correction requested',
              actionLabel: 'Correct',
            }),
      },
    ]);
  }

  async getCorrection(id: string) {
    const row = await this.prisma.formCorrectionRequest.findFirst({
      where: {
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
      include: { workOrder: { select: { id: true, code: true } } },
    });
    if (!row) throw new NotFoundException('Form correction not found');

    const [all, source] = await Promise.all([
      this.prisma.formCorrectionRequest.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, code: true, formTitle: true, status: true },
      }),
      row.submissionId
        ? this.prisma.safetyFormSubmission.findUnique({
            where: { id: row.submissionId },
            select: {
              submittedAt: true,
              values: true,
              meta: true,
              form: { select: { definition: true } },
            },
          })
        : null,
    ]);
    const ids = all.map((r) => r.id);
    const index = ids.indexOf(row.id) + 1;
    const woCode = row.workOrder?.code ?? '';

    // Read-only for the reviewer: the technician's own answers, never written from here.
    const original = source
      ? ((source.values ?? {}) as Record<string, unknown>)
      : null;
    // The form as it was filled in, else as it is now.
    const snapshot = (
      source?.meta as {
        definition?: ReturnType<typeof normalizeDefinition>;
      } | null
    )?.definition;
    const sections = Array.isArray(snapshot?.sections)
      ? snapshot.sections
      : normalizeDefinition(source?.form.definition).sections;
    const questions = new Map(
      sections.flatMap((s) =>
        (s.fields ?? []).map((f) => [f.key, f.label] as const),
      ),
    );
    const compared = (corrected: Record<string, unknown>) =>
      compareAnswers(questions, original, corrected);
    const history = correctionHistory(row).map(({ values, ...h }) => ({
      ...h,
      label: HISTORY_LABEL[h.type],
      version: h.version ?? null,
      answers: values ? compared(values) : null,
    }));
    // The latest corrected version next to the original; the original alone until one is sent.
    const answers = history.findLast((h) => h.answers)?.answers ?? compared({});

    return {
      data: {
        id: row.id,
        code: row.code,
        title: 'FORM CORRECTION REQUEST',
        status: row.status,
        statusLabel: this.statusLabel(row.status),
        metaLabel: asciiSafe(
          `REQUESTED ${fmtDay(row.createdAt)} - ${row.requestedBy}${woCode ? ` - WO ${woCode}` : ''}`,
        ),
        index,
        total: ids.length,
        ids,
        requests: all.map((r) => ({
          id: r.id,
          code: r.code,
          label: `${r.code} - ${r.formTitle}`,
          pendingLabel:
            r.status === 'OPEN' || r.status === 'RESUBMITTED'
              ? 'PENDING REVIEW'
              : this.statusLabel(r.status),
        })),
        original: {
          form: row.formLabel,
          formTitle: row.formTitle,
          submittedBy: row.submittedBy,
          // The original form's own date; requests without a linked form have none.
          submitted: source?.submittedAt ? fmtDay(source.submittedAt) : '—',
          lockedLabel: 'LOCKED - READ-ONLY',
        },
        workOrderId: row.workOrder?.id ?? null,
        workOrderCode: woCode,
        version: row.version,
        formDisplay: `${row.formLabel} - ${row.locationLabel ?? row.formTitle}`,
        issueFlagged: row.issueFlagged,
        correction: {
          requestedBy: `${row.requestedBy} - ${fmtDay(row.createdAt)}`,
          instruction: row.correctionInstruction,
        },
        resubmission: resubmissionOf(row.resubmission),
        answers,
        history,
        decision: {
          reviewedBy: row.reviewedBy,
          rejectReason: row.rejectReason,
        },
        allowedActions: {
          approve: CORRECTION_FROM.APPROVED.includes(row.status),
          deny: CORRECTION_FROM.REJECTED.includes(row.status),
          moreInfo: CORRECTION_FROM.NEEDS_INFO.includes(row.status),
        },
        rule: row.rule,
      },
    };
  }

  private async mutateCorrection(
    id: string,
    status: 'APPROVED' | 'REJECTED' | 'NEEDS_INFO',
    actor: string,
    userId: string,
    opts: { reason?: string; issue?: string; instructions?: string } = {},
  ) {
    const row = await this.prisma.formCorrectionRequest.findFirst({
      where: {
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
      include: { workOrder: { select: { code: true } } },
    });
    if (!row) throw new NotFoundException('Form correction not found');

    const reason = opts.reason?.trim();
    const issue = opts.issue?.trim();
    const instructions = opts.instructions?.trim();
    if (status === 'REJECTED' && !reason)
      throw new BadRequestException('A reason is required to reject.');
    if (status === 'NEEDS_INFO' && !instructions)
      throw new BadRequestException(
        'Instructions for the technician are required.',
      );

    // Conditional update: a request that is already decided (or changed meanwhile) is never overwritten.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.formCorrectionRequest.updateMany({
        where: {
          id: row.id,
          status: { in: CORRECTION_FROM[status] },
          updatedAt: row.updatedAt,
        },
        data: {
          status,
          reviewedBy: actor,
          resubmission: withCorrectionEvent(row, {
            type: status,
            by: actor,
            when: new Date().toISOString(),
            note:
              status === 'REJECTED'
                ? reason!
                : [issue, instructions].filter(Boolean).join(' - ') || null,
          }),
          ...(status === 'REJECTED' ? { rejectReason: reason } : {}),
          ...(issue
            ? { issueFlagged: issue, reasonShort: issue.slice(0, 120) }
            : {}),
          ...(instructions ? { correctionInstruction: instructions } : {}),
        },
      });
      if (!count)
        throw new ConflictException(
          CORRECTION_FROM[status].includes(row.status)
            ? 'This correction just changed. Reload it and try again.'
            : `This correction is ${this.statusLabel(row.status)}, so it can't be ${status === 'APPROVED' ? 'approved' : status === 'REJECTED' ? 'rejected' : 'sent back'}.`,
        );
      if (status === 'REJECTED')
        await this.tellCorrection(tx, row, 'REJECTED', reason!, userId);
      if (status === 'NEEDS_INFO')
        await this.tellCorrection(
          tx,
          row,
          'REQUESTED',
          [issue, instructions].filter(Boolean).join(' - '),
          userId,
        );
    });

    const resub = resubmissionOf(row.resubmission);
    const tech = resub?.resubmittedBy || row.submittedBy;
    const woCode = row.workOrder?.code ?? '';
    const label = `${row.formLabel} ${resub?.version ?? row.version}`;
    const detail = await this.getCorrection(row.id);
    const toastTitle =
      status === 'APPROVED'
        ? `${label} CORRECTION APPROVED`
        : status === 'REJECTED'
          ? `${label} CORRECTION REJECTED - REASON SAVED`
          : `CORRECTION REQUESTED - SENT TO ${tech}`;

    return {
      data: {
        ok: true as const,
        id: row.id,
        code: row.code,
        status,
        contextLine: `${label}${woCode ? ` → WO ${woCode}` : ''} → ${tech}`,
        workOrderCode: woCode,
        technicianName: tech,
        formLabel: row.formLabel,
        version: row.version,
        message: toastTitle,
        savedNote: null,
        toastTitle,
        toastSubtitle: null,
        dueBackLabel: null,
        detail: detail.data,
      },
    };
  }

  approveCorrection(id: string, actor: string, userId: string) {
    return this.mutateCorrection(id, 'APPROVED', actor, userId);
  }

  denyCorrection(
    id: string,
    actor: string,
    userId: string,
    dto?: { reason?: string; note?: string },
  ) {
    return this.mutateCorrection(id, 'REJECTED', actor, userId, {
      reason: dto?.reason ?? dto?.note,
    });
  }

  moreInfoCorrection(
    id: string,
    actor: string,
    userId: string,
    dto?: {
      issue?: string;
      instructions?: string;
      message?: string;
      note?: string;
    },
  ) {
    return this.mutateCorrection(id, 'NEEDS_INFO', actor, userId, {
      issue: dto?.issue,
      instructions: dto?.instructions ?? dto?.message ?? dto?.note,
    });
  }

  async listAdditional() {
    const rows = await this.prisma.additionalFormRequest.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { workOrder: { select: { id: true, code: true } } },
    });
    const items = rows.map((r) => ({
      id: r.id,
      code: r.code,
      workOrderId: r.workOrderId,
      workOrderCode: r.workOrder?.code ?? null,
      customerName: r.customerName,
      technicianName: r.technicianName,
      formRequested: r.formRequested,
      reasonShort: r.reasonShort,
      urgency: r.urgency,
      workStopped: isWorkStopped(r.history),
      status: r.status,
      statusLabel: this.statusLabel(r.status),
      ageLabel: ageLabel(
        r.createdAt,
        ADDITIONAL_DONE.includes(r.status) ? r.updatedAt : undefined,
      ),
      reviewer: r.reviewer,
    }));

    const of = (...s: AdditionalFormStatus[]) =>
      items.filter((i) => s.includes(i.status));
    const pendingRows = of('PENDING');
    const deniedRows = of('DENIED');
    const customers = new Set(pendingRows.map((i) => i.customerName)).size;
    const woCount = new Set(
      deniedRows.map((i) => i.workOrderId).filter(Boolean),
    ).size;
    const stopped = items.find((i) => i.workStopped && i.status === 'PENDING');

    return {
      data: {
        kpis: {
          pending: pendingRows.length,
          pendingMeta: `ACROSS ${plural(customers, 'CUSTOMER')}`,
          // Approving adds the form (FORM_ADDED); APPROVED is kept for older rows.
          approved: of('APPROVED', 'FORM_ADDED').length,
          approvedMeta: 'FORM ADDED TO WORK ORDER',
          denied: deniedRows.length,
          deniedMeta: `ACROSS ${plural(woCount, 'WORK ORDER')}`,
          needsInfo: of('NEEDS_INFO').length,
          needsInfoMeta: 'WAITING ON TECHNICIAN',
          formAdded: of('FORM_ADDED').length,
          formAddedMeta: 'ATTACHED TO WORK ORDER',
        },
        alert: stopped
          ? `${stopped.code} - WORK STOPPED - ${stopped.ageLabel} - PENDING ADMIN`
          : null,
        items,
      },
    };
  }

  async getAdditional(id: string) {
    const row = await this.prisma.additionalFormRequest.findFirst({
      where: {
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
      include: { workOrder: { select: { id: true, code: true } } },
    });
    if (!row) throw new NotFoundException('Additional form request not found');

    const all = await this.prisma.additionalFormRequest.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, code: true, formRequested: true, status: true },
    });
    const ids = all.map((r) => r.id);
    const index = ids.indexOf(row.id) + 1;

    return {
      data: {
        id: row.id,
        code: row.code,
        title: 'ADDITIONAL FORM REQUEST',
        status: row.status,
        statusLabel: this.statusLabel(row.status),
        urgency: row.urgency,
        workStopped: isWorkStopped(row.history),
        metaLabel: asciiSafe(`SUBMITTED ${fmtWhen(row.createdAt)}`),
        index,
        total: ids.length,
        ids,
        requests: all.map((r) => ({
          id: r.id,
          code: r.code,
          label: `${r.code} - ${r.formRequested}`,
          pendingLabel:
            r.status === 'PENDING'
              ? 'PENDING REVIEW'
              : this.statusLabel(r.status),
        })),
        details: {
          workOrderId: row.workOrder?.id ?? null,
          workOrder: row.workOrder?.code ?? '—',
          customer: row.customerName,
          location: row.locationLabel,
          technician: row.technicianName,
          formRequested: row.formRequested,
          urgency: row.urgency,
        },
        reviewer: row.reviewer,
        history: historyForDisplay(row.history),
        allowedActions: {
          approve:
            Boolean(row.workOrderId) &&
            ADDITIONAL_FROM.FORM_ADDED.includes(row.status),
          deny: ADDITIONAL_FROM.DENIED.includes(row.status),
          moreInfo: ADDITIONAL_FROM.NEEDS_INFO.includes(row.status),
        },
        reason: row.reason,
        rule: row.rule,
      },
    };
  }

  private async mutateAdditional(
    id: string,
    status: 'FORM_ADDED' | 'DENIED' | 'NEEDS_INFO',
    actor: string,
    userId: string,
    note?: string,
  ) {
    const row = await this.prisma.additionalFormRequest.findFirst({
      where: {
        OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }],
      },
      include: { workOrder: { select: { code: true } } },
    });
    if (!row) throw new NotFoundException('Additional form request not found');

    const text = note?.trim();
    if (status === 'DENIED' && !text)
      throw new BadRequestException('A reason is required to deny.');
    if (status === 'NEEDS_INFO' && !text)
      throw new BadRequestException(
        'A message for the technician is required.',
      );
    const woCode = row.workOrder?.code ?? '';
    if (status === 'FORM_ADDED' && !row.workOrderId)
      throw new ConflictException(
        'This request has no work order, so the form cannot be added to one.',
      );

    const entry: HistoryEntry = {
      when: new Date().toISOString(),
      text:
        status === 'FORM_ADDED'
          ? `Approved by ${actor}: ${row.formRequested} added to WO ${woCode}${text ? `. Note: ${text}` : ''}`
          : status === 'DENIED'
            ? `Denied by ${actor}: ${text}`
            : `More info requested by ${actor}: ${text}`,
    };
    // Appended like the mobile app does, so the stored list stays oldest first.
    const history = [...historyOf(row.history), entry];

    // Conditional update: a decided request is never approved or denied again.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.additionalFormRequest.updateMany({
        where: { id: row.id, status: { in: ADDITIONAL_FROM[status] } },
        data: {
          status,
          reviewer: actor,
          history,
        },
      });
      if (!count)
        throw new ConflictException(
          `This request is ${this.statusLabel(row.status)}, so it can't be ${status === 'FORM_ADDED' ? 'approved' : status === 'DENIED' ? 'denied' : 'sent back'}.`,
        );
      await this.tellAdditional(tx, row, status, text, userId);
    });

    const detail = await this.getAdditional(row.id);
    const toastTitle =
      status === 'FORM_ADDED'
        ? `${row.formRequested} ADDED TO ${woCode}`
        : status === 'DENIED'
          ? 'REQUEST DENIED'
          : `SENT TO ${row.technicianName} - AWAITING RESPONSE`;
    const toastSubtitle =
      status === 'NEEDS_INFO'
        ? ''
        : `${row.technicianName} NOTIFIED IN THE APP`;

    return {
      data: {
        ok: true as const,
        id: row.id,
        code: row.code,
        status,
        contextLine: `${row.formRequested} → ${row.technicianName}`,
        workOrderCode: woCode,
        technicianName: row.technicianName,
        formRequested: row.formRequested,
        message: toastTitle,
        savedNote: null,
        toastTitle,
        toastSubtitle,
        detail: detail.data,
      },
    };
  }

  /** The request keeps only the technician's name, so that is how they are found. */
  private async tellAdditional(
    tx: Prisma.TransactionClient,
    row: { id: string; formRequested: string; technicianName: string },
    status: 'FORM_ADDED' | 'DENIED' | 'NEEDS_INFO',
    text: string | undefined,
    userId: string,
  ) {
    const to = await employeeNamed(tx, row.technicianName);
    const asked = `afr:${row.id}:NEEDS_INFO`;
    const why = text ? `: ${text}` : '.';
    const say = {
      FORM_ADDED: {
        type: 'ADDITIONAL_FORM_APPROVED',
        title: 'Additional form approved',
        body: `${row.formRequested} was added to your job${why}`,
      },
      DENIED: {
        type: 'ADDITIONAL_FORM_DENIED',
        title: 'Additional form denied',
        body: `${row.formRequested} was not added${why}`,
      },
      NEEDS_INFO: {
        type: 'ADDITIONAL_FORM_NEEDS_INFO',
        title: 'More info needed',
        body: `${row.formRequested}${why}`,
        actionLabel: 'Reply',
        at: new Date(),
      },
    }[status];
    if (status !== 'NEEDS_INFO') await settle(tx, [to], [asked]);
    await tell(tx, userId, [
      {
        to,
        thread: `afr:${row.id}:${status}`,
        ...say,
        reference: { type: 'ADDITIONAL_FORM_REQUEST', id: row.id },
      },
    ]);
  }

  approveAdditional(
    id: string,
    actor: string,
    userId: string,
    dto?: { note?: string },
  ) {
    return this.mutateAdditional(id, 'FORM_ADDED', actor, userId, dto?.note);
  }

  denyAdditional(
    id: string,
    actor: string,
    userId: string,
    dto?: { reason?: string; note?: string },
  ) {
    return this.mutateAdditional(
      id,
      'DENIED',
      actor,
      userId,
      dto?.reason ?? dto?.note,
    );
  }

  moreInfoAdditional(
    id: string,
    actor: string,
    userId: string,
    dto?: { message?: string; note?: string },
  ) {
    return this.mutateAdditional(
      id,
      'NEEDS_INFO',
      actor,
      userId,
      dto?.message ?? dto?.note,
    );
  }
}
