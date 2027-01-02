import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, SafetyForm } from '@prisma/client';
import { isManager } from '../auth/guards/admin.guard';
import { isLinkedPhotoUrl, isStoredUploadUrl, linkedWorkOrderPhotos, photosForForm } from '../common/r2-media';
import { PrismaService } from '../prisma/prisma.service';
import { handoffCoverageForWorkOrder, handoffCoversForm, handoffFilingById, woMatchKeys, type HandoffJobFiling } from '../settings/form-handoff.filings';
import { MOBILE_FIELD_TYPES, definitionOf, fileFieldKeys, normalizeDefinition, validateValues, type MobileDefinition } from './mobile-form-schema';
import { AdditionalFormDto, AdditionalFormRespondDto, CorrectionDraftDto, CorrectionResubmitDto, FormResubmitDto, FormSubmitDto, FormsQuery } from './dto/mobile.dto';
import { assertNotClientRecord } from '../common/client-record';
import { JobFlowService, technicianUser } from '../crm/work-orders/job-flow.service';
import { phoneReview, reviewOf, roundsOf, sectionStates, sectionsOf } from '../forms/form-review';
import { readyFormKind } from '../forms/ready-forms';
import { isRequiredForm, requiredFormsOf } from '../forms/required-forms';
import { FormReviewService, notReturned } from '../forms/form-review.service';
import { historyOf } from '../operations/form-requests/request-history';
import { formDescription } from './form-descriptions';
import { REQUEST_PARTS, WAITING, askedBy, isJobOver, requestCard, requestDetail } from './form-request-view';
import { MobileContext, MobileActor, dateOnly } from './mobile-context.service';
import { MobileSettingsLink } from './mobile-settings-link.service';
import { assignmentOf } from './notices';

const full = (e: { firstName: string; lastName: string; displayName: string | null }) => e.displayName ?? `${e.firstName} ${e.lastName}`;

type Snapshot = { definition?: MobileDefinition; formVersion?: string; signatureUrl?: string | null; gps?: unknown };

const isOldUpload = (value: unknown) =>
  typeof value === 'string' && !isLinkedPhotoUrl(value) && !isStoredUploadUrl(value) && (value.startsWith('/uploads') || value.startsWith('http://') || value.startsWith('https://'));

/** Answers for the phone: a file it can't open comes back as null, and its key says that it is kept. */
function answersForPhone(stored: Prisma.JsonValue, fileKeys: Iterable<string>) {
  const values = { ...((stored ?? {}) as Record<string, unknown>) };
  const keptFiles = [...fileKeys].filter((key) => [values[key]].flat().some(isOldUpload));
  for (const key of keptFiles) values[key] = null;
  return { values, keptFiles };
}

/** The number of a correction: the form's own code, and how many times it was sent again. Null on the first round. */
const resubmissionCode = (code: string, round: number) => (round > 1 ? `${code}-R${round - 1}` : null);

/** The office's reasons on the phone's correction screen, which asks for an instruction next to the reason. */
const CORRECT_IT = 'Correct the form and send it again.';
const REVIEWS = { omit: { values: true, meta: true, draft: true } } as const;

@Injectable()
export class MobileFormsService {
  constructor(private readonly ctx: MobileContext, private readonly prisma: PrismaService, private readonly link: MobileSettingsLink, private readonly flow: JobFlowService, private readonly reviews: FormReviewService) {}

