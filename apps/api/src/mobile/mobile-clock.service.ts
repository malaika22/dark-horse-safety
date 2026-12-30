import { BadRequestException, ConflictException, HttpException, Injectable } from '@nestjs/common';
import { Prisma, TimeEntry, TimeEntryCategory } from '@prisma/client';
import { NOT_CLIENT, isClientRecord } from '../common/client-record';
import { nextCode } from '../common/services/next-code';
import { JobFlowService, jobOnHold, technicianUser } from '../crm/work-orders/job-flow.service';
import { tieJobTime } from '../hr/time-entries/job-time';
import { PrismaService } from '../prisma/prisma.service';
import { ClockInDto, ClockOutDto, GpsExplanationDto, PauseDto, ResumeDto, SyncDto } from './dto/mobile.dto';
import { MILES_PER_METER, MobileContext, dateOnly, employeeName, haversineMeters, hhmm, isoDate, newNote, num } from './mobile-context.service';
import { MobileSettingsLink } from './mobile-settings-link.service';
import { YARD_TZ } from '../common/utils/yard-time.util';
import { shiftInstants } from './shift-instants';
import { DEFAULT_GEOFENCE_FT, effectiveRadius, parseRadiusFt } from '../common/utils/geofence-radius.util';

const FT_PER_M = 3.28084;

/** One typed radius in feet (common/utils/geofence-radius.util), else the 500 ft default. */
export function radiusFt(raw?: string | null) {
  return parseRadiusFt(raw) ?? DEFAULT_GEOFENCE_FT;
}
/** Offline events reach the service without DTO checks, so a note is read defensively. */
const noteText = (note: unknown) => (typeof note === 'string' ? note.trim().slice(0, 500) : '');
/** Pause reasons the office can only judge with an explanation. */
const NOTE_REQUIRED = ['OTHER', 'EQUIPMENT_ISSUE'];
const flagType = (flag: { type: string; eventType: string }) => (flag.eventType === 'CLOCK-IN FROM HOME' ? 'CLOCK_IN_FROM_HOME' : flag.type);
const flagEvent = (flag: { eventType: string }) => (flag.eventType === 'CLOCK-OUT' ? 'CLOCK_OUT' : 'CLOCK_IN');
/** A phone clock may run this far behind the server before a clock-out "before the clock-in" is refused. */
const CLOCK_SKEW_MS = 5 * 60_000;

@Injectable()
export class MobileClockService {
  constructor(private readonly ctx: MobileContext, private readonly prisma: PrismaService, private readonly link: MobileSettingsLink, private readonly flow: JobFlowService) {}

  /** The site's geofence in feet, resolved the same way CRM Route Rules shows it. */
  private async siteRadiusFt(loc: { id: string; customerId: string; geofenceRadius: string | null } | null) {
    if (!loc) return DEFAULT_GEOFENCE_FT;
    const [siteRule, customerRule, customer] = await Promise.all([
      this.prisma.routeRule.findFirst({ where: { locationId: loc.id, archivedAt: null }, orderBy: { updatedAt: 'desc' }, select: { geofenceRadius: true } }),
      this.prisma.routeRule.findFirst({ where: { customerId: loc.customerId, locationId: null, archivedAt: null }, orderBy: { updatedAt: 'desc' }, select: { geofenceRadius: true } }),
      this.prisma.customer.findUnique({ where: { id: loc.customerId }, select: { clockInRadius: true } }),
    ]);
    return effectiveRadius(siteRule?.geofenceRadius, loc.geofenceRadius, customerRule?.geofenceRadius, customer?.clockInRadius).ft;
  }

  private openEntry(employeeId: string) {
    // Never one of the client's own entries: some have no clock-out, and the phone must not close or change them.
    return this.prisma.timeEntry.findFirst({ where: { employeeId, clockOut: null, archivedAt: null, ...NOT_CLIENT.TIME }, orderBy: { createdAt: 'desc' } });
  }

