import { BadRequestException, ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertNotClientRecord } from '../common/client-record';
import { JobFlowService, technicianUser } from '../crm/work-orders/job-flow.service';
import { linkedWorkOrderPhotos, linkedWorkOrderPhotosMap } from '../common/r2-media';
import { fieldLine, linesTotal, withAudit } from '../operations/common/ticket-packet';
import { fieldLockReason } from '../operations/sales-tickets/sales-tickets.service';
import { PrismaService } from '../prisma/prisma.service';
import { handoffCoverageForWorkOrder } from '../settings/form-handoff.filings';
import { CloseoutDto, DeclineDto, JobsQuery, NoteDto, SalesTicketDto } from './dto/mobile.dto';
import { MobileContext, dateOnly, haversineMeters, isoDate, num } from './mobile-context.service';
import { MobileSettingsLink } from './mobile-settings-link.service';

const include = { workOrder: { include: { customer: true, location: true } } } satisfies Prisma.DispatchAssignmentInclude;
type Row = Prisma.DispatchAssignmentGetPayload<{ include: typeof include }>;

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
      jobType: a.jobType,
    };
  }

  /** JB-1 */
  async list(userId: string, q: JobsQuery) {
    const { employee: e } = await this.ctx.actor(userId);
    const today = dateOnly(new Date());
    const week = new Date(today.getTime() - 7 * 86_400_000);
    const tab = q.tab ?? 'ASSIGNED';
    const base: Prisma.DispatchAssignmentWhereInput = { employeeId: e.id };
    const where: Prisma.DispatchAssignmentWhereInput =
      tab === 'ASSIGNED' ? { ...base, status: 'POSTED' }
      : tab === 'ACCEPTED' ? { ...base, status: 'ACCEPTED', scheduledDate: { gte: today } }
      : tab === 'RECENT' ? { ...base, scheduledDate: { gte: week, lte: today }, status: { in: ['ACCEPTED', 'DECLINED', 'REASSIGNED', 'CANCELLED'] } }
      : { ...base, status: 'ACCEPTED', workOrder: { closeoutReviews: { some: {} } } };
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const [rows, total] = await Promise.all([
      this.prisma.dispatchAssignment.findMany({ where, include, orderBy: { scheduledDate: tab === 'ASSIGNED' || tab === 'ACCEPTED' ? 'asc' : 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.dispatchAssignment.count({ where }),
    ]);
    const photos = await linkedWorkOrderPhotosMap(this.prisma, rows.map((row) => row.workOrder.code));
    return {
      data: {
        items: rows.map((row) => ({ ...this.card(row), photos: photos.get(row.workOrder.code) ?? [] })),
        page,
        pageSize,
        total,
      },
    };
  }

  private async own(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    const a = await this.ctx.mustFind(this.prisma.dispatchAssignment.findFirst({ where: { id, employeeId: employee.id }, include }), 'Job');
    return { employee, a };
  }

  /** JB-2 */
  async detail(userId: string, id: string) {
    const { employee, a } = await this.own(userId, id);
    const [profile, supervisor] = await Promise.all([
      this.prisma.mobileProfile.findUnique({ where: { userId } }),
      employee.supervisorId ? this.prisma.employee.findUnique({ where: { id: employee.supervisorId }, include: { user: { select: { phone: true } } } }) : null,
    ]);
    const loc = a.workOrder.location;
    const dist = profile?.homeLat != null && loc?.latitude != null && loc.longitude != null
      ? Math.round(haversineMeters(profile.homeLat, profile.homeLng!, loc.latitude, loc.longitude)) : null;
    const parsedRadius = parseFloat(loc?.geofenceRadius ?? '');
    const geoFt = Number.isFinite(parsedRadius) && parsedRadius > 0 ? parsedRadius : 500;
    const expired = a.status === 'POSTED' && a.scheduledDate < dateOnly(new Date());
    const photos = await linkedWorkOrderPhotos(this.prisma, a.workOrder.code);
    return {
      data: {
        ...this.card(a),
        photos,
        outcome: expired ? 'EXPIRED' : a.status === 'ACCEPTED' ? 'ACCEPTED' : a.status === 'DECLINED' ? 'DECLINED' : a.status === 'REASSIGNED' ? 'REASSIGNED' : null,
        notes: a.notes ?? a.workOrder.notes,
        site: loc ? { name: loc.name, county: loc.county, state: loc.state, lat: loc.latitude, lng: loc.longitude, geofenceRadiusFeet: geoFt, geofenceRadiusMeters: Math.round(geoFt / 3.28084), gpsRequired: loc.gpsRequired, accessNotes: loc.accessNotes, musterPoint: loc.musterPoint, siteContact: loc.siteContact } : null,
        h2sRequired: /h2s/i.test(`${a.workOrder.title ?? ''} ${a.workOrder.notes ?? ''} ${a.notes ?? ''}`),
        certificationWarning: a.conflictKind === 'CERT' ? a.conflictLabel : null,
        distanceFromHomeMeters: dist,
        supervisor: supervisor ? { name: `${supervisor.firstName} ${supervisor.lastName}`, phone: supervisor.user?.phone ?? null } : null,
        respondBy: a.status === 'POSTED' ? a.scheduledDate : null,
      },
    };
  }

  /** JB-3 */
  async accept(userId: string, id: string, clientRequestId?: string) {
    const { a } = await this.own(userId, id);
    return this.ctx.idempotent(userId, clientRequestId, async () => {
      if (a.status !== 'POSTED') throw new ConflictException({ code: 'INVALID_STATE', message: `Job is ${a.status}, not awaiting a response.` });
      const now = new Date();
      // The job must still be open to work (not held, cancelled or finished), and only one answer counts.
      await this.flow.run(async (tx) => {
        await this.flow.move(tx, a.workOrderId, 'ACCEPT', { by: 'TECHNICIAN', user: technicianUser(userId) });
        const { count } = await tx.dispatchAssignment.updateMany({
          where: { id, status: 'POSTED' },
          data: { status: 'ACCEPTED', acceptedAt: now, responseMinutes: a.postedAt ? Math.max(0, Math.round((now.getTime() - a.postedAt.getTime()) / 60000)) : null },
        });
        if (!count) throw new ConflictException({ code: 'INVALID_STATE', message: 'This job is no longer awaiting a response.' });
      });
      return { data: { assignmentId: id, status: 'ACCEPTED', acceptedAt: now } };
    });
  }

  /** JB-4 */
  async decline(userId: string, id: string, dto: DeclineDto) {
    const { a } = await this.own(userId, id);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (a.status !== 'POSTED') throw new ConflictException({ code: 'INVALID_STATE', message: `Job is ${a.status}, not awaiting a response.` });
      if (dto.reason === 'OTHER' && !dto.notes?.trim()) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Notes are required for OTHER.', details: { notes: 'Required' } });
      const updated = await this.prisma.dispatchAssignment.update({
        where: { id },
        data: { status: 'DECLINED', declinedAt: new Date(), declineReason: dto.notes ? `${dto.reason}: ${dto.notes}` : dto.reason },
      });
      return { data: { assignmentId: id, status: updated.status, declinedAt: updated.declinedAt } };
    });
  }

  /** JB-7 */
  async requestHelp(userId: string, id: string, dto: NoteDto) {
    const { employee, a } = await this.own(userId, id);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const row = await this.prisma.supervisorMessage.create({
        data: { userId, employeeId: employee.id, supervisorId: employee.supervisorId, kind: 'JOB_HELP', subject: a.workOrder.code, body: dto.note ?? 'Help requested', workOrderId: a.workOrderId },
      });
      return { data: { id: row.id, sentAt: row.createdAt } };
    });
  }

  // ── Closeout & sales ticket ──
  private async ticketFor(workOrderId: string, employeeId: string) {
    return this.prisma.salesTicket.findFirst({ where: { workOrderId, employeeId }, orderBy: { createdAt: 'desc' } });
  }

  private requiredFormsMissing(workOrderId: string, customerId: string) {
    return this.link.missingFormNames(workOrderId, customerId);
  }

  /** CO-1 */
  async closeout(userId: string, id: string) {
    const { employee, a } = await this.own(userId, id);
    const [entries, ticket, review, missing, coverage] = await Promise.all([
      this.prisma.timeEntry.findMany({ where: { employeeId: employee.id, workOrderCode: a.workOrder.code } }),
      this.ticketFor(a.workOrderId, employee.id),
      this.prisma.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId } }),
      this.requiredFormsMissing(a.workOrderId, a.workOrder.customerId),
      handoffCoverageForWorkOrder(this.prisma, a.workOrder.code),
    ]);
    const salesTicket = ticket
      ? { id: ticket.id, code: ticket.code, status: ticket.status, amount: num(ticket.submittedValue) }
      : coverage.salesTicket
        ? { id: coverage.salesTicket.code, code: coverage.salesTicket.code, status: 'SUBMITTED', amount: null }
        : null;
    const flagged = [
      ...missing.map((m) => ({ code: 'FORM_MISSING', message: `${m} not submitted` })),
      ...(salesTicket ? [] : [{ code: 'SALES_TICKET_MISSING', message: 'Sales ticket not created' }]),
    ];
    return {
      data: {
        workOrderCode: a.workOrder.code,
        status: review ? review.status : 'NOT_SUBMITTED',
        hoursWorked: entries.reduce((s, t) => s + num(t.hours), 0),
        salesTicket,
        formsMissing: missing,
        flaggedItems: flagged,
        canSubmit: flagged.length === 0,
        photos: await linkedWorkOrderPhotos(this.prisma, a.workOrder.code),
      },
    };
  }

  /** CO-2 */
  async submitCloseout(userId: string, id: string, dto: CloseoutDto) {
    const { employee, a } = await this.own(userId, id);
    assertNotClientRecord('JOB', a.workOrder);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const accepted = () => new ConflictException({ code: 'INVALID_STATE', message: 'This closeout is already accepted, so it can no longer be changed.' });
      const current = await this.prisma.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId }, select: { id: true, status: true } });
      if (current?.status === 'ACCEPTED') throw accepted();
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
        // The technician's notes; a resubmission clears the reviewer's earlier decision note.
        submissionNote: dto.notes ?? null,
        decisionNote: null,
        salesTicketId: ticket?.id,
        salesTotal: ticket ? ticket.submittedValue : undefined,
        photos: signatureUrl ? [{ label: 'Signature', locked: true, url: signatureUrl }] : undefined,
      };
      // The closeout and the job's step are saved together. A held job keeps its closeout and stays held.
      return this.flow.run(async (tx) => {
        let closeoutId = current?.id;
        if (!current) closeoutId = (await tx.closeoutReview.create({ data: { workOrderId: a.workOrderId, ...data } })).id;
        else {
          // The status check and the write are one query: the office may accept it meanwhile.
          const { count } = await tx.closeoutReview.updateMany({ where: { id: current.id, status: { not: 'ACCEPTED' } }, data });
          if (!count) throw accepted();
        }
        await this.flow.tryMove(tx, a.workOrderId, 'CLOSEOUT_SENT', { by: 'TECHNICIAN', user: technicianUser(userId), new: { resent: Boolean(current) } });
        return { data: { id: closeoutId!, status: 'SUBMITTED' } };
      });
    });
  }

  /** CO-3 */
  async closeoutStatus(userId: string, id: string) {
    const { a } = await this.own(userId, id);
    const r = await this.prisma.closeoutReview.findUnique({ where: { workOrderId: a.workOrderId } });
    if (!r) return { data: { status: 'NOT_SUBMITTED', flaggedItems: [] } };
    const status = r.status === 'ACCEPTED' ? 'APPROVED' : r.status === 'RETURNED' ? 'NEEDS_REVIEW' : 'SUBMITTED';
    return { data: { status, decisionNote: r.decisionNote, flaggedItems: (r.flags as unknown[]) ?? [] } };
  }

  private async writeTicket(userId: string, id: string, dto: SalesTicketDto, mode: 'create' | 'correct') {
    const { employee, a } = await this.own(userId, id);
    assertNotClientRecord('JOB', a.workOrder);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const hours = dto.lineItems.reduce((s, l) => s + l.hours, 0);
      const lineItems = dto.lineItems.map(fieldLine);
      const value = linesTotal(lineItems);
      const existing = await this.ticketFor(a.workOrderId, employee.id);
      if (mode === 'create' && existing) throw new ConflictException({ code: 'ALREADY_EXISTS', message: 'A sales ticket already exists. Use PUT to correct it.' });
      if (mode === 'correct' && !existing) throw new ConflictException({ code: 'NOT_FOUND', message: 'No sales ticket to correct.' });
      const locked = existing && fieldLockReason(existing);
      if (locked) throw new ConflictException({ code: 'INVALID_STATE', message: locked });
      const first = dto.lineItems[0];
      const common = {
        serviceItem: dto.lineItems.map((l) => l.item).join(', ').slice(0, 250) || 'Service',
        submittedRate: first?.rate ?? 0,
        submittedHours: +hours.toFixed(1),
        submittedValue: value,
      };
      const detail = { lineItems, notes: dto.notes ?? null };
      let t: { id: string; code: string; status: string };
      if (existing) {
        // The office's packet (audit notes, corrections, POs) stays; only the technician's lines and notes are replaced.
        const audit = [
          employee.displayName ?? `${employee.firstName} ${employee.lastName}`,
          `$${num(existing.submittedValue).toFixed(2)} -> $${value.toFixed(2)}`,
          existing.returnNote && `Returned for: ${existing.returnNote}`,
        ].filter(Boolean).join(' - ');
        const packet: Record<string, unknown> = { ...withAudit(existing, 'Corrected by Technician', audit), ...detail };
        delete packet.lines;
        // Only if nobody changed the ticket since it was read: an approval or audit note made meanwhile is never overwritten.
        const { count } = await this.prisma.salesTicket.updateMany({
          where: { id: existing.id, updatedAt: existing.updatedAt },
          data: { ...common, detailPacket: packet as Prisma.InputJsonValue, status: 'SUBMITTED', returnNote: null },
        });
        if (!count) throw new ConflictException({ code: 'INVALID_STATE', message: 'The office just changed this ticket. Open it again and retry.' });
        t = { id: existing.id, code: existing.code, status: 'SUBMITTED' };
      } else {
        t = await this.prisma.salesTicket.create({
          data: { code: `ST-M-${Date.now().toString(36).toUpperCase()}`, workOrderId: a.workOrderId, customerId: a.workOrder.customerId, employeeId: employee.id, ...common, detailPacket: detail },
        });
      }
      await this.prisma.mobileNotification.updateMany({ where: { userId, type: 'SALES_TICKET_NEEDS_CORRECTION', dedupeKey: { startsWith: `st:${t.id}` } }, data: { resolved: true } });
      return { data: { id: t.id, code: t.code, status: t.status, amount: value } };
    });
  }

  /** ST-1 */
  createTicket(userId: string, id: string, dto: SalesTicketDto) { return this.writeTicket(userId, id, dto, 'create'); }
  /** ST-2 */
  correctTicket(userId: string, id: string, dto: SalesTicketDto) { return this.writeTicket(userId, id, dto, 'correct'); }
}
