import { BadRequestException, ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertNotClientRecord } from '../common/client-record';
import { JobFlowService, jobOnHold, roundNote, technicianUser } from '../crm/work-orders/job-flow.service';
import { tieJobTime } from '../hr/time-entries/job-time';
import { isLive, livePackets } from '../hr/closeouts/closeout-packet';
import { YARD_TZ } from '../common/utils/yard-time.util';
import { linkedWorkOrderPhotos, linkedWorkOrderPhotosMap, notSignature, workOrderPhotoUrl } from '../common/r2-media';
import { poTotal } from '../operations/common/po-total';
import { fieldLine, hourly, linesTotal, OFFICE_LINES, officeLinesOf, packetOf, sentForm, ticketLines, ticketValue, valueWith, withAudit } from '../operations/common/ticket-packet';
import { fieldLockReason } from '../operations/sales-tickets/sales-tickets.service';
import { declineOf, isUnanswered, unanswered } from '../operations/dispatch/response-window';
import { nextCode } from '../common/services/next-code';
import { PrismaService } from '../prisma/prisma.service';
import { handoffCoverageForWorkOrder } from '../settings/form-handoff.filings';
import { CloseoutDto, DeclineDto, EntryNoteDto, FileInput, JobPhotoDto, JobTravelDto, JobsQuery, RequestHelpDto, SalesTicketDto } from './dto/mobile.dto';
import { MobileContext, dateOnly, employeeName, haversineMeters, isoDate, num } from './mobile-context.service';
import { CARD_JOB, MobileSettingsLink } from './mobile-settings-link.service';
import { normalizeDefinition } from './mobile-form-schema';
import { postedThread, settle } from './notices';
import { shiftInstants } from './shift-instants';
import { travelOf } from './travel';

const PHOTO_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif',
};

/** The photo with a safe image name and type, or a 400: the stored file is public, so nothing but a picture is taken. */
function imageFile(file: FileInput) {
  const declared = (/^data:([^;,]+)[;,]/.exec(file.contentBase64)?.[1] ?? file.mimeType ?? '').trim().toLowerCase().replace('image/jpg', 'image/jpeg');
  const named = /\.([a-z0-9]+)$/i.exec(file.fileName)?.[1].toLowerCase() ?? '';
  const ext = declared ? Object.keys(PHOTO_TYPES).find((key) => PHOTO_TYPES[key] === declared) : named;
  if (!ext || !PHOTO_TYPES[ext] || (named && !PHOTO_TYPES[named])) {
    throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Send a JPEG, PNG, WebP, HEIC or GIF photo.', details: { photo: 'Not a supported image type.' } });
  }
  return { fileName: `${file.fileName.replace(/\.[a-z0-9]+$/i, '').slice(0, 150) || 'photo'}.${ext}`, contentBase64: file.contentBase64, mimeType: PHOTO_TYPES[ext] };
}

/** The time to answer has passed: the office decides who does the job. */
const expired = (code: string) =>
  new ConflictException({ code: 'ASSIGNMENT_EXPIRED', message: `The time to answer ${code} has passed. Contact your dispatcher.` });

/** The history line that holds a technician's note on a job. */
const JOB_NOTE = 'JOB_NOTE';
const NOTE_FIELDS = { id: true, new: true, userId: true, userName: true, createdAt: true } satisfies Prisma.RecordEventSelect;
const jobNote = (row: Prisma.RecordEventGetPayload<{ select: typeof NOTE_FIELDS }>, userId: string) =>
  ({ id: row.id, text: (row.new as { note?: string } | null)?.note ?? '', at: row.createdAt, by: row.userName, mine: row.userId === userId });

/** The history line for the miles and extra costs of a technician. */
const TRAVEL = 'TRAVEL_ENTERED';

const include = { workOrder: { include: CARD_JOB } } satisfies Prisma.DispatchAssignmentInclude;
type Row = Prisma.DispatchAssignmentGetPayload<{ include: typeof include }>;

/** The kind of work: the client's type, or the one picked on the create form. */
export const serviceTypeOf = (job: { jobType: string | null; category: string | null }) => job.jobType?.trim() || job.category?.trim() || null;

@Injectable()
export class MobileJobsService {
  constructor(private readonly ctx: MobileContext, private readonly prisma: PrismaService, private readonly link: MobileSettingsLink, private readonly flow: JobFlowService) {}

  private card(a: Row) {
    return {
      assignmentId: a.id,
      workOrderId: a.workOrderId,
      workOrderCode: a.workOrder.code,
      title: a.workOrder.title,
      customer: a.workOrder.customer.name,
      location: a.workOrder.location?.name ?? null,
      scheduledDate: isoDate(a.scheduledDate),
      startTime: a.startTime,
      endTime: a.endTime,
      status: a.status,
      // How the question ended: ACCEPTED, DECLINED, REASSIGNED, or EXPIRED when it was not answered in time; null while it is open.
      outcome: isUnanswered(a) ? 'EXPIRED' : ['ACCEPTED', 'DECLINED', 'REASSIGNED'].includes(a.status) ? a.status : null,
      // Until when to answer. Without a time limit: the day of the job.
      respondBy: a.status === 'POSTED' ? (a.respondBy ?? a.scheduledDate) : null,
      priority: a.workOrder.highPriority ? 'HIGH' : 'NORMAL',
      // Where the job itself is: OPEN, IN_PROGRESS, ON_HOLD, COMPLETE or ARCHIVED (cancelled); (`status` is this technician's answer).
      jobStatus: a.workOrder.status,
      jobType: a.jobType,
      // The truck the office gave this technician for this job; null when none was picked.
      jobTruck: a.truckName,
      // The kind of work (jobType is the visit type: VISIT, CALL or TASK).
      serviceType: serviceTypeOf(a.workOrder),
      timeZone: YARD_TZ,
    };
  }