  /**
   * The job behind the forms screen: the one asked for, else the one clocked in to, else today's accepted job.
   * Counts cover the job's required forms, and this technician's drafts on it.
   */
  private async activeJob(employeeId: string, workOrderId?: string) {
    const mine = { some: { employeeId } };
    const pick = { id: true, code: true, title: true, location: { select: { name: true } } } as const;
    let wo = workOrderId ? await this.prisma.workOrder.findFirst({ where: { id: workOrderId, dispatchAssignments: mine }, select: pick }) : null;
    if (!workOrderId) {
      const open = await this.prisma.timeEntry.findFirst({
        where: { employeeId, clockOut: null, archivedAt: null, workOrderCode: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { workOrderCode: true },
      });
      wo = open?.workOrderCode ? await this.prisma.workOrder.findUnique({ where: { code: open.workOrderCode }, select: pick }) : null;
      wo ??= (await this.prisma.dispatchAssignment.findFirst({
        where: { employeeId, status: 'ACCEPTED', scheduledDate: dateOnly(new Date()) },
        orderBy: { startTime: 'asc' },
        select: { workOrder: { select: pick } },
      }))?.workOrder ?? null;
    }
    if (!wo) return { activeJob: null, progress: null };
    const [forms, drafts] = await Promise.all([
      this.link.formProgress([wo.id]),
      this.prisma.safetyFormSubmission.count({ where: { workOrderId: wo.id, submittedById: employeeId, status: 'DRAFT' } }),
    ]);
    const counts = forms.get(wo.id);
    return {
      // assignmentId opens the job and its own list of forms (GET /jobs/:id/forms).
      activeJob: { assignmentId: await assignmentOf(this.prisma, employeeId, wo.id), workOrderId: wo.id, workOrderCode: wo.code, title: wo.title, location: wo.location?.name ?? null },
      progress: { required: counts?.required ?? 0, submitted: counts?.submitted ?? 0, drafts },
    };
  }

  /** FM-1 */
  async list(userId: string, q: FormsQuery) {
    const { employee: e } = await this.ctx.actor(userId);
    const tab = q.tab ?? 'REQUIRED';
    const [forms, job] = await Promise.all([
      this.prisma.safetyForm.findMany({ where: { status: 'ACTIVE' }, orderBy: { title: 'asc' } }),
      this.activeJob(e.id, q.workOrderId),
    ]);
    const needle = q.q?.trim().toLowerCase() ?? '';
    const found = (f: { title: string; code: string }) => !needle || f.title.toLowerCase().includes(needle) || f.code.toLowerCase().includes(needle);
    const subs = await this.prisma.safetyFormSubmission.findMany({
      where: { submittedById: e.id, ...(q.workOrderId ? { workOrderId: q.workOrderId } : {}) },
      include: { form: { select: { title: true, code: true } }, reviews: REVIEWS },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const owned = q.workOrderId
      ? await this.prisma.workOrder.findFirst({
          where: { id: q.workOrderId, dispatchAssignments: { some: { employeeId: e.id } } },
          select: { code: true },
        })
      : null;
    const handoff = owned ? await handoffCoverageForWorkOrder(this.prisma, owned.code) : { kinds: [] as string[], filings: [] as HandoffJobFiling[] };
    // A form is required by a job: without one, nothing is.
    const needed = owned && q.workOrderId ? await this.link.requiredForms(q.workOrderId) : [];
    const isReq = (f: (typeof forms)[number]) => needed.some((need) => isRequiredForm(need, f));
    const onThisJob = (workOrderId: string | null) => Boolean(q.workOrderId) && workOrderId === q.workOrderId;
    const doneIds = new Set(subs.filter((s) => s.status !== 'DRAFT' && onThisJob(s.workOrderId)).map((s) => s.formId));
    const draftIds = new Set(subs.filter((s) => s.status === 'DRAFT' && onThisJob(s.workOrderId)).map((s) => s.formId));
    const form = (f: (typeof forms)[number]) => ({ formId: f.id, code: f.code, title: f.title, description: formDescription(f.title), version: f.version, required: isReq(f), stage: needed.find((need) => isRequiredForm(need, f))?.stage ?? null });

    if (tab === 'REQUIRED') {
      const jobs = q.workOrderId ? (owned ? [{ id: q.workOrderId, code: owned.code }] : []) : await this.openJobs(e.id);
      return { data: { ...job, items: (await this.stillToSend(e.id, jobs, forms)).filter(found) } };
    }
    if (tab === 'SUBMITTED' || tab === 'DRAFT') {
      const matches = (s: { code: string; title: string; formCode?: string }) => found(s) || found({ title: s.title, code: s.formCode ?? '' });
      const want = subs.filter((s) => (tab === 'DRAFT' ? s.status === 'DRAFT' : s.status !== 'DRAFT'));
      const mine = want.map((s) => ({ submissionId: s.id, code: s.code, title: s.form.title, formCode: s.form.code as string | undefined, formId: s.formId, status: s.status, workOrderId: s.workOrderId, workOrderCode: s.workOrderCode, submittedAt: s.submittedAt, updatedAt: s.updatedAt, source: 'MOBILE', review: s.status === 'DRAFT' ? null : phoneReview(s.reviews) }));
      const filed = tab === 'SUBMITTED'
        ? handoff.filings
            .filter((row) => !mine.some((item) => item.code === row.code))
            .map((row) => ({
              submissionId: row.id,
              code: row.code,
              title: row.title,
              formCode: undefined as string | undefined,
              formId: forms.find((item) => handoffCoversForm(item.title, [row.kind]) || handoffCoversForm(item.code, [row.kind]))?.id ?? row.kind,
              status: 'SUBMITTED',
              workOrderId: q.workOrderId ?? null,
              workOrderCode: owned?.code ?? row.workOrderCode,
              submittedAt: row.submittedAt,
              updatedAt: row.submittedAt,
              source: 'HANDOFF',
              review: null,
            }))
        : [];
      return { data: { ...job, items: [...mine, ...filed].filter(matches) } };
    }
    // A form a rule asks for is only done by filing that form, so it stays on the list until then.
    const alreadyFiled = (item: (typeof forms)[number]) => handoff.kinds.length > 0 && !needed.some((need) => need.formId === item.id) && (handoffCoversForm(item.title, handoff.kinds) || handoffCoversForm(item.code, handoff.kinds));
    const manager = forms.some((f) => f.managersOnly) && (await isManager(this.prisma, userId));
    const pool = forms.filter((f) => !doneIds.has(f.id) && !draftIds.has(f.id) && !alreadyFiled(f) && (manager || !f.managersOnly));
    return { data: { ...job, items: pool.filter(found).filter((f) => !isReq(f)).map(form) } };
  }

  /** The jobs this technician accepted that are not over, the next one first. */
  private async openJobs(employeeId: string) {
    const rows = await this.prisma.dispatchAssignment.findMany({
      where: { employeeId, status: 'ACCEPTED', workOrder: { archivedAt: null, status: { notIn: ['COMPLETE', 'INACTIVE', 'ARCHIVED'] } } },
      orderBy: [{ scheduledDate: 'asc' }, { startTime: 'asc' }],
      select: { workOrder: { select: { id: true, code: true } } },
      take: 100,
    });
    return [...new Map(rows.map(({ workOrder }) => [workOrder.id, workOrder])).values()];
  }

  /** The required forms of these jobs that still have to come in: not sent by anyone, or returned. One with a draft of this technician is in the DRAFT tab. */
  private async stillToSend(employeeId: string, jobs: Array<{ id: string; code: string }>, forms: Array<{ id: string; code: string; title: string; version: string }>) {
    const ids = jobs.map((job) => job.id);
    const [needs, mine] = await Promise.all([
      requiredFormsOf(this.prisma, ids),
      this.prisma.safetyFormSubmission.findMany({ where: { submittedById: employeeId, workOrderId: { in: ids } }, select: { id: true, formId: true, workOrderId: true, status: true } }),
    ]);
    return jobs.flatMap((job) => {
      const own = mine.filter((row) => row.workOrderId === job.id);
      return (needs.get(job.id) ?? []).flatMap((need) => {
        const form = forms.find((item) => isRequiredForm(need, item));
        const returned = need.state === 'RETURNED';
        if (need.filed || !form || (!returned && own.some((row) => row.status === 'DRAFT' && row.formId === form.id))) return [];
        return [{
          formId: form.id, code: form.code, title: form.title, description: formDescription(form.title), version: form.version, required: true, stage: need.stage,
          workOrderId: job.id, workOrderCode: job.code,
          state: returned ? 'RETURNED' : 'NOT_STARTED',
          // Only its writer can open and correct a returned form.
          submissionId: returned ? (own.find((row) => row.id === need.submissionId)?.id ?? null) : null,
        }];
      });
    });
  }

  /**
   * FM-2. The definition is normalized to a stable shape (schemaVersion 1):
   * sections[].fields[] with key, label, type, required, order, options, validation, visibleWhen.
   * `fieldTypes` lists every type the builder can produce.
   */
  async template(userId: string, formId: string) {
    const f = await this.formToFile(await this.ctx.actor(userId), formId);
    return { data: { formId: f.id, code: f.code, title: f.title, version: f.version, fieldTypes: MOBILE_FIELD_TYPES, definition: normalizeDefinition(f.definition) } };
  }

  /**
   * A form on the phones that this person can file. One for admins and supervisors is not there for anybody else, unless
   * a job of theirs requires it: that job could not go on without it.
   */
  private async formToFile({ userId, employee }: MobileActor, formId: string): Promise<SafetyForm> {
    const form = await this.ctx.mustFind(this.prisma.safetyForm.findFirst({ where: { OR: [{ id: formId }, { code: formId }], status: 'ACTIVE' } }), 'Form');
    if (!form.managersOnly || (await isManager(this.prisma, userId))) return form;
    const needs = await requiredFormsOf(this.prisma, (await this.openJobs(employee.id)).map((job) => job.id));
    const asked = [...needs.values()].flat().some((need) => isRequiredForm(need, form));
    return this.ctx.mustFind(Promise.resolve(asked ? form : null), 'Form');
  }

  private async storeFiles(input: Record<string, unknown>, keys: string[]) {
    const values: Record<string, unknown> = { ...input };
    const store = async (key: string, value: unknown) => {
      const file = value as { fileName?: string; contentBase64?: string } | null | undefined;
      return file && typeof file === 'object' && file.contentBase64
        ? this.ctx.fileUrl('forms', undefined, { fileName: file.fileName ?? `${key}.png`, contentBase64: file.contentBase64 })
        : value;
    };
    for (const key of keys) {
      const value = values[key];
      values[key] = Array.isArray(value) ? await Promise.all(value.map((one) => store(key, one))) : await store(key, value);
      if (values[key] === undefined) delete values[key];
    }
    return values;
  }

  private async persist(actor: MobileActor, formId: string, dto: FormSubmitDto, status: 'DRAFT' | 'SUBMITTED') {
    const f = await this.formToFile(actor, formId);
    // Filled in without a connection on a version that changed since: it stays that version.
    const earlierVersion = dto.formVersion && dto.formVersion !== f.version
      ? await this.prisma.safetyFormVersion.findUnique({ where: { formId_version: { formId: f.id, version: dto.formVersion } }, select: { version: true, definition: true } })
      : null;
    const { version: formVersion, definition: asked } = earlierVersion ?? f;
    const definition = normalizeDefinition(asked);
    // A job they have or had, as for a message to the office: a form for a job that is not theirs would be lost to everybody.
    const wo = dto.workOrderId
      ? await this.ctx.mustFind(
          this.prisma.workOrder.findFirst({
            where: { id: dto.workOrderId, OR: [{ dispatchAssignments: { some: { employeeId: actor.employee.id } } }, { timeEntries: { some: { employeeId: actor.employee.id, archivedAt: null } } }] },
            include: { customer: true, location: true },
          }),
          'Work order',
        )
      : null;
    const own = { formId: f.id, submittedById: actor.employee.id, workOrderId: wo?.id ?? null, status: 'DRAFT' as const };
    const earlier = await this.prisma.safetyFormSubmission.findFirst({ where: own, select: { values: true, meta: true } });
    const answers = { ...dto.values };
    // A file the phone could not open came back as null: it stays. Left out, it is gone.
    const before = (earlier?.values ?? {}) as Record<string, unknown>;
    for (const key of fileFieldKeys(definition)) if (answers[key] === null && before[key] != null) answers[key] = before[key];

    // Validate by field key. Drafts may be incomplete; submissions may not.
    const errors = validateValues(definition, answers, { draft: status === 'DRAFT' });
    if (Object.keys(errors).length) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Some answers need attention.', details: errors });
    }

    // Inline files (photo, signature, drawing) are stored and replaced by their URL.
    const values = await this.storeFiles(answers, fileFieldKeys(definition));

    // Left out, the signature of the draft stays; null takes it off.
    const signed = dto.signature === undefined ? ((earlier?.meta ?? {}) as Snapshot).signatureUrl : null;
    const signatureUrl = (await this.ctx.fileUrl('forms', undefined, dto.signature)) ?? signed ?? null;
    const meta = {
      employee: full(actor.employee),
      signatureUrl,
      capturedAt: dto.capturedAt ?? new Date().toISOString(),
      gps: dto.lat != null ? { lat: dto.lat, lng: dto.lng } : null,
      source: 'MOBILE',
      ...(dto.deviceId ? { deviceId: dto.deviceId } : {}),
      ...readyFormKind(f.code),
      formVersion,
      // The definition exactly as it was when this was filled in, so old submissions always display correctly.
      definition,
    } as unknown as Prisma.InputJsonValue;
    const base = {
      workOrderId: wo?.id, workOrderCode: wo?.code, customerName: wo?.customer.name, locationLabel: wo?.location?.name,
      values: values as Prisma.InputJsonValue, meta, status,
      submittedById: actor.employee.id, submittedByName: full(actor.employee),
      submittedAt: status === 'SUBMITTED' ? new Date() : null,
      needsApproval: f.needsApproval,
    };
    // A form sent in for a job may be the last thing it was waiting for: then the job completes in the same step.
    const row = await this.flow.run(async (tx) => {
      const filing = status === 'SUBMITTED' && wo ? wo.id : null;
      if (filing) await this.flow.lock(tx, filing);
      // One at a time per form and job: a draft saved at the same moment must not undo a form that was just sent.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${[f.id, actor.employee.id, wo?.id ?? ''].join(':')}))`;
      const draft = await tx.safetyFormSubmission.findFirst({ where: own, select: { id: true } });
      const saved = draft
        ? await tx.safetyFormSubmission.update({ where: { id: draft.id }, data: base })
        : await tx.safetyFormSubmission.create({ data: { code: `SFS-M-${Date.now().toString(36).toUpperCase()}`, formId: f.id, ...base } });
      if (filing) await this.flow.completeIfDone(tx, filing, 'FORM_FILED', technicianUser(actor.userId));
      return saved;
    });
    return { data: { submissionId: row.id, code: row.code, status: row.status, formVersion, title: f.title, workOrderCode: row.workOrderCode, submittedAt: row.submittedAt, submittedBy: row.submittedByName, savedAt: row.updatedAt } };
  }

  /** FM-3 */
  async saveDraft(userId: string, formId: string, dto: FormSubmitDto) {
    const a = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, () => this.persist(a, formId, dto, 'DRAFT'));
  }
  /** FM-4 */
  async submit(userId: string, formId: string, dto: FormSubmitDto) {
    const a = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, () => this.persist(a, formId, dto, 'SUBMITTED'));
  }