  private async view(entry: TimeEntry | null) {
    if (!entry) return { status: 'CLOCKED_OUT', timeEntryId: null };
    const pause = await this.prisma.timeEntryPause.findFirst({ where: { timeEntryId: entry.id, endedAt: null } });
    return {
      status: pause ? 'PAUSED' : 'CLOCKED_IN',
      timeEntryId: entry.id,
      timeEntryCode: entry.code,
      clockIn: entry.clockIn,
      clockInAt: shiftInstants(entry).clockInAt,
      timeZone: YARD_TZ,
      workDate: isoDate(entry.workDate),
      workOrderCode: entry.workOrderCode,
      customerName: entry.customerName,
      category: entry.category,
      pause: pause ? { id: pause.id, reason: pause.reason, startedAt: pause.startedAt } : null,
    };
  }

  /** CL-1 */
  async status(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    return { data: await this.view(await this.openEntry(employee.id)) };
  }

  /** CL-6 */
  async geofenceCheck(userId: string, workOrderId: string, lat: number, lng: number) {
    const details: Record<string, string> = {};
    if (!workOrderId?.trim()) details.workOrderId = 'workOrderId is required.';
    if (!Number.isFinite(lat)) details.lat = 'lat is required.';
    if (!Number.isFinite(lng)) details.lng = 'lng is required.';
    if (Object.keys(details).length) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'workOrderId, lat, and lng are required.', details });
    }
    await this.ctx.actor(userId);
    const wo = await this.ctx.mustFind(this.prisma.workOrder.findUnique({ where: { id: workOrderId }, include: { location: true } }), 'Work order');
    const loc = wo.location;
    const r = await this.siteRadiusFt(loc);
    if (!loc || loc.latitude == null || loc.longitude == null) {
      return { data: { withinGeofence: null, radiusFeet: r, distanceMeters: null, gpsRequired: loc?.gpsRequired ?? false } };
    }
    const d = haversineMeters(lat, lng, loc.latitude, loc.longitude);
    return { data: { withinGeofence: d * FT_PER_M <= r, radiusFeet: r, distanceMeters: Math.round(d), gpsRequired: loc.gpsRequired } };
  }

  /** CL-2 */
  async clockIn(userId: string, dto: ClockInDto, offline = false) {
    const { employee: e } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (await this.openEntry(e.id)) {
        throw new ConflictException({ code: 'ALREADY_CLOCKED_IN', message: 'You are already clocked in.' });
      }
      const category = (dto.category ?? e.defaultTimeCategory ?? 'REGULAR') as TimeEntryCategory;
      if (category === 'NON_BILLABLE' && !dto.nonBillableReason?.trim()) {
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A reason is required for non-billable time.', details: { nonBillableReason: 'Required' } });
      }
      const at = dto.capturedAt ? new Date(dto.capturedAt) : new Date();
      const wo = dto.workOrderId
        ? await this.prisma.workOrder.findUnique({ where: { id: dto.workOrderId }, include: { customer: true, location: true } })
        : null;
      // Work can't start on a held job. An offline phone couldn't know about the hold and drops a refused event for good,
      // so its clock-in is always kept; the job stays on hold (START is not allowed from there).
      if (wo?.status === 'ON_HOLD' && !offline) {
        const hold = await this.flow.lastHold(this.prisma, wo.id);
        if (!hold || hold.at <= at) throw jobOnHold(wo.code, hold?.reason);
      }
      // Never asked of an offline clock-in, for the same reason.
      const formsMissingBeforeWork = wo && !offline ? await this.link.checkBeforeWork(wo) : [];
      const loc = wo?.location ?? null;
      const hasGps = dto.lat != null && dto.lng != null;
      const jobHasCoords = loc?.latitude != null && loc?.longitude != null;
      const distM = hasGps && jobHasCoords ? haversineMeters(dto.lat!, dto.lng!, loc!.latitude!, loc!.longitude!) : null;
      const r = await this.siteRadiusFt(loc);

      const profile = await this.prisma.mobileProfile.findUnique({ where: { userId } });
      const fromHome =
        hasGps && profile?.homeLat != null && profile.homeLng != null &&
        haversineMeters(dto.lat!, dto.lng!, profile.homeLat, profile.homeLng) * FT_PER_M <= r &&
        distM !== null && distM * FT_PER_M > r;

      let type: 'OUTSIDE_GEOFENCE' | 'GPS_UNAVAILABLE' | null = null;
      if (!hasGps) type = 'GPS_UNAVAILABLE';
      else if (distM !== null && distM * FT_PER_M > r) type = 'OUTSIDE_GEOFENCE';

      const cycleLabel = await this.ctx.cycleLabelFor(at);
      const code = await nextCode(this.prisma, 'timeEntry');
      // The entry and its flags together, so an entry is never flagged with nothing to decide on.
      const { entry, gpsFlag, assignmentFlag } = await this.flow.run(async (tx) => {
        const onJob = wo && (await tx.dispatchAssignment.count({ where: { workOrderId: wo.id, employeeId: e.id, status: { notIn: ['CANCELLED', 'DECLINED', 'REASSIGNED'] } } }));
        const notAssigned = Boolean(wo) && !onJob;
        const made = await tx.timeEntry.create({
          data: {
            code,
            employeeId: e.id,
            workDate: dateOnly(at),
            cycleLabel,
            workOrderShort: wo?.code,
            workOrderCode: wo?.code,
            workOrderId: wo?.id,
            category,
            clockIn: hhmm(at),
            clockInAt: at,
            notes: noteText(dto.note) ? [newNote(noteText(dto.note), at, 'CLOCK_IN')] : undefined,
            source: 'MOBILE',
            billable: category !== 'NON_BILLABLE',
            nonBillableReason: category === 'NON_BILLABLE' ? dto.nonBillableReason : undefined,
            customerName: wo?.customer.name,
            jobLocation: loc?.name,
            jobSiteLabel: loc?.name,
            jobLat: loc?.latitude,
            jobLng: loc?.longitude,
            clockInLat: dto.lat,
            clockInLng: dto.lng,
            clockInDistanceMi: distM !== null ? +(distM * MILES_PER_METER).toFixed(2) : undefined,
            gpsFlagged: type !== null || notAssigned,
            gpsLabel: type || notAssigned ? 'FLAGGED' : 'CLEAR',
            status: 'PENDING',
            editHistory: [{ at: at.toISOString(), what: 'Clocked in (mobile)', actor: employeeName(e) }] as Prisma.InputJsonValue,
          },
        });
        // Time clocked after the job's ticket was made is on that ticket too.
        if (wo) await tieJobTime(tx, wo.id);
        // The first clock-in by someone who is on the job starts it; later ones, and other jobs' states, change nothing.
        if (wo && onJob && !isClientRecord('JOB', wo)) await this.flow.tryMove(tx, wo.id, 'START', { by: 'TECHNICIAN', user: technicianUser(userId) });
        const flag = {
          employeeId: e.id,
          eventAt: at,
          distanceMi: distM !== null ? +(distM * MILES_PER_METER).toFixed(2) : 0,
          geofenceFt: Math.round(r),
          workOrder: wo?.code,
          customer: wo?.customer.name,
          jobLat: loc?.latitude,
          jobLng: loc?.longitude,
          clockLat: dto.lat,
          clockLng: dto.lng,
          timeEntryId: made.id,
        };
        return {
          entry: made,
          gpsFlag: type ? await this.raiseFlag(tx, userId, { ...flag, type, eventType: fromHome ? 'CLOCK-IN FROM HOME' : 'CLOCK-IN' }) : { raised: false },
          assignmentFlag: notAssigned ? await this.raiseFlag(tx, userId, { ...flag, type: 'NOT_ASSIGNED', eventType: 'CLOCK-IN' }) : { raised: false },
        };
      });
      await this.link.recordHeartbeat(e);
      return { data: { ...(await this.view(entry)), gpsFlag, assignmentFlag, formsMissingBeforeWork } };
    });
  }

  /** Saves the flag for the office's review and asks the technician to explain it. */
  private async raiseFlag(tx: Prisma.TransactionClient, userId: string, data: Prisma.HrGpsFlagUncheckedCreateInput) {
    const flag = await tx.hrGpsFlag.create({ data });
    const notAssigned = flag.type === 'NOT_ASSIGNED';
    await this.ctx.notify(tx, userId, {
      thread: `gps:${flag.id}`, type: 'GPS_FLAG_NEEDS_EXPLANATION',
      title: notAssigned ? 'Clock-in needs an explanation' : 'GPS flag needs an explanation',
      body: notAssigned ? `You are not on the crew of ${flag.workOrder}. Add an explanation.` : `Your ${flagEvent(flag) === 'CLOCK_OUT' ? 'clock-out' : 'clock-in'} was flagged. Add an explanation.`,
      actionLabel: 'Explain', reference: { type: 'GPS_FLAG', id: flag.id },
    });
    return { raised: true, id: flag.id, type: flagType(flag), explanationRequired: true };
  }

  private closeOpenPause(entryId: string, at: Date) {
    return this.prisma.timeEntryPause.updateMany({ where: { timeEntryId: entryId, endedAt: null }, data: { endedAt: at } });
  }

  /** CL-3 */
  async clockOut(userId: string, dto: ClockOutDto) {
    const { employee: e } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const entry = await this.openEntry(e.id);
      if (!entry) throw new ConflictException({ code: 'NOT_CLOCKED_IN', message: 'You are not clocked in.' });
      const sent = dto.capturedAt ? new Date(dto.capturedAt) : new Date();
      const startedAt = shiftInstants(entry).clockInAt ?? sent;
      if (sent.getTime() < startedAt.getTime() - CLOCK_SKEW_MS) {
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The clock-out time is before the clock-in time.', details: { capturedAt: 'Must be after the clock-in.' } });
      }
      const at = sent < startedAt ? startedAt : sent;
      await this.closeOpenPause(entry.id, at);
      const pauses = await this.prisma.timeEntryPause.findMany({ where: { timeEntryId: entry.id } });
      const breakMin = pauses.filter((p) => p.reason === 'BREAK').reduce((s, p) => s + Math.round(((p.endedAt ?? at).getTime() - p.startedAt.getTime()) / 60000), 0);
      const pauseMin = pauses.reduce((s, p) => s + Math.round(((p.endedAt ?? at).getTime() - p.startedAt.getTime()) / 60000), 0);

      const out = hhmm(at);
      const total = Math.round((at.getTime() - startedAt.getTime()) / 60000);
      const workMin = Math.max(0, total - pauseMin);
      const hours = +(workMin / 60).toFixed(2);
      const distM = dto.lat != null && dto.lng != null && entry.jobLat != null && entry.jobLng != null
        ? haversineMeters(dto.lat, dto.lng, entry.jobLat, entry.jobLng) : null;

      const wo = entry.workOrderCode
        ? await this.prisma.workOrder.findUnique({ where: { code: entry.workOrderCode }, include: { location: true } })
        : null;
      const noGps = dto.lat == null || dto.lng == null;
      const geofenceFt = noGps ? Math.round(await this.siteRadiusFt(wo?.location ?? null)) : 0;

      const update = {
        where: { id: entry.id },
        data: {
          clockOut: out, clockOutAt: at, hours, workHours: hours,
          billableHours: entry.billable ? hours : 0,
          nonBillableHours: entry.billable ? undefined : hours,
          clockOutLat: dto.lat, clockOutLng: dto.lng,
          clockOutDistanceMi: distM !== null ? +(distM * MILES_PER_METER).toFixed(2) : undefined,
          // Without a position the office reviews the clock-out, as it does a clock-in without one.
          ...(noGps ? { gpsFlagged: true, gpsLabel: 'FLAGGED' } : {}),
          notes: noteText(dto.note) ? ([...((entry.notes as unknown[] | null) ?? []), newNote(noteText(dto.note), at, 'CLOCK_OUT')] as Prisma.InputJsonValue) : undefined,
          editHistory: [...((entry.editHistory as unknown[] | null) ?? []), { at: at.toISOString(), what: 'Clocked out (mobile)', actor: employeeName(e) }] as Prisma.InputJsonValue,
        },
      };
      const gpsFlag = await this.flow.run(async (tx) => {
        await tx.timeEntry.update(update);
        if (!noGps) return { raised: false };
        return this.raiseFlag(tx, userId, {
          employeeId: e.id,
          type: 'GPS_UNAVAILABLE',
          eventAt: at,
          distanceMi: 0,
          geofenceFt,
          workOrder: entry.workOrderCode,
          customer: entry.customerName,
          eventType: 'CLOCK-OUT',
          jobLat: entry.jobLat,
          jobLng: entry.jobLng,
          timeEntryId: entry.id,
        });
      });
      const formsMissing = wo ? await this.link.missingFormNames(wo.id) : [];
      await this.link.recordHeartbeat(e);
      return {
        data: {
          status: 'CLOCKED_OUT', timeEntryId: entry.id, clockOut: out, clockInAt: startedAt, clockOutAt: at, timeZone: YARD_TZ,
          summary: { workMinutes: workMin, breakMinutes: breakMin, pauseMinutes: pauseMin, totalMinutes: total },
          gpsFlag,
          formsMissing,
        },
      };
    });
  }

  /** CL-7 */
  async pause(userId: string, dto: PauseDto) {
    const { employee: e } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const entry = await this.openEntry(e.id);
      if (!entry) throw new ConflictException({ code: 'NOT_CLOCKED_IN', message: 'You are not clocked in.' });
      if (NOTE_REQUIRED.includes(dto.reason) && !noteText(dto.note)) {
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: `A note is required for ${dto.reason}.`, details: { note: 'Required' } });
      }
      if (await this.prisma.timeEntryPause.findFirst({ where: { timeEntryId: entry.id, endedAt: null } })) {
        throw new ConflictException({ code: 'ALREADY_PAUSED', message: 'Already paused.' });
      }
      const row = await this.prisma.timeEntryPause.create({
        data: { timeEntryId: entry.id, employeeId: e.id, reason: dto.reason, note: dto.note, photoUrl: await this.ctx.fileUrl('pause', undefined, dto.photo), startedAt: dto.capturedAt ? new Date(dto.capturedAt) : new Date() },
      });
      return { data: { pauseId: row.id, startedAt: row.startedAt } };
    });
  }

  /** CL-8 */
  async resume(userId: string, dto: ResumeDto) {
    const { employee: e } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const p = await this.prisma.timeEntryPause.findFirst({ where: { employeeId: e.id, endedAt: null }, orderBy: { startedAt: 'desc' } });
      if (!p) throw new ConflictException({ code: 'NOT_PAUSED', message: 'No open pause.' });
      const at = dto.capturedAt ? new Date(dto.capturedAt) : new Date();
      await this.prisma.timeEntryPause.update({ where: { id: p.id }, data: { endedAt: at } });
      return { data: { pauseId: p.id, endedAt: at, pauseMinutes: Math.round((at.getTime() - p.startedAt.getTime()) / 60000) } };
    });
  }

  /** CL-4 — replay offline events in order; each is idempotent by clientRequestId. */
  async sync(userId: string, dto: SyncDto) {
    const results: unknown[] = [];
    for (const ev of dto.events) {
      const body = { ...(ev.payload as object), clientRequestId: ev.clientRequestId } as never;
      try {
        if (ev.type === 'CLOCK_IN') await this.clockIn(userId, body, true);
        else if (ev.type === 'CLOCK_OUT') await this.clockOut(userId, body);
        else if (ev.type === 'PAUSE') await this.pause(userId, body);
        else await this.resume(userId, body);
        results.push({ clientRequestId: ev.clientRequestId, ok: true });
      } catch (err) {
        const r = err instanceof HttpException ? (err.getResponse() as Record<string, unknown>) : {};
        const status = err instanceof HttpException ? err.getStatus() : 500;
        // Permanent: retrying the same event can never succeed (bad data or a state conflict).
        // Retryable: server or network trouble, rate limit, or an expired session.
        const permanent = [400, 403, 404, 409, 422].includes(status);
        results.push({ clientRequestId: ev.clientRequestId, ok: false, permanent, error: { code: r.code ?? 'ERROR', message: r.message ?? 'Failed', status } });
      }
    }
    const { employee } = await this.ctx.actor(userId);
    const failed = results.filter((row) => !(row as { ok: boolean }).ok);
    await this.link.recordHeartbeat(employee);
    await this.link.recordSyncFailures(employee, failed.map((row) => ({ detail: String((row as { error?: { message?: string } }).error?.message ?? 'Sync failed') })));
    if (failed.length) {
      await this.ctx.notify(this.prisma, userId, {
        thread: `sync:${Date.now()}`,
        type: 'OFFLINE_SYNC_FAILED',
        title: 'Offline sync failed',
        body: `${failed.length} event${failed.length === 1 ? '' : 's'} did not sync.`,
      });
    }
    return { data: { results } };
  }

  /** CL-5 */
  async explain(userId: string, dto: GpsExplanationDto) {
    const { employee: e } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const flag = await this.ctx.mustFind(this.prisma.hrGpsFlag.findFirst({ where: { id: dto.gpsFlagId, employeeId: e.id } }), 'GPS flag');
      const decided = () => new ConflictException({ code: 'GPS_FLAG_RESOLVED', message: 'The office already decided on this GPS flag.' });
      if (this.flagStatus(flag) === 'RESOLVED') throw decided();
      const photoLabel = (await this.ctx.fileUrl('gps', undefined, dto.attachment)) ?? flag.photoLabel;
      // An answer to "more information" puts the flag back in the office's queue. Never over a decision made meanwhile.
      const { count } = await this.prisma.hrGpsFlag.updateMany({
        where: { id: flag.id, decision: { in: ['PENDING', 'MORE_INFO'] } },
        data: { explanation: dto.text, explainedAt: new Date(), decision: 'PENDING', photoLabel },
      });
      if (!count) throw decided();
      await this.prisma.mobileNotification.updateMany({ where: { userId, dedupeKey: { startsWith: `gps:${flag.id}` }, requiresAction: true }, data: { resolved: true } });
      return { data: { id: flag.id, status: 'EXPLAINED' } };
    });
  }

  private flagStatus(f: { explanation: string | null; decision: string }) {
    if (f.decision === 'ACCEPTED' || f.decision === 'REJECTED') return 'RESOLVED';
    if (f.decision === 'MORE_INFO') return 'MORE_INFO';
    return f.explanation ? 'EXPLAINED' : 'OPEN';
  }

  /** GF-1 */
  async flags(userId: string) {
    const { employee: e } = await this.ctx.actor(userId);
    const rows = await this.prisma.hrGpsFlag.findMany({ where: { employeeId: e.id }, orderBy: { eventAt: 'desc' }, take: 100 });
    return { data: { items: rows.map((f) => ({ id: f.id, type: flagType(f), event: flagEvent(f), status: this.flagStatus(f), eventAt: f.eventAt, workOrder: f.workOrder })) } };
  }

  /** GF-2 */
  async flag(userId: string, id: string) {
    const { employee: e } = await this.ctx.actor(userId);
    const f = await this.ctx.mustFind(this.prisma.hrGpsFlag.findFirst({ where: { id, employeeId: e.id } }), 'GPS flag');
    const profile = await this.prisma.mobileProfile.findUnique({ where: { userId } });
    const entry = f.timeEntryId
      ? await this.prisma.timeEntry.findFirst({ where: { id: f.timeEntryId, employeeId: e.id } })
      : f.workOrder
      ? await this.prisma.timeEntry.findFirst({ where: { employeeId: e.id, workOrderCode: f.workOrder, workDate: dateOnly(f.eventAt) } })
      : null;
    const timeline = [{ at: f.createdAt, event: 'FLAG_RAISED', actor: 'SYSTEM' }] as { at: Date | null; event: string; actor: string }[];
    if (f.explanation) timeline.push({ at: f.explainedAt, event: 'EXPLANATION_SUBMITTED', actor: 'EMPLOYEE' });
    if (f.resolvedAt) timeline.push({ at: f.resolvedAt, event: f.decision, actor: 'HR' });
    return {
      data: {
        id: f.id,
        type: flagType(f),
        event: flagEvent(f),
        status: this.flagStatus(f),
        workOrder: f.workOrder,
        customer: f.customer,
        jobSiteName: entry?.jobLocation ?? null,
        timeEntryId: entry?.id ?? null,
        timeEntryCode: entry?.code ?? null,
        eventAt: f.eventAt,
        homeLocation: profile?.homeLat != null ? { lat: profile.homeLat, lng: profile.homeLng, address: profile.homeAddress } : null,
        jobLocation: f.jobLat != null ? { lat: f.jobLat, lng: f.jobLng } : null,
        clockLocation: f.clockLat != null ? { lat: f.clockLat, lng: f.clockLng } : null,
        distanceFromJobMeters: f.type === 'GPS_UNAVAILABLE' || (f.type === 'NOT_ASSIGNED' && (f.clockLat == null || f.jobLat == null)) ? null : Math.round(num(f.distanceMi) / MILES_PER_METER),
        explanation: f.explanation,
        // Older rows hold a plain label instead of the file.
        photoUrl: f.photoLabel && /^(https?:\/\/|\/)/i.test(f.photoLabel) ? f.photoLabel : null,
        decisionNotes: f.decisionNotes,
        rejectReason: f.rejectReason,
        timeline,
      },
    };
  }

  /** SYNC-1 */
  async syncStatus(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    return { data: await this.link.syncSnapshot(employee, userId) };
  }
}