  /** JB-1 */
  async list(userId: string, q: JobsQuery) {
    const { employee: e } = await this.ctx.actor(userId);
    const today = dateOnly(new Date());
    const week = new Date(today.getTime() - 7 * 86_400_000);
    const tab = q.tab ?? 'ASSIGNED';
    const base: Prisma.DispatchAssignmentWhereInput = { employeeId: e.id };
    const tabWhere: Prisma.DispatchAssignmentWhereInput =
      tab === 'ASSIGNED' ? { ...base, status: 'POSTED', NOT: unanswered() }
      : tab === 'ACCEPTED' ? { ...base, status: 'ACCEPTED', scheduledDate: { gte: today } }
      : tab === 'RECENT' ? {
          ...base,
          OR: [
            { scheduledDate: { gte: week, lte: today }, status: { in: ['ACCEPTED', 'DECLINED', 'REASSIGNED', 'CANCELLED'] } },
            // Off the phone for a day still to come, or not answered in time: no other tab has these.
            { scheduledDate: { gt: today }, status: { in: ['DECLINED', 'REASSIGNED', 'CANCELLED'] } },
            { scheduledDate: { gte: week }, ...unanswered() },
          ],
        }
      : { ...base, status: 'ACCEPTED', workOrder: { closeoutReviews: { some: {} } } };
    const text = q.q?.trim() ? { contains: q.q.trim(), mode: 'insensitive' as const } : null;
    const where: Prisma.DispatchAssignmentWhereInput = text
      ? { AND: [tabWhere, { workOrder: { OR: [{ code: text }, { title: text }, { customer: { name: text } }, { location: { name: text } }] } }] }
      : tabWhere;
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const [rows, total] = await Promise.all([
      this.prisma.dispatchAssignment.findMany({ where, include, orderBy: { scheduledDate: tab === 'ASSIGNED' || tab === 'ACCEPTED' ? 'asc' : 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.dispatchAssignment.count({ where }),
    ]);
    const [photos, extras] = await Promise.all([linkedWorkOrderPhotosMap(this.prisma, rows.map((row) => row.workOrder.code)), this.link.cardExtras(rows)]);
    return {
      data: {
        items: rows.map((row) => ({ ...this.card(row), ...extras(row), photos: photos.get(row.workOrder.code) ?? [] })),
        page,
        pageSize,
        total,
      },
    };
  }

  async own(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    const a = await this.ctx.mustFind(this.prisma.dispatchAssignment.findFirst({ where: { id, employeeId: employee.id }, include }), 'Job');
    return { employee, a };
  }

  /** JB-2 */
  async detail(userId: string, id: string) {
    const { employee, a } = await this.own(userId, id);
    const [profile, supervisor, company, taken] = await Promise.all([
      this.prisma.mobileProfile.findUnique({ where: { userId } }),
      employee.supervisorId ? this.prisma.employee.findUnique({ where: { id: employee.supervisorId }, include: { user: { select: { phone: true } } } }) : null,
      this.prisma.companyProfile.findUnique({ where: { id: 'default' }, select: { phone: true } }),
      a.replacedById ? this.prisma.dispatchAssignment.findUnique({ where: { id: a.replacedById }, select: { employee: { select: { firstName: true, lastName: true } } } }) : null,
    ]);
    const loc = a.workOrder.location;
    const dist = profile?.homeLat != null && loc?.latitude != null && loc.longitude != null
      ? Math.round(haversineMeters(profile.homeLat, profile.homeLng!, loc.latitude, loc.longitude)) : null;
    const parsedRadius = parseFloat(loc?.geofenceRadius ?? '');
    const geoFt = Number.isFinite(parsedRadius) && parsedRadius > 0 ? parsedRadius : 500;
    const decline = a.status === 'DECLINED' ? declineOf(a.declineReason) : null;
    const [photos, extras] = await Promise.all([linkedWorkOrderPhotos(this.prisma, a.workOrder.code), this.link.cardExtras([a])]);
    return {
      data: {
        ...this.card(a),
        ...extras(a),
        photos,
        // The scope was typed into the work order's notes until it got its own field: the phone still reads it here.
        notes: a.notes ?? ([a.workOrder.scope, a.workOrder.notes].filter(Boolean).join('\n') || null),
        scope: a.workOrder.scope,
        site: loc ? { name: loc.name, city: loc.city, county: loc.county, state: loc.state, lat: loc.latitude, lng: loc.longitude, geofenceRadiusFeet: geoFt, geofenceRadiusMeters: Math.round(geoFt / 3.28084), gpsRequired: loc.gpsRequired, accessNotes: loc.accessNotes, musterPoint: loc.musterPoint, siteContact: loc.siteContact } : null,
        h2sRequired: /h2s/i.test(`${a.workOrder.title ?? ''} ${a.workOrder.scope ?? ''} ${a.workOrder.notes ?? ''} ${a.notes ?? ''}`),
        certificationWarning: a.conflictKind === 'CERT' ? a.conflictLabel : null,
        distanceFromHomeMeters: dist,
        supervisor: supervisor ? { name: `${supervisor.firstName} ${supervisor.lastName}`, phone: supervisor.user?.phone ?? null } : null,
        // Who to call about the assignment: the supervisor, else the company's own number (Settings, Company profile).
        dispatchContact: supervisor?.user?.phone
          ? { name: `${supervisor.firstName} ${supervisor.lastName}`, phone: supervisor.user.phone }
          : { name: 'Dispatch office', phone: company?.phone?.trim() || null },
        assignedAt: a.postedAt ?? a.createdAt,
        // The time there was to answer, in minutes; null without a limit.
        responseWindowMinutes: a.postedAt && a.respondBy ? Math.round((a.respondBy.getTime() - a.postedAt.getTime()) / 60_000) : null,
        decline: decline && { reason: decline.reason, notes: decline.notes, declinedAt: a.declinedAt },
        // `newTechnician` is null on jobs given away before this was kept.
        reassigned: a.status === 'REASSIGNED' ? { reassignedAt: a.reassignedAt ?? a.updatedAt, newTechnician: taken?.employee ? `${taken.employee.firstName} ${taken.employee.lastName}` : null } : null,
      },
    };
  }

  /** JB-3 */
  async accept(userId: string, id: string, clientRequestId?: string) {
    const { a } = await this.own(userId, id);
    return this.ctx.idempotent(userId, clientRequestId, async () => {
      if (a.status !== 'POSTED') throw new ConflictException({ code: 'INVALID_STATE', message: `Job is ${a.status}, not awaiting a response.` });
      if (isUnanswered(a)) throw expired(a.workOrder.code);
      const now = new Date();
      // The job must still be open to work (not held, cancelled or finished), and only one answer counts.
      await this.flow.run(async (tx) => {
        await this.flow.move(tx, a.workOrderId, 'ACCEPT', { by: 'TECHNICIAN', user: technicianUser(userId) });
        const { count } = await tx.dispatchAssignment.updateMany({
          where: { id, status: 'POSTED', employeeId: a.employeeId },
          data: { status: 'ACCEPTED', acceptedAt: now, responseMinutes: a.postedAt ? Math.max(0, Math.round((now.getTime() - a.postedAt.getTime()) / 60000)) : null },
        });
        if (!count) throw new ConflictException({ code: 'INVALID_STATE', message: 'This job is no longer awaiting a response.' });
        await settle(tx, [a.employeeId], [postedThread(id)]);
      });
      return { data: { assignmentId: id, status: 'ACCEPTED', acceptedAt: now } };
    });
  }

  /** JB-4 */
  async decline(userId: string, id: string, dto: DeclineDto) {
    const { a } = await this.own(userId, id);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (a.status !== 'POSTED') throw new ConflictException({ code: 'INVALID_STATE', message: `Job is ${a.status}, not awaiting a response.` });
      if (isUnanswered(a)) throw expired(a.workOrder.code);
      if (dto.reason === 'OTHER' && !dto.notes?.trim()) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Notes are required for OTHER.', details: { notes: 'Required' } });
      const updated = await this.flow.run(async (tx) => {
        const declinedAt = new Date();
        const declineReason = dto.notes?.trim() ? `${dto.reason}: ${dto.notes.trim()}` : dto.reason;
        // Only one answer counts, and none after the office gave the job to someone else.
        const { count } = await tx.dispatchAssignment.updateMany({ where: { id, status: 'POSTED', employeeId: a.employeeId }, data: { status: 'DECLINED', declinedAt, declineReason } });
        if (!count) throw new ConflictException({ code: 'INVALID_STATE', message: 'This job is no longer awaiting a response.' });
        await settle(tx, [a.employeeId], [postedThread(id)]);
        await this.flow.note(tx, a.workOrderId, 'DECLINE', technicianUser(userId), { reason: declineOf(declineReason)?.text });
        return { status: 'DECLINED', declinedAt };
      });
      return { data: { assignmentId: id, status: updated.status, declinedAt: updated.declinedAt } };
    });
  }

  /**
   * JB-9. Starts the job, as the first clock-in on it does; no time is recorded. On a job that is in progress it changes
   * nothing, so it needs no saved answer to be sent twice: the list of missing forms is always today's.
   */
  async start(userId: string, id: string) {
    const { a } = await this.own(userId, id);
    const job = a.workOrder;
    assertNotClientRecord('JOB', job);
    if (['CANCELLED', 'DECLINED', 'REASSIGNED'].includes(a.status)) {
      throw new ConflictException({ code: 'INVALID_STATE', message: `You are not on ${job.code} any more.` });
    }
    if (job.status === 'ON_HOLD') throw jobOnHold(job.code, (await this.flow.lastHold(this.prisma, job.id))?.reason);
    const formsMissingBeforeWork = await this.link.checkBeforeWork(job);
    await this.flow.run(async (tx) => {
      await this.flow.lock(tx, job.id);
      const { status } = await tx.workOrder.findUniqueOrThrow({ where: { id: job.id }, select: { status: true } });
      if (status !== 'IN_PROGRESS') await this.flow.move(tx, job.id, 'START', { by: 'TECHNICIAN', user: technicianUser(userId) });
    });
    return { data: { assignmentId: id, workOrderId: job.id, workOrderCode: job.code, jobStatus: 'IN_PROGRESS', formsMissingBeforeWork } };
  }

  /** JB-7 */
  async requestHelp(userId: string, id: string, dto: RequestHelpDto) {
    const { employee, a } = await this.own(userId, id);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const saved = dto.photo ? await this.ctx.saveFile('jobs', imageFile(dto.photo)) : null;
      const row = await this.prisma.supervisorMessage.create({
        data: {
          userId, employeeId: employee.id, supervisorId: employee.supervisorId, kind: 'JOB_HELP', code: await nextCode(this.prisma, 'issue'), issueType: dto.issueType,
          subject: a.workOrder.code, body: dto.note?.trim() || 'Help requested', workOrderId: a.workOrderId, photoUrl: saved && workOrderPhotoUrl(`uploads/${saved.storagePath}`),
        },
      });
      return { data: { id: row.id, code: row.code, workOrderCode: a.workOrder.code, issueType: dto.issueType, note: row.body, photoUrl: row.photoUrl, status: 'OPEN', sentAt: row.createdAt } };
    });
  }

  /** JB-8. The photo joins the job's photos[] everywhere: jobs, closeout and the office's work order. */
  async addPhoto(userId: string, id: string, dto: JobPhotoDto) {
    const { employee, a } = await this.own(userId, id);
    assertNotClientRecord('JOB', a.workOrder);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (a.status !== 'ACCEPTED') throw new ConflictException({ code: 'INVALID_STATE', message: 'Accept the job before adding photos to it.' });
      if ((dto.lat == null) !== (dto.lng == null)) {
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Send lat and lng together.', details: { [dto.lat == null ? 'lat' : 'lng']: 'Required' } });
      }
      const saved = await this.ctx.saveFile('jobs', imageFile(dto.photo));
      const row = await this.prisma.workOrderPhoto.create({
        data: {
          workOrderId: a.workOrderId, storageKey: `uploads/${saved.storagePath}`, kind: 'photo',
          formName: dto.formName?.trim() || null, columnName: dto.columnName?.trim() || null,
          capturedAt: dto.capturedAt ? new Date(dto.capturedAt) : new Date(), lat: dto.lat, lng: dto.lng, takenById: employee.id,
        },
      });
      return { data: { id: row.id, url: workOrderPhotoUrl(row.storageKey), kind: row.kind, formName: row.formName, columnName: row.columnName, capturedAt: row.capturedAt, lat: row.lat, lng: row.lng } };
    });
  }

  /** JB-10. Notes written on the job from the phone by anyone on it, newest first. */
  async notes(userId: string, id: string) {
    const { a } = await this.own(userId, id);
    const rows = await this.prisma.recordEvent.findMany({
      where: { recordType: 'WORK_ORDER', recordId: a.workOrderId, action: JOB_NOTE },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: NOTE_FIELDS,
    });
    return { data: { items: rows.map((row) => jobNote(row, userId)) } };
  }

  /** JB-11. Kept in the job's history, where the office reads it. Needs no clock-in. */
  async addNote(userId: string, id: string, dto: EntryNoteDto) {
    const { a } = await this.own(userId, id);
    assertNotClientRecord('JOB', a.workOrder);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (a.status !== 'ACCEPTED') throw new ConflictException({ code: 'INVALID_STATE', message: 'Accept the job before adding notes to it.' });
      const saved = await this.flow.run(async (tx) => {
        await this.flow.note(tx, a.workOrderId, JOB_NOTE, technicianUser(userId), { new: { note: dto.text.trim() } });
        return tx.recordEvent.findFirstOrThrow({ where: { recordType: 'WORK_ORDER', recordId: a.workOrderId, action: JOB_NOTE, userId }, orderBy: { createdAt: 'desc' }, select: NOTE_FIELDS });
      });
      return { data: jobNote(saved, userId) };
    });
  }

  /** JB-15. The miles driven and extra costs of this technician for the job. They bill nothing by themselves: the office reads them with the closeout. */
  async saveTravel(userId: string, id: string, dto: JobTravelDto) {
    const { employee, a } = await this.own(userId, id);
    assertNotClientRecord('JOB', a.workOrder);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (a.status !== 'ACCEPTED') throw new ConflictException({ code: 'INVALID_STATE', message: 'Accept the job before adding miles or costs to it.' });
      const extraCosts = dto.extraCosts?.map(({ item, amount }) => ({ item: item.trim(), amount }));
      return this.flow.run(async (tx) => {
        await this.flow.lock(tx, a.workOrderId);
        const review = await tx.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId }, select: { status: true } });
        if (review?.status === 'ACCEPTED') throw new ConflictException({ code: 'INVALID_STATE', message: 'This closeout is already accepted, so it can no longer be changed.' });
        const row = await tx.dispatchAssignment.update({ where: { id }, data: { mileage: dto.mileage, extraCosts } });
        const now = travelOf(row);
        await this.flow.note(tx, a.workOrderId, TRAVEL, technicianUser(userId), { new: { technician: employeeName(employee), mileage: now.mileage, extraCostsTotal: now.extraCostsTotal } });
        return { data: now };
      });
    });
  }

  // ── Closeout & sales ticket ──
  private async ticketFor(workOrderId: string, employeeId: string) {
    return this.prisma.salesTicket.findFirst({ where: { workOrderId, employeeId }, orderBy: { createdAt: 'desc' }, include: { officeLines: OFFICE_LINES, liveInvoice: true } });
  }

  /** Vendor POs on the job. One PO can be several item rows; its total is counted the way the office counts it. */
  private async vendorPos(workOrderId: string) {
    const rows = await this.prisma.purchaseOrder.findMany({ where: { workOrderId }, orderBy: [{ poDate: 'asc' }, { code: 'asc' }] });
    const byPo = new Map<string, typeof rows>();
    for (const row of rows) {
      const code = row.poNumber?.trim() || row.submissionNumber?.trim() || row.code;
      byPo.set(code, [...(byPo.get(code) ?? []), row]);
    }
    return [...byPo].map(([code, lines]) => ({
      code,
      amount: lines.some((l) => l.lineTotal != null || (l.quantity != null && l.unitPrice != null)) ? poTotal(lines) : null,
    }));
  }

  /** Signatures on the job's submitted forms: the sign-off, plus every answered signature field. */
  private async formSignatures(workOrderId: string) {
    const subs = await this.prisma.safetyFormSubmission.findMany({
      where: { workOrderId, status: { in: ['SUBMITTED', 'LOCKED'] } },
      select: { values: true, meta: true, form: { select: { definition: true } } },
    });
    return subs.reduce((count, s) => {
      const meta = (s.meta ?? {}) as { signatureUrl?: unknown; definition?: { sections?: { fields?: { key?: string; type?: string }[] }[] } };
      const sections = meta.definition?.sections ?? normalizeDefinition(s.form.definition).sections;
      const values = (s.values ?? {}) as Record<string, unknown>;
      const fields = sections.flatMap((x) => x.fields ?? []).filter((f) => f.type === 'SIGNATURE' && f.key && values[f.key]);
      return count + fields.length + (meta.signatureUrl ? 1 : 0);
    }, 0);
  }

  /** Clocked minutes on the job. Pauses count as clocked, non-billable time; an open shift counts once it is closed. */
  async labor(employeeId: string, workOrderCode: string) {
    const entries = await this.prisma.timeEntry.findMany({ where: { employeeId, workOrderCode, archivedAt: null, duplicateOfId: null } });
    const pauses = await this.prisma.timeEntryPause.findMany({ where: { timeEntryId: { in: entries.map((t) => t.id) }, endedAt: { not: null } } });
    let worked = 0;
    let billable = 0;
    for (const t of entries) {
      const hours = num(t.hours);
      worked += hours;
      billable += Math.min(hours, num(t.billableHours ?? (t.billable ? hours - num(t.nonBillableHours) : 0)));
    }
    const closed = new Set(entries.filter((t) => shiftInstants(t).clockOutAt).map((t) => t.id));
    const paused = pauses.filter((p) => closed.has(p.timeEntryId)).reduce((s, p) => s + (p.endedAt!.getTime() - p.startedAt.getTime()) / 60000, 0);
    const totalMinutes = Math.round(worked * 60 + paused);
    const billableMinutes = Math.round(Math.max(0, billable) * 60);
    return { hoursWorked: +worked.toFixed(2), totalMinutes, billableMinutes, nonBillableMinutes: totalMinutes - billableMinutes };
  }

  /** CO-1 */
  async closeout(userId: string, id: string) {
    const { employee, a } = await this.own(userId, id);
    const [labor, ticket, review, progress, coverage, purchaseOrders, formSignatures, photos] = await Promise.all([
      this.labor(employee.id, a.workOrder.code),
      this.ticketFor(a.workOrderId, employee.id),
      this.prisma.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId } }),
      this.link.formProgress([a.workOrderId]),
      handoffCoverageForWorkOrder(this.prisma, a.workOrder.code),
      this.vendorPos(a.workOrderId),
      this.formSignatures(a.workOrderId),
      linkedWorkOrderPhotos(this.prisma, a.workOrder.code),
    ]);
    const forms = progress.get(a.workOrderId) ?? { required: 0, submitted: 0, missing: [] };
    const { missing } = forms;
    const packet = ticket ? packetOf(ticket) : {};
    const salesTicket = ticket
      ? { id: ticket.id, code: ticket.code, status: ticket.status, amount: num(ticket.submittedValue), total: ticketValue(ticket), verifiedBy: packet.verifiedBy ?? null, verifiedAt: packet.verifiedAt ?? null }
      : coverage.salesTicket
        ? { id: coverage.salesTicket.code, code: coverage.salesTicket.code, status: 'SUBMITTED', amount: null, total: null, verifiedBy: null, verifiedAt: null }
        : null;
    const flagged = [
      ...missing.map((m) => ({ code: 'FORM_MISSING', message: `${m} not submitted` })),
      ...(salesTicket ? [] : [{ code: 'SALES_TICKET_MISSING', message: 'Sales ticket not created' }]),
      ...(ticket?.status === 'RETURNED' ? [{ code: 'SALES_TICKET_RETURNED', message: 'Sales ticket needs correction' }] : []),
    ];
    return {
      data: {
        workOrderCode: a.workOrder.code,
        status: review ? review.status : 'NOT_SUBMITTED',
        customer: a.workOrder.customer.name,
        location: a.workOrder.location?.name ?? null,
        jobDate: isoDate(a.scheduledDate),
        assignedTech: employeeName(employee),
        ...labor,
        truck: employee.assignedTruck,
        // `truck` is the technician's usual one; this is the one of this job.
        jobTruck: a.truckName,
        // What the technician entered (saveTravel); null until then, never guessed. Missing miles do not stop the closeout.
        ...travelOf(a),
        purchaseOrder: purchaseOrders[0] ?? null,
        purchaseOrders,
        salesTicket,
        formsRequired: forms.required,
        formsSubmitted: forms.submitted,
        formsMissing: missing,
        photoCount: photos.filter(notSignature).length,
        signatureCount: formSignatures + photos.filter((p) => !notSignature(p)).length,
        flaggedItems: flagged,
        canSubmit: flagged.length === 0,
        photos,
      },
    };
  }

  /** CO-2 */
  async submitCloseout(userId: string, id: string, dto: CloseoutDto) {
    const { employee, a } = await this.own(userId, id);
    assertNotClientRecord('JOB', a.workOrder);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const accepted = () => new ConflictException({ code: 'INVALID_STATE', message: 'This closeout is already accepted, so it can no longer be changed.' });
      const before = await this.prisma.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId }, select: { status: true } });
      if (before?.status === 'ACCEPTED') throw accepted();
      const summary = (await this.closeout(userId, id)).data;
      if (!summary.canSubmit) {
        throw new UnprocessableEntityException({ code: 'CLOSEOUT_INCOMPLETE', message: 'Closeout has blocking items.', details: { items: summary.flaggedItems } });
      }
      const signatureUrl = await this.ctx.fileUrl('closeout', undefined, dto.signature);
      const ticket = await this.ticketFor(a.workOrderId, employee.id);
      const data = {
        customerId: a.workOrder.customerId,
        submittedById: employee.id,
        serviceDate: a.scheduledDate,
        locationLabel: a.workOrder.location?.name,
        status: 'PENDING' as const,
        // When this round was sent; the rounds before keep their own time in the job's history.
        submittedAt: new Date(),
        // The technician's notes; a resubmission clears the reviewer's earlier decision note.
        submissionNote: dto.notes ?? null,
        decisionNote: null,
        salesTicketId: ticket?.id,
        salesTotal: ticket ? ticketValue(ticket) : undefined,
      };
      // The closeout, its round in the job's history and the job's step are saved together. Whoever else writes to
      // this job's closeout (another technician, the office deciding) waits for the lock, so nothing is read stale.
      return this.flow.run(async (tx) => {
        await this.flow.lock(tx, a.workOrderId);
        const user = technicianUser(userId);
        const current = await tx.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId }, select: { id: true, status: true, submittedById: true, submissionNote: true, photos: true } });
        if (current?.status === 'ACCEPTED') throw accepted();
        const sent = (await this.flow.closeoutRounds(tx, a.workOrderId)).filter((step) => step.action === 'CLOSEOUT_SENT').length;
        const signatures = Array.isArray(current?.photos) ? (current.photos as Array<{ label?: string }>) : [];
        const name = employee.displayName ?? `${employee.firstName} ${employee.lastName}`;

        // A second technician, while the first one's closeout is with the office: theirs is added, never put in its place.
        if (current && current.status !== 'RETURNED' && current.submittedById && current.submittedById !== employee.id) {
          await tx.closeoutReview.update({
            where: { id: current.id },
            data: {
              submissionNote: dto.notes?.trim() ? [current.submissionNote, `${name}: ${dto.notes.trim()}`].filter(Boolean).join('\n\n') : undefined,
              photos: signatureUrl ? ([...signatures, { label: `Signature, ${name}`, locked: true, url: signatureUrl }] as Prisma.InputJsonValue) : undefined,
            },
          });
          await this.flow.note(tx, a.workOrderId, 'CLOSEOUT_ADDED', user, { new: { round: sent || 1, ...roundNote(dto.notes) } });
          return { data: { id: current.id, status: 'SUBMITTED' } };
        }

        // Sent again after a return: the round before stays in the history with its note and the office's reason,
        // and its signature stays with the closeout under the number of its round.
        const kept = signatureUrl ? signatures.map((photo) => (photo.label === 'Signature' ? { ...photo, label: `Signature, round ${sent || 1}` } : photo)) : [];
        const photos = signatureUrl ? ([...kept, { label: 'Signature', locked: true, url: signatureUrl }] as Prisma.InputJsonValue) : undefined;
        let closeoutId = current?.id;
        if (!current) closeoutId = (await tx.closeoutReview.create({ data: { workOrderId: a.workOrderId, ...data, photos } })).id;
        else {
          // The status check and the write are one query.
          const { count } = await tx.closeoutReview.updateMany({ where: { id: current.id, status: { not: 'ACCEPTED' } }, data: { ...data, photos } });
          if (!count) throw accepted();
          // Sent again, by whoever: "returned" is answered for the technician it went back to.
          await settle(tx, [current.submittedById], [`co:${current.id}`]);
        }
        const round = { round: sent + 1, ...roundNote(dto.notes) };
        // A held job keeps its closeout and stays held; the round is written down all the same.
        const moved = await this.flow.tryMove(tx, a.workOrderId, 'CLOSEOUT_SENT', { by: 'TECHNICIAN', user, new: round });
        if (!moved) await this.flow.note(tx, a.workOrderId, 'CLOSEOUT_SENT', user, { new: round });
        return { data: { id: closeoutId!, status: 'SUBMITTED' } };
      });
    });
  }

  /** CO-3 */
  async closeoutStatus(userId: string, id: string) {
    const { a } = await this.own(userId, id);
    const r = await this.prisma.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId }, include: { submittedBy: true } });
    if (!r) return { data: { status: 'NOT_SUBMITTED', workOrderCode: a.workOrder.code, flaggedItems: [] } };
    const status = r.status === 'ACCEPTED' ? 'APPROVED' : r.status === 'RETURNED' ? 'NEEDS_REVIEW' : 'SUBMITTED';
    // Returned or on hold: what the job still misses now and what the office's checks say about it (hours, purchase
    // orders), next to the office's own words. An accepted one keeps the office's flags; the technician has nothing
    // left to do about them.
    const open = r.status === 'RETURNED' || r.status === 'HELD';
    const review = { ...r, workOrder: a.workOrder };
    const checks = open && isLive(review) ? ((await livePackets(this.prisma, [review], false)).get(r.id)?.flags ?? []) : null;
    const flaggedItems = checks
      ? [...(await this.closeout(userId, id)).data.flaggedItems, ...checks.filter((flag) => flag.code !== 'FORM_MISSING')]
      : r.status === 'ACCEPTED' ? [] : ((r.flags as unknown[] | null) ?? []);
    // Closeouts sent again before the row kept the time of its last round still have the first one: the round knows.
    const sent = (await this.flow.closeoutRounds(this.prisma, a.workOrderId)).filter((step) => step.action === 'CLOSEOUT_SENT').at(-1);
    return {
      data: {
        status, workOrderCode: a.workOrder.code, decisionNote: r.decisionNote, flaggedItems,
        submittedAt: sent?.at ?? r.submittedAt, submittedBy: r.submittedBy && employeeName(r.submittedBy), notes: r.submissionNote,
        onHold: r.status === 'HELD',
        // Sent again: the answer to the round before is no longer this one's.
        decidedAt: r.status === 'PENDING' ? null : r.decidedAt, decidedBy: r.status === 'PENDING' ? null : r.decidedByName,
      },
    };
  }

  private async writeTicket(userId: string, id: string, dto: SalesTicketDto, mode: 'create' | 'correct') {
    const { employee, a } = await this.own(userId, id);
    assertNotClientRecord('JOB', a.workOrder);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const lineItems = dto.lineItems.map(fieldLine);
      const value = linesTotal(lineItems);
      const time = hourly(lineItems);
      const existing = await this.ticketFor(a.workOrderId, employee.id);
      if (mode === 'create' && existing) throw new ConflictException({ code: 'ALREADY_EXISTS', message: 'A sales ticket already exists. Use PUT to correct it.' });
      if (mode === 'correct' && !existing) throw new ConflictException({ code: 'NOT_FOUND', message: 'No sales ticket to correct.' });
      const locked = existing && fieldLockReason(existing);
      if (locked) throw new ConflictException({ code: 'INVALID_STATE', message: locked });
      const common = {
        serviceItem: dto.lineItems.map((l) => l.item).join(', ').slice(0, 250) || 'Service',
        submittedRate: time.rate,
        submittedHours: time.hours,
        submittedValue: value,
      };
      const verifiedBy = employeeName(employee);
      const verifiedAt = new Date().toISOString();
      const start = dto.details?.serviceStart;
      if (start && dto.details?.serviceEnd && dto.details.serviceEnd < start) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The service cannot end before it starts.', details: { serviceEnd: ['Choose the start date or a later day.'] } });
      // What the phone leaves out of a correction stays as it was sent before.
      const sent = existing ? sentForm(packetOf(existing)) : {};
      const form = {
        details: dto.details ? { ...dto.details } : (sent.details ?? null),
        locationSignUrl: (await this.ctx.fileUrl('tickets', undefined, dto.locationSign && imageFile(dto.locationSign))) ?? sent.locationSignUrl ?? null,
        signatureUrl: (await this.ctx.fileUrl('tickets', undefined, dto.signature && imageFile(dto.signature))) ?? sent.signatureUrl ?? null,
      };
      const detail = { lineItems, notes: dto.notes ?? null, verifiedBy, verifiedAt, fieldForm: form };
      let t: { id: string; code: string; status: string };
      if (existing) {
        // A discount is about the job, so it stays. A correction was about the lines that are replaced now, so it comes off:
        // left on, the same mistake would be corrected twice. The version kept below has both.
        const office = officeLinesOf(existing).map((line) => ({ ...line, kept: line.kind === 'DISCOUNT' }));
        const off = office.filter((line) => !line.kept);
        // The office's packet (audit notes, POs) stays; only the technician's lines and notes are replaced.
        const audit = [
          verifiedBy,
          `$${num(existing.submittedValue).toFixed(2)} -> $${value.toFixed(2)}`,
          existing.returnNote && `Returned for: ${existing.returnNote}`,
          off.length && `Office corrections taken off: ${off.map((line) => line.reason).join('; ')}`,
        ].filter(Boolean).join(' - ');
        const old = packetOf(existing);
        const packet: Record<string, unknown> = { ...withAudit(existing, 'Corrected by Technician', audit), ...detail };
        delete packet.lines;
        // Only if nobody changed the ticket since it was read: an approval or audit note made meanwhile is never overwritten.
        await this.prisma.$transaction(async (tx) => {
          const { count } = await tx.salesTicket.updateMany({
            where: { id: existing.id, updatedAt: existing.updatedAt },
            data: {
              ...common, detailPacket: packet as Prisma.InputJsonValue, status: 'SUBMITTED', adjustedValue: valueWith(value, office.filter((line) => line.kept)),
              // It waits for the office again. What was asked is answered, and stays with the version it was about.
              approvalStatus: 'PENDING_REVIEW', workflowStep: null, returnNote: null, corrections: Prisma.DbNull, dueBackBy: null, returnedAt: null, returnedByName: null, returnedById: null,
            },
          });
          if (!count) throw new ConflictException({ code: 'INVALID_STATE', message: 'The office just changed this ticket. Open it again and retry.' });
          await tx.salesTicketVersion.create({
            data: {
              salesTicketId: existing.id,
              version: (await tx.salesTicketVersion.count({ where: { salesTicketId: existing.id } })) + 1,
              sentAt: typeof old.verifiedAt === 'string' ? new Date(old.verifiedAt) : existing.createdAt,
              sentByName: typeof old.verifiedBy === 'string' ? old.verifiedBy : null,
              lines: ticketLines(old) ?? [],
              notes: typeof old.notes === 'string' ? old.notes : null,
              submittedValue: existing.submittedValue,
              officeLines: office,
              total: ticketValue(existing),
              ...(existing.status === 'RETURNED'
                ? { returnedAt: existing.returnedAt, returnedByName: existing.returnedByName, returnNote: existing.returnNote, corrections: existing.corrections ?? undefined, dueBackBy: existing.dueBackBy }
                : {}),
            },
          });
          if (off.length) await tx.salesTicketOfficeLine.updateMany({ where: { id: { in: off.map((line) => line.id) } }, data: { removedAt: new Date(verifiedAt), removedByName: verifiedBy } });
        });
        t = { id: existing.id, code: existing.code, status: 'SUBMITTED' };
      } else {
        // The ticket and the job's time that now belongs to it are saved together.
        t = await this.prisma.$transaction(async (tx) => {
          const made = await tx.salesTicket.create({
            data: { code: `ST-M-${Date.now().toString(36).toUpperCase()}`, workOrderId: a.workOrderId, customerId: a.workOrder.customerId, employeeId: employee.id, ...common, detailPacket: detail },
          });
          await tieJobTime(tx, a.workOrderId);
          return made;
        });
      }
      await this.prisma.mobileNotification.updateMany({ where: { userId, type: 'SALES_TICKET_NEEDS_CORRECTION', dedupeKey: { startsWith: `st:${t.id}` } }, data: { resolved: true } });
      return { data: { id: t.id, code: t.code, status: t.status, amount: value, verifiedBy, verifiedAt } };
    });
  }

  /** ST-3. The ticket with its lines and, when the office sent it back, what to correct. */
  async ticket(userId: string, id: string) {
    const { employee, a } = await this.own(userId, id);
    const t = await this.ctx.mustFind(this.ticketFor(a.workOrderId, employee.id), 'Sales ticket');
    const packet = packetOf(t);
    const lines = ticketLines(packet) ?? [];
    const form = sentForm(packet);
    return {
      data: {
        id: t.id, code: t.code, status: t.status, workOrderCode: a.workOrder.code, customer: a.workOrder.customer.name,
        lineItems: lines.map((line) => ({ item: line.item, hours: line.qty, rate: line.rate, amount: line.amount, unit: line.unit ?? null })),
        details: form.details ?? null, locationSignUrl: form.locationSignUrl ?? null, signatureUrl: form.signatureUrl ?? null,
        notes: typeof packet.notes === 'string' ? packet.notes : null,
        amount: num(t.submittedValue), verifiedBy: packet.verifiedBy ?? null, verifiedAt: packet.verifiedAt ?? null,
        // The office's own corrections and discounts, and what the ticket comes to with them; `amount` is the technician's lines.
        officeLines: officeLinesOf(t).map(({ kind, label, amount, reason, by, at }) => ({ kind, label, amount, reason, by, at })),
        total: ticketValue(t),
        // 1 is what was sent first; one more each time it was sent again.
        version: (await this.prisma.salesTicketVersion.count({ where: { salesTicketId: t.id } })) + 1,
        canCorrect: !fieldLockReason(t),
        returned: t.status === 'RETURNED'
          ? { at: t.returnedAt, by: t.returnedByName, note: t.returnNote, dueBackBy: t.dueBackBy, corrections: Array.isArray(t.corrections) ? t.corrections : [] }
          : null,
      },
    };
  }

  /** ST-1 */
  createTicket(userId: string, id: string, dto: SalesTicketDto) { return this.writeTicket(userId, id, dto, 'create'); }
  /** ST-2 */
  correctTicket(userId: string, id: string, dto: SalesTicketDto) { return this.writeTicket(userId, id, dto, 'correct'); }
}