  /** FM-9. Takes a draft off the server for good. Never a form that was sent: that is the office's record. */
  async discardDraft(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    // The status is part of the delete, so a draft that is being sent at this moment is not lost.
    const { count } = await this.prisma.safetyFormSubmission.deleteMany({ where: { id, submittedById: employee.id, status: 'DRAFT' } });
    if (!count) {
      await this.ctx.mustFind(this.prisma.safetyFormSubmission.findFirst({ where: { id, submittedById: employee.id }, select: { id: true } }), 'Draft');
      throw new ConflictException({ code: 'INVALID_STATE', message: 'This form was already sent, so it cannot be discarded.' });
    }
    return { data: { submissionId: id, discarded: true } };
  }

  /** FM-8. A returned form with corrected answers, checked against the form as it was when it was first filled in. */
  async sendAgain(userId: string, id: string, dto: FormResubmitDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const { form, review } = await this.correct(userId, employee.id, id, dto, (earlier, files) => {
        const answers = { ...dto.values };
        // The phone is not given the address of a stored file (submission below), so one it leaves out stays; "" takes it off.
        for (const key of files) if (answers[key] == null && earlier[key] != null) answers[key] = earlier[key];
        return answers;
      });
      const { formVersion } = (form.meta ?? {}) as Snapshot;
      return { data: { submissionId: form.id, code: form.code, status: form.status, formVersion: formVersion ?? form.form.version, resubmissionCode: resubmissionCode(form.code, review.round), review } };
    });
  }

  /** The new answers take the place of the returned ones. `answersFrom` makes them out of what was filed before. */
  private async correct(
    userId: string,
    employeeId: string,
    id: string,
    dto: Pick<FormResubmitDto, 'signature' | 'capturedAt' | 'lat' | 'lng' | 'deviceId'>,
    answersFrom: (earlier: Record<string, unknown>, files: string[]) => Record<string, unknown>,
    note?: string,
  ) {
    const s = await this.ctx.mustFind(
      this.prisma.safetyFormSubmission.findFirst({ where: { id, submittedById: employeeId }, include: { form: true, reviews: REVIEWS } }),
      'Submission',
    );
    assertNotClientRecord('FORM', { formCode: s.form.code });
    // Asked again under the lock; here first, so nothing is uploaded for a form that is not waiting.
    if (reviewOf(s.reviews).state !== 'RETURNED') throw notReturned();
    const meta = (s.meta ?? {}) as Snapshot;
    const definition = definitionOf(meta, s.form);
    const files = fileFieldKeys(definition);
    const answers = answersFrom((s.values ?? {}) as Record<string, unknown>, files);
    const errors = validateValues(definition, answers, { draft: false });
    if (Object.keys(errors).length) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Some answers need attention.', details: errors });
    }
    const values = await this.storeFiles(answers, files);
    const signatureUrl = (await this.ctx.fileUrl('forms', undefined, dto.signature)) ?? meta.signatureUrl ?? null;
    const review = await this.reviews.sendAgain(s, userId, {
      values: values as Prisma.InputJsonValue,
      meta: {
        ...meta,
        signatureUrl,
        capturedAt: dto.capturedAt ?? new Date().toISOString(),
        gps: dto.lat != null ? { lat: dto.lat, lng: dto.lng } : (meta.gps ?? null),
        ...(dto.deviceId ? { deviceId: dto.deviceId } : {}),
        // What the technician wrote with this round; the one before it is kept with its own round.
        note: note?.trim() || undefined,
      } as unknown as Prisma.InputJsonValue,
    });
    return { form: s, review };
  }

  /**
   * FM-5. Submitted forms return the definition as it was at submission time.
   * An open draft is kept when the form's version changes: it comes back with the current
   * definition, `outdated: true`, and `droppedKeys` (answers whose field no longer exists).
   */
  async submission(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    if (id.startsWith('hf-')) return this.handoffSubmission(employee, id);
    const s = await this.ctx.mustFind(this.prisma.safetyFormSubmission.findFirst({ where: { id, submittedById: employee.id }, include: { form: true, reviews: REVIEWS } }), 'Submission');
    const meta = (s.meta ?? {}) as { definition?: unknown; formVersion?: string };
    const current = normalizeDefinition(s.form.definition);
    const isDraft = s.status === 'DRAFT';
    const snapshot = !isDraft && meta.definition ? (meta.definition as unknown) : current;
    const known = new Set(current.sections.flatMap((x) => x.fields.map((f) => f.key)));
    const droppedKeys = isDraft ? Object.keys((s.values ?? {}) as object).filter((k) => !known.has(k)) : [];
    const rawMeta: Record<string, unknown> = s.meta && typeof s.meta === 'object' && !Array.isArray(s.meta) ? { ...(s.meta as Record<string, unknown>) } : {};
    const hasSignature = typeof rawMeta.signatureUrl === 'string' && rawMeta.signatureUrl.length > 0;
    delete rawMeta.signatureUrl;
    delete rawMeta.definition;
    const snapshotSections = snapshot && typeof snapshot === 'object' && Array.isArray((snapshot as { sections?: unknown }).sections)
      ? (snapshot as { sections: { fields?: { key?: string; type?: string }[] }[] }).sections
      : null;
    const fileKeys = new Set(
      snapshotSections
        ? snapshotSections.flatMap((section) => (section.fields ?? []).filter((field) => field.type === 'PHOTO' || field.type === 'SIGNATURE' || field.type === 'DRAWING').map((field) => field.key).filter((key): key is string => !!key))
        : fileFieldKeys(normalizeDefinition(snapshot)),
    );
    const { values, keptFiles } = answersForPhone(s.values, fileKeys);
    const signature = (s.meta as Snapshot | null)?.signatureUrl;
    const returned = reviewOf(s.reviews);
    const toCorrect = returned.state === 'RETURNED' ? (returned.standing?.sections ?? []) : [];
    const jobPhotos = s.workOrderCode ? await linkedWorkOrderPhotos(this.prisma, s.workOrderCode) : [];
    return {
      data: {
        submissionId: s.id, code: s.code, resubmissionCode: isDraft ? null : resubmissionCode(s.code, returned.round), status: s.status,
        form: { id: s.formId, title: s.form.title, version: isDraft ? s.form.version : (meta.formVersion ?? s.form.version), definition: snapshot },
        outdated: isDraft && !!meta.formVersion && meta.formVersion !== s.form.version,
        droppedKeys,
        workOrderId: s.workOrderId, workOrderCode: s.workOrderCode, customerName: s.customerName, location: s.locationLabel,
        values, meta: { ...rawMeta, hasSignature }, submittedAt: s.submittedAt, submittedBy: s.submittedByName,
        // Null when there is none, or when the phone can't open it (hasSignature tells the two apart).
        signatureUrl: signature && !isOldUpload(signature) ? signature : null,
        sections: isDraft ? [] : sectionStates(definitionOf(s.meta, s.form), (s.values ?? {}) as Record<string, unknown>, toCorrect),
        rounds: isDraft ? [] : roundsOf(s.reviews, s.submittedAt),
        photos: photosForForm(jobPhotos, s.form.title),
        review: isDraft ? null : phoneReview(s.reviews),
        keptFiles,
      },
    };
  }

  private samePerson(employee: { firstName: string; lastName: string; displayName: string | null }, submittedBy: string | null) {
    const raw = (submittedBy || '').toUpperCase();
    if (!raw) return false;
    const display = (employee.displayName || '').trim().toUpperCase();
    const first = employee.firstName.trim().toUpperCase();
    const last = employee.lastName.trim().toUpperCase();
    if (display && (raw === display || raw.includes(display))) return true;
    return Boolean(last && first && raw.includes(last) && (raw.includes(first) || raw.startsWith(`${first[0]}.`) || raw.startsWith(`${first[0]} `)));
  }

  /** A handoff filing on a job assigned to this technician, or one they submitted. */
  private async handoffSubmission(employee: { id: string; firstName: string; lastName: string; displayName: string | null }, id: string) {
    const row = await handoffFilingById(this.prisma, id);
    if (!row) throw new NotFoundException('Submission');
    const keys = woMatchKeys(row.workOrderCode);
    const assigned = keys.length
      ? await this.prisma.dispatchAssignment.findFirst({
          where: { employeeId: employee.id, workOrder: { code: { in: keys } } },
          select: { id: true },
        })
      : null;
    if (!assigned && !this.samePerson(employee, row.submittedBy)) throw new NotFoundException('Submission');
    const linked = await this.prisma.safetyForm.findFirst({
      where: {
        status: 'ACTIVE',
        OR: [
          { title: { contains: row.kind === 'JSA' ? 'Job Safety' : row.kind === 'PTW' ? 'Permit' : row.kind === 'BBS' ? 'Behavior' : row.title, mode: 'insensitive' } },
          { code: { contains: row.kind, mode: 'insensitive' } },
        ],
      },
      select: { id: true, version: true },
    });
    return {
      data: {
        submissionId: row.id,
        code: row.code,
        resubmissionCode: null,
        status: 'SUBMITTED',
        form: {
          id: linked?.id ?? row.kind,
          title: row.title,
          version: linked?.version ?? 'HANDOFF',
          definition: {
            schemaVersion: 1,
            sections: [{
              key: 'handoff',
              title: row.title,
              required: false,
              order: 1,
              fields: Object.entries(row.values).map(([key, value], index) => ({
                key,
                label: key.replace(/_/g, ' '),
                type: 'TEXT',
                required: false,
                order: index + 1,
                placeholder: null,
                options: [],
                displayOnly: false,
                collectsFile: false,
                defaultValue: value,
                validation: {},
                visibleWhen: null,
              })),
            }],
          },
        },
        outdated: false,
        droppedKeys: [],
        values: row.values,
        workOrderId: null, workOrderCode: row.workOrderCode, customerName: row.customer, location: row.location, submittedBy: row.submittedBy, signatureUrl: null, sections: [], rounds: [],
        meta: { employee: row.submittedBy, hasSignature: false, source: 'HANDOFF', customer: row.customer, location: row.location },
        submittedAt: row.submittedAt,
        photos: [],
        review: null,
        keptFiles: [],
      },
    };
  }

  /** FM-6. The forms the office returned to this technician, in the shape of the correction requests they replace. */
  async corrections(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const rows = await this.prisma.safetyFormSubmission.findMany({
      where: { submittedById: employee.id, status: { not: 'DRAFT' }, reviews: { some: { endedAt: null, decision: 'RETURNED' } } },
      include: { form: true, reviews: { omit: { values: true, meta: true } } },
    });
    const items = rows.map((s) => {
      const { round, standing } = reviewOf(s.reviews);
      const definition = definitionOf(s.meta, s.form);
      const saved = standing!.draft as { values: Prisma.JsonObject; note: string | null; savedAt: string } | null;
      return {
        id: s.id, code: s.code, formTitle: s.form.title, workOrderId: s.workOrderId, customerName: s.customerName ?? '—',
        issueFlagged: standing!.reason ?? '', instruction: CORRECT_IT, status: round === 1 ? 'OPEN' : 'NEEDS_INFO', createdAt: standing!.decidedAt,
        submissionId: s.id, formId: s.formId, round,
        // For the head of the correction screen: the form as it was first sent, and who asks for the correction.
        workOrderCode: s.workOrderCode, submittedAt: s.submittedAt, submittedBy: s.submittedByName, returnedBy: standing!.decidedByName,
        // What the office marked; empty when it only wrote the reason.
        sectionsToCorrect: sectionsOf(definition, standing!.sections),
        ...answersForPhone(s.values, fileFieldKeys(definition)),
        // The correction so far, saved with FM-10: lay it over `values`.
        draft: saved && { ...answersForPhone(saved.values, fileFieldKeys(definition)), note: saved.note, savedAt: saved.savedAt },
      };
    });
    return { data: { items: items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()) } };
  }

  /** FM-10. Keeps a correction that is not ready to be sent. The office does not see it, and the form stays returned. */
  async saveCorrection(userId: string, id: string, dto: CorrectionDraftDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const s = await this.ctx.mustFind(
        this.prisma.safetyFormSubmission.findFirst({ where: { id, submittedById: employee.id }, include: { form: true, reviews: { omit: { values: true, meta: true } } } }),
        'Submission',
      );
      assertNotClientRecord('FORM', { formCode: s.form.code });
      const { state, standing } = reviewOf(s.reviews);
      if (state !== 'RETURNED') throw notReturned();
      const definition = definitionOf(s.meta, s.form);
      const files = fileFieldKeys(definition);
      const before = ((standing!.draft as { values?: Record<string, unknown> } | null)?.values ?? {});
      const answers = { ...dto.values };
      for (const key of files) if (answers[key] === null && before[key] != null) answers[key] = before[key];
      const errors = validateValues(definition, answers, { draft: true });
      if (Object.keys(errors).length) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Some answers need attention.', details: errors });
      const savedAt = new Date().toISOString();
      await this.reviews.saveCorrection(s, { values: await this.storeFiles(answers, files), note: dto.note?.trim() || null, savedAt });
      return { data: { id, status: 'DRAFT', savedAt } };
    });
  }

  /** FM-7. Like FM-8, for the correction screen: it may send only the answers that changed. */
  async resubmit(userId: string, id: string, dto: CorrectionResubmitDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      // A file that comes back as null is one the phone could not open: it stays. Any other null clears the answer.
      const { form, review } = await this.correct(userId, employee.id, id, dto, (earlier, files) => {
        const sent = Object.entries(dto.values).filter(([key, value]) => !(files.includes(key) && value == null));
        return { ...earlier, ...Object.fromEntries(sent) };
      }, dto.note);
      return { data: { id, code: form.code, resubmissionCode: resubmissionCode(form.code, review.round), workOrderCode: form.workOrderCode, status: 'RESUBMITTED', submittedAt: new Date().toISOString(), review } };
    });
  }

  // ── Additional form requests (scope change) ──
  /** SC-1 */
  async createAdditional(userId: string, dto: AdditionalFormDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      // On the job: it is assigned, or time was booked on it (a clock-in on a job of others is allowed, and flagged).
      const wo = await this.ctx.mustFind(
        this.prisma.workOrder.findFirst({
          where: {
            id: dto.workOrderId,
            OR: [
              { dispatchAssignments: { some: { employeeId: employee.id, status: { notIn: ['CANCELLED', 'DECLINED', 'REASSIGNED'] } } } },
              { timeEntries: { some: { employeeId: employee.id, archivedAt: null } } },
            ],
          },
          include: { customer: true, location: true },
        }),
        'Work order',
      );
      if (isJobOver(wo)) throw new ConflictException({ code: 'JOB_OVER', message: `${wo.code} is finished, so no form can be added to it.` });
      const form = dto.formId
        ? await this.ctx.mustFind(this.prisma.safetyForm.findFirst({ where: { OR: [{ id: dto.formId }, { code: dto.formId }], status: 'ACTIVE' } }), 'Form')
        : null;
      const formRequested = form?.title ?? dto.formType?.trim();
      if (!formRequested) {
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Choose the form you need.', details: { formId: 'Send formId, or formType for a form that is not in the list.' } });
      }
      const check = () => this.checkNotAskedYet(wo.id, form, formRequested, employee);
      // Here first, so nothing is uploaded for a request that is refused; and again under the lock.
      await check();
      const stopped = dto.urgency === 'HIGH_WORK_STOPPED';
      const photoUrl = await this.ctx.fileUrl('scope', undefined, dto.photo);
      const now = new Date().toISOString();
      const isDocument = !!dto.photo && !/^image\//i.test(dto.photo.mimeType ?? '') && !/\.(jpe?g|png|webp|heic|heif|gif)$/i.test(dto.photo.fileName);
      const row = await this.flow.run(async (tx) => {
        await this.flow.lock(tx, wo.id);
        await check();
        return tx.additionalFormRequest.create({ data: {
          code: `AFR-M-${Date.now().toString(36).toUpperCase()}`,
          workOrderId: wo.id, customerName: wo.customer.name, locationLabel: wo.location?.name ?? '—',
          technicianName: full(employee), technicianId: employee.id, formRequested, formId: form?.id,
          reasonShort: dto.reason.slice(0, 120), reason: dto.scopeChangeDescription,
          urgency: stopped ? 'HIGH' : (dto.urgency as 'LOW' | 'MEDIUM' | 'HIGH'),
          rule: 'Mobile scope change',
          history: [{ when: now, text: `Requested by ${full(employee)}${stopped ? ' — WORK STOPPED' : ''}: ${dto.reason}` }, ...(photoUrl ? [{ when: now, text: isDocument ? 'Document attached' : 'Photo attached', url: photoUrl }] : [])] as Prisma.InputJsonValue,
        } });
      });
      return { data: { id: row.id, code: row.code, formRequested: row.formRequested, status: row.status } };
    });
  }

  /** One open request per form and technician, and none for a form the job already needs. */
  private async checkNotAskedYet(workOrderId: string, form: { id: string; title: string } | null, formRequested: string, employee: MobileActor['employee']) {
    const open = await this.prisma.additionalFormRequest.findFirst({
      where: { workOrderId, status: { in: WAITING }, AND: [askedBy(employee), form ? { formId: form.id } : { formId: null, formRequested: { equals: formRequested, mode: 'insensitive' } }] },
      select: { id: true, code: true },
    });
    if (open) throw new ConflictException({ code: 'ALREADY_REQUESTED', message: `You already asked for ${formRequested} on this job. The office has not decided yet.`, details: { requestId: open.id, code: open.code } });
    const need = form && (await this.link.requiredForms(workOrderId)).find((item) => item.formId === form.id);
    if (need) throw new ConflictException({ code: 'FORM_ALREADY_REQUIRED', message: `${need.name} is already on this job${need.filed ? ', and it was sent' : ''}. Open it under the forms of the job.`, details: { formId: need.formId, state: need.state } });
  }

  private async ownRequest(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    const row = await this.ctx.mustFind(this.prisma.additionalFormRequest.findFirst({ where: { id, ...askedBy(employee) }, include: REQUEST_PARTS }), 'Request');
    return { employee, row };
  }

  /** SC-2 */
  async listAdditional(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const rows = await this.prisma.additionalFormRequest.findMany({ where: askedBy(employee), orderBy: { createdAt: 'desc' }, take: 100, include: { workOrder: { select: { code: true } } } });
    return { data: { items: rows.map((r) => ({ ...requestCard(r), workOrderId: r.workOrderId, workOrderCode: r.workOrder?.code ?? null })) } };
  }

  /** SC-5 */
  async getAdditional(userId: string, id: string) {
    const { employee, row } = await this.ownRequest(userId, id);
    const [needed, assignmentId] = await Promise.all([row.workOrderId ? this.link.requiredForms(row.workOrderId) : [], assignmentOf(this.prisma, employee.id, row.workOrderId)]);
    return { data: requestDetail(row, needed, assignmentId) };
  }

  /** SC-4 */
  async respondAdditional(userId: string, id: string, dto: AdditionalFormRespondDto) {
    const { row } = await this.ownRequest(userId, id);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const waits = (status: string) => {
        if (status !== 'NEEDS_INFO') throw new BadRequestException({ code: 'INVALID_STATE', message: 'This request is not waiting for more information.' });
      };
      waits(row.status);
      const attachmentUrl = await this.ctx.fileUrl('scope', undefined, dto.attachment);
      await this.prisma.$transaction(async (tx) => {
        // The office may decide in the same moment: judged by what is saved now, and its line in the history stays.
        await tx.$queryRaw`SELECT id FROM "AdditionalFormRequest" WHERE id = ${id} FOR UPDATE`;
        const now = await tx.additionalFormRequest.findUniqueOrThrow({ where: { id }, select: { status: true, history: true } });
        waits(now.status);
        const history = [...historyOf(now.history), { when: new Date().toISOString(), text: `Technician replied: ${dto.message}${attachmentUrl ? ' (attachment saved)' : ''}`, ...(attachmentUrl ? { url: attachmentUrl } : {}) }];
        await tx.additionalFormRequest.update({ where: { id }, data: { status: 'PENDING', history } });
        await tx.mobileNotification.updateMany({ where: { userId, dedupeKey: { startsWith: `afr:${id}:NEEDS_INFO` } }, data: { resolved: true } });
      });
      return { data: { id, status: 'PENDING' } };
    });
  }
}
