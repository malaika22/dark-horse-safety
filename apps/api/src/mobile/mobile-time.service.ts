import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, TimeEditRequest, TimeOffRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { cycleStatus, ensureCycles, paidDates } from '../hr/pay-cycle/cycle-calendar';
import { TimeEditMessage, messagesOf } from '../hr/time-edit-requests/correction';
import { TimeOffService } from '../hr/time-off/time-off.service';
import { isImported } from '../hr/time-off/time-off-status';
import { YARD_TZ } from '../common/utils/yard-time.util';
import { EditRequestDto, EditRespondDto, EntryNoteDto, EntryNotesDto, EditPreviewDto, TimeOffCreateDto, TimeOffPreviewDto, TimesheetQuery } from './dto/mobile.dto';
import { changedTime, clockMinutes, shiftInstants } from './shift-instants';
import { siteRadiusFt } from './site-radius';
import { MILES_PER_METER, MobileContext, dateOnly, employeeName, haversineMeters, isoDate, newNote, num } from './mobile-context.service';
import { MobileSettingsLink } from './mobile-settings-link.service';
import { hoursAnswered, settle } from './notices';

const EDIT_REASONS = [
  { code: 'FORGOT_CLOCK_IN', label: 'Forgot to clock in' },
  { code: 'FORGOT_CLOCK_OUT', label: 'Forgot to clock out' },
  { code: 'WRONG_JOB', label: 'Clocked in to wrong job' },
  { code: 'GPS_ISSUE', label: 'GPS or connectivity issue' },
  { code: 'DEVICE_ISSUE', label: 'Device problem' },
  { code: 'OTHER', label: 'Other' },
];
const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const DAY_MS = 86_400_000;
const FT_PER_MILE = 5280;
const badRequest = (message: string, details?: Record<string, string>) => new BadRequestException({ code: 'VALIDATION_ERROR', message, ...(details ? { details } : {}) });
/** "7:05", "7:05 AM" or "07:05" as "07:05". */
const asClock = (value: string, field: string) => {
  const minutes = clockMinutes(value);
  if (minutes === null) throw badRequest('Send the time as HH:mm.', { [field]: 'Must be HH:mm.' });
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
const deltaLabel = (delta: number) => `${delta >= 0 ? '+' : ''}${delta}h`;
/** The lines the history of an entry has when somebody approved it. */
const APPROVALS = ['Approved by admin', 'Correction approved'];
const dayCount = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1);
type Note = { id: string; text: string; at?: string; createdAt?: string; by?: string; kind?: string };
/** The app writes `what`; an office edit rewrites the list with `label`. */
type HistoryItem = { at?: string; what?: string; label?: string; actor?: string };
const noteTime = (n: Note) => n.at ?? n.createdAt ?? null;
const newestFirst = (a: { at: string | null }, b: { at: string | null }) => (b.at ?? '').localeCompare(a.at ?? '');

@Injectable()
export class MobileTimeService {
  constructor(
    private readonly ctx: MobileContext,
    private readonly prisma: PrismaService,
    private readonly timeOff: TimeOffService,
    private readonly link: MobileSettingsLink,
  ) {}

  /** TS-1 */
  async payCycles(userId: string) {
    await this.ctx.actor(userId);
    const rows = await this.prisma.payCycle.findMany({ orderBy: { startDate: 'desc' }, take: 12 });
    const paid = await paidDates(this.prisma);
    return { data: { items: rows.map((c) => ({ id: c.id, label: c.label, code: c.code, startDate: isoDate(c.startDate), endDate: isoDate(c.endDate), status: c.status, state: cycleStatus(c, undefined, paid.get(c.code)) })) } };
  }

  private range(q: TimesheetQuery) {
    const today = dateOnly(new Date());
    if (q.from && q.to) return { from: dateOnly(new Date(q.from)), to: dateOnly(new Date(q.to)) };
    // Sunday to Saturday, like the pay weeks.
    const sunday = new Date(today.getTime() - today.getUTCDay() * DAY_MS);
    if (q.range === 'PREVIOUS_DAY') { const y = new Date(today.getTime() - DAY_MS); return { from: y, to: y }; }
    if (q.range === 'LAST_WEEK') return { from: new Date(sunday.getTime() - 7 * DAY_MS), to: new Date(sunday.getTime() - DAY_MS) };
    return { from: sunday, to: new Date(sunday.getTime() + 6 * DAY_MS) };
  }

  /** The pay cycle a day falls in. Cycles after the client's data are added when first needed. */
  private async cycleOf(day: Date) {
    const find = () => this.prisma.payCycle.findFirst({ where: { startDate: { lte: day }, endDate: { gte: day } } });
    return (await find()) ?? ((await ensureCycles(this.prisma)) ? await find() : null);
  }

  /** TS-2 */
  async timesheet(userId: string, q: TimesheetQuery) {
    const { employee: e } = await this.ctx.actor(userId);
    const { from, to } = this.range(q);
    const cycle = await this.cycleOf(from);
    // One read covers the asked range and the whole pay cycle it is in.
    const first = cycle && cycle.startDate < from ? cycle.startDate : from;
    const last = cycle && cycle.endDate > to ? cycle.endDate : to;
    const [all, leave, edits, config, paid] = await Promise.all([
      this.prisma.timeEntry.findMany({ where: { employeeId: e.id, archivedAt: null, OR: [{ jobSiteLabel: null }, { jobSiteLabel: { not: 'HANDOFF' } }], workDate: { gte: first, lte: last } }, orderBy: [{ workDate: 'desc' }, { clockIn: 'desc' }] }),
      this.prisma.timeOffRequest.findMany({ where: { employeeId: e.id, type: { in: ['SICK', 'PTO'] }, status: 'APPROVED', archivedAt: null, startDate: { lte: last }, endDate: { gte: first } } }),
      this.prisma.timeEditRequest.findMany({ where: { employeeId: e.id, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } }, orderBy: { createdAt: 'desc' }, select: { id: true, timeEntryId: true, workDate: true, status: true } }),
      this.link.snapshot(),
      paidDates(this.prisma),
    ]);
    const within = (a: Date, b: Date) => all.filter((r) => r.workDate >= a && r.workDate <= b);
    const rows = within(from, to);
    const codes = [...new Set(rows.flatMap((r) => r.workOrderCode ?? []))];
    const jobs = codes.length ? await this.prisma.workOrder.findMany({ where: { code: { in: codes } }, select: { code: true, title: true } }) : [];
    const titles = new Map(jobs.map((job) => [job.code, job.title]));
    const pending = new Map(edits.map((x) => [x.timeEntryId, x]));
    const totals = (a: Date, b: Date) => {
      const those = within(a, b);
      const sum = (f: (r: (typeof all)[number]) => boolean) => +those.filter(f).reduce((s, r) => s + num(r.hours), 0).toFixed(1);
      // Time off that runs past the range counts for its days inside it.
      const off = (type: string) => +leave.filter((r) => r.type === type).reduce((s, r) => {
        const inside = dayCount(r.startDate > a ? r.startDate : a, r.endDate < b ? r.endDate : b);
        return s + (num(r.hoursRequested) * inside) / dayCount(r.startDate, r.endDate);
      }, 0).toFixed(1);
      return {
        regularHours: sum((r) => r.category === 'REGULAR' || r.category === 'ON_JOB_TRAINING'),
        overtimeHours: sum((r) => r.category === 'OVERTIME'),
        nonBillableHours: sum((r) => r.category === 'NON_BILLABLE'),
        sickHours: off('SICK'),
        ptoHours: off('PTO'),
        totalHours: sum(() => true),
      };
    };
    const hoursOf = (a: Date, b: Date) => +within(a, b).reduce((s, r) => s + num(r.hours), 0).toFixed(2);
    const days = cycle ? Array.from({ length: dayCount(cycle.startDate, cycle.endDate) }, (_, i) => new Date(cycle.startDate.getTime() + i * DAY_MS)) : [];
    const weeks = days.filter((_, i) => i % 7 === 0).map((start, i) => {
      const end = new Date(Math.min(start.getTime() + 6 * DAY_MS, cycle!.endDate.getTime()));
      return { week: i + 1, from: isoDate(start), to: isoDate(end), hours: hoursOf(start, end) };
    });
    return {
      data: {
        from: isoDate(from), to: isoDate(to),
        totals: totals(from, to),
        payCycle: cycle && {
          id: cycle.id, code: cycle.code, startDate: isoDate(cycle.startDate), endDate: isoDate(cycle.endDate),
          state: cycleStatus(cycle, undefined, paid.get(cycle.code)),
          totals: totals(cycle.startDate, cycle.endDate),
          weeks,
          days: days.map((day) => ({ date: isoDate(day), hours: hoursOf(day, day) })),
        },
        openEditRequests: { count: edits.length, items: edits.map((x) => ({ id: x.id, timeEntryId: x.timeEntryId, workDate: isoDate(x.workDate), status: x.status })) },
        timeCategories: config.timeCategories,
        payroll: config.payroll,
        timeZone: YARD_TZ,
        items: rows.map((r) => ({
          id: r.id, code: r.code, workDate: isoDate(r.workDate), clockIn: r.clockIn, clockOut: r.clockOut, ...shiftInstants(r), inProgress: !!r.clockIn && !r.clockOut, hours: num(r.hours), category: r.category,
          billable: r.billable, nonBillableReason: r.nonBillableReason, title: titles.get(r.workOrderCode ?? '') ?? null,
          workOrderCode: r.workOrderCode, customerName: r.customerName, status: r.status, locked: r.locked, gpsFlagged: r.gpsFlagged,
          editRequestStatus: pending.get(r.id)?.status ?? null, editRequestId: pending.get(r.id)?.id ?? null,
        })),
      },
    };
  }

  private async entry(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    const t = await this.ctx.mustFind(this.prisma.timeEntry.findFirst({ where: { id, employeeId: employee.id, OR: [{ jobSiteLabel: null }, { jobSiteLabel: { not: 'HANDOFF' } }] } }), 'Time entry');
    return { employee, t };
  }

  /** TS-3 */
  async entryDetail(userId: string, id: string) {
    const { employee, t } = await this.entry(userId, id);
    const [pauses, wo, profile, edit] = await Promise.all([
      this.prisma.timeEntryPause.findMany({ where: { timeEntryId: id }, orderBy: { startedAt: 'asc' } }),
      t.workOrderCode ? this.prisma.workOrder.findUnique({ where: { code: t.workOrderCode }, select: { title: true, location: { select: { id: true, customerId: true, geofenceRadius: true, county: true, state: true } } } }) : null,
      this.prisma.mobileProfile.findUnique({ where: { userId } }),
      this.prisma.timeEditRequest.findFirst({ where: { timeEntryId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true } }),
    ]);
    const billable = num(t.billableHours ?? (t.billable ? t.hours : 0));
    const nonBillable = num(t.nonBillableHours ?? (t.billable ? 0 : t.hours));
    const billableMinutes = Math.round(billable * 60);
    const travelMinutes = t.travelHours != null ? Math.round(num(t.travelHours) * 60) : null;
    const billableTravel = Math.min(travelMinutes ?? 0, billableMinutes);
    const clockedOut = !!t.clockOut;
    const radiusMi = (await siteRadiusFt(this.prisma, wo?.location ?? null)) / FT_PER_MILE;
    // Measured from the points: the stored miles are rounded. Null when one of the two points is not known.
    const onSite = (lat: number | null, lng: number | null) =>
      lat == null || lng == null || t.jobLat == null || t.jobLng == null ? null : haversineMeters(lat, lng, t.jobLat, t.jobLng) * MILES_PER_METER <= radiusMi;
    const activity = ((t.editHistory as HistoryItem[] | null) ?? [])
      .map((h) => {
        const what = h.what ?? h.label ?? '';
        // Clock events saved before the name was kept are the technician's own.
        return { at: h.at ?? null, what, actor: h.actor ?? (what.endsWith('(mobile)') ? employeeName(employee) : null) };
      })
      .sort((a, b) => newestFirst(b, a));
    const approval = t.status === 'APPROVED' ? activity.filter((line) => APPROVALS.includes(line.what)).at(-1) : undefined;
    const shift = shiftInstants(t);
    // Straight line from the saved home pin, the same measure as distanceFromHomeMeters on a job.
    const travelDistanceMi = profile?.homeLat != null && profile.homeLng != null && t.jobLat != null && t.jobLng != null
      ? +(haversineMeters(profile.homeLat, profile.homeLng, t.jobLat, t.jobLng) * MILES_PER_METER).toFixed(1) : null;
    return {
      data: {
        id: t.id, code: t.code, workDate: isoDate(t.workDate), clockIn: t.clockIn, clockOut: t.clockOut, ...shift, timeZone: YARD_TZ,
        inProgress: !!t.clockIn && !clockedOut,
        category: t.category, status: t.status, locked: t.locked,
        title: wo?.title ?? null,
        workOrderCode: t.workOrderCode, customerName: t.customerName, jobLocation: t.jobLocation, jobCounty: wo?.location?.county ?? null, jobState: wo?.location?.state ?? null,
        // The clock-out sends the entry to the office.
        submittedAt: shift.clockOutAt, approvedAt: approval?.at ?? null, approvedBy: approval?.actor ?? null,
        editRequest: edit,
        hours: num(t.hours), billableMinutes, nonBillableMinutes: Math.round(nonBillable * 60),
        billableBreakdown: [
          { category: t.category as string, minutes: billableMinutes - billableTravel },
          { category: 'TRAVEL', minutes: billableTravel },
        ].filter((row) => row.minutes > 0),
        nonBillableReason: t.nonBillableReason,
        gpsRecord: {
          flagged: t.gpsFlagged, label: t.gpsLabel,
          clockIn: t.clockInLat != null ? { lat: t.clockInLat, lng: t.clockInLng, distanceMi: t.clockInDistanceMi, onSite: onSite(t.clockInLat, t.clockInLng) } : null,
          clockOut: t.clockOutLat != null ? { lat: t.clockOutLat, lng: t.clockOutLng, distanceMi: t.clockOutDistanceMi, onSite: onSite(t.clockOutLat, t.clockOutLng) } : null,
          job: t.jobLat != null ? { lat: t.jobLat, lng: t.jobLng } : null,
          travelHours: t.travelHours != null ? num(t.travelHours) : null,
          travelMinutes,
          travelDistanceMi,
          // The app sends a position at each clock event, not a trail: active means every one so far had a position.
          trackingActive: t.clockInLat != null && (!clockedOut || t.clockOutLat != null),
        },
        pauses: pauses.map((p) => ({ id: p.id, reason: p.reason, note: p.note, startedAt: p.startedAt, endedAt: p.endedAt, minutes: p.endedAt ? Math.round((p.endedAt.getTime() - p.startedAt.getTime()) / 60000) : null })),
        activity,
        notes: ((t.notes as Note[] | null) ?? [])
          .filter((n) => n.by === 'EMPLOYEE' || n.by === undefined)
          .map((n) => ({ id: n.id, text: n.text, at: noteTime(n), by: n.by ?? 'OFFICE' }))
          .sort(newestFirst),
      },
    };
  }

  /** TS-9. Adds a note and keeps the earlier ones. */
  async addNote(userId: string, id: string, dto: EntryNoteDto) {
    await this.entry(userId, id);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const { t } = await this.entry(userId, id);
      const note = newNote(dto.text, new Date(), 'NOTE');
      await this.prisma.timeEntry.update({ where: { id }, data: { notes: [...((t.notes as Note[] | null) ?? []), note] } });
      await hoursAnswered(this.prisma, t);
      return { data: { id: note.id, text: note.text, at: note.at, by: note.by } };
    });
  }

  /** TS-7. Replaces only the note this route wrote; clock notes and added notes stay. */
  async saveNote(userId: string, id: string, dto: EntryNotesDto) {
    const { t } = await this.entry(userId, id);
    const notes = [...((t.notes as Note[] | null) ?? []).filter((n) => n.by !== 'EMPLOYEE' || n.kind), ...(dto.notes.trim() ? [newNote(dto.notes, new Date())] : [])];
    await this.prisma.timeEntry.update({ where: { id }, data: { notes: notes } });
    if (dto.notes.trim()) await hoursAnswered(this.prisma, t);
    return { data: { saved: true } };
  }

  /** TS-8 */
  async editReasons(userId: string) {
    await this.ctx.actor(userId);
    return { data: { items: EDIT_REASONS } };
  }

  /** What the entry would be with the asked times. Breaks stay out, as in a clock-out. */
  private async asked(t: { id: string; hours: Prisma.Decimal } & Parameters<typeof changedTime>[0], dto: EditPreviewDto) {
    const clockIn = dto.requestedClockIn ? asClock(dto.requestedClockIn, 'requestedClockIn') : null;
    const clockOut = dto.requestedClockOut ? asClock(dto.requestedClockOut, 'requestedClockOut') : null;
    if (!clockIn && !clockOut) throw badRequest('Provide a new clock-in or clock-out time.');
    if ((clockIn ?? t.clockIn) === t.clockIn && (clockOut ?? t.clockOut) === t.clockOut) throw badRequest('These are the times the entry already has.');
    const { clockInAt, clockOutAt } = shiftInstants({ ...t, clockIn: clockIn ?? t.clockIn, clockOut: clockOut ?? t.clockOut });
    const now = Date.now();
    if (clockIn && clockInAt && clockInAt.getTime() > now) throw badRequest('That time has not come yet.', { requestedClockIn: 'Must be in the past.' });
    if (clockOut && clockOutAt && clockOutAt.getTime() > now) throw badRequest('That time has not come yet.', { requestedClockOut: 'Must be in the past.' });
    const pauses = await this.prisma.timeEntryPause.findMany({ where: { timeEntryId: t.id } });
    const hours = changedTime(t, { clockIn, clockOut }, pauses)?.hours ?? null;
    return { clockIn, clockOut, hours, delta: hours == null ? 0 : +(hours - num(t.hours)).toFixed(2) };
  }

  /** TS-11. The comparison on the confirm screen; nothing is saved. */
  async previewEdit(userId: string, dto: EditPreviewDto) {
    const { t } = await this.entry(userId, dto.timeEntryId);
    const ask = await this.asked(t, dto);
    return {
      data: {
        original: { clockIn: t.clockIn, clockOut: t.clockOut, hours: num(t.hours) },
        requested: { clockIn: ask.clockIn ?? t.clockIn, clockOut: ask.clockOut ?? t.clockOut, hours: ask.hours },
        deltaHours: ask.delta, deltaLabel: deltaLabel(ask.delta),
      },
    };
  }

  /** TS-4 */
  async createEdit(userId: string, dto: EditRequestDto) {
    const { employee, t } = await this.entry(userId, dto.timeEntryId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (t.locked || t.status === 'LOCKED') throw new HttpException({ code: 'ENTRY_LOCKED', message: 'This pay period is closed.' }, HttpStatus.LOCKED);
      const open = await this.prisma.timeEditRequest.findFirst({ where: { timeEntryId: t.id, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } } });
      if (open) throw new ConflictException({ code: 'EDIT_ALREADY_PENDING', message: 'An edit request is already pending for this entry.' });
      const ask = await this.asked(t, dto);
      const reason = EDIT_REASONS.find((r) => r.code === dto.reasonCode)?.label ?? dto.reasonCode;
      const row = await this.prisma.timeEditRequest.create({
        data: {
          employeeId: employee.id, timeEntryId: t.id, workDate: t.workDate, dateLabel: short(t.workDate), cycleLabel: t.cycleLabel,
          workOrderCode: t.workOrderCode, customerName: t.customerName,
          type: ask.clockIn && ask.clockIn !== t.clockIn ? 'CLOCK_IN_CHANGE' : 'CLOCK_OUT_CHANGE',
          deltaHours: ask.delta, deltaLabel: deltaLabel(ask.delta),
          originalClockIn: t.clockIn, originalClockOut: t.clockOut, originalHours: t.hours,
          requestedClockIn: ask.clockIn, requestedClockOut: ask.clockOut, requestedHours: ask.hours,
          technicianReason: dto.notes?.trim() ? `${reason}: ${dto.notes.trim()}` : reason,
          // Only a flagged clock-in has GPS context worth showing to the reviewer.
          gpsContext: t.gpsFlagged ? `Clock-in GPS flagged (${t.gpsLabel})` : null,
        },
      });
      await this.prisma.timeEntry.update({ where: { id: t.id }, data: { correctionRequested: true } });
      await hoursAnswered(this.prisma, t);
      await this.syncOpenEditFlag(employee.id);
      return { data: { id: row.id, status: row.status } };
    });
  }

  /** Requests as the phone shows them. The office's own note (adminNote) is never part of it. */
  private async editViews(rows: TimeEditRequest[], supervisorId: string | null) {
    const ids = rows.flatMap((r) => r.timeEntryId ?? []);
    const codes = [...new Set(rows.flatMap((r) => r.workOrderCode ?? []))];
    const [entries, jobs, supervisor] = await Promise.all([
      this.prisma.timeEntry.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, gpsFlagged: true, clockInLat: true } }),
      this.prisma.workOrder.findMany({ where: { code: { in: codes } }, select: { code: true, title: true } }),
      supervisorId ? this.prisma.employee.findUnique({ where: { id: supervisorId } }) : null,
    ]);
    return rows.map((r) => {
      const entry = entries.find((one) => one.id === r.timeEntryId);
      const messages = messagesOf(r);
      const decided = r.status === 'APPROVED' || r.status === 'REJECTED';
      const question = messages.filter((m) => m.from === 'OFFICE').at(-1) ?? null;
      const decision = decided ? { status: r.status, at: r.resolvedAt, by: r.decidedByName ?? r.overrideByName, note: r.decisionNote } : null;
      return {
        id: r.id, timeEntryId: r.timeEntryId, timeEntryCode: entry?.code ?? null, workDate: isoDate(r.workDate), status: r.status,
        workOrderCode: r.workOrderCode, customerName: r.customerName, title: jobs.find((job) => job.code === r.workOrderCode)?.title ?? null,
        originalClockIn: r.originalClockIn, originalClockOut: r.originalClockOut, originalHours: r.originalHours == null ? null : num(r.originalHours),
        requestedClockIn: r.requestedClockIn, requestedClockOut: r.requestedClockOut, requestedHours: r.requestedHours == null ? null : num(r.requestedHours),
        timeZone: YARD_TZ, deltaLabel: r.deltaLabel, reason: r.technicianReason,
        // FLAGGED: outside the site or without a position. NO_GPS: nothing to compare (an entry made by the office).
        gpsStatus: !entry ? null : entry.gpsFlagged ? 'FLAGGED' : entry.clockInLat == null ? 'NO_GPS' : 'VERIFIED',
        // What the office last wrote to the technician: the note of the decision, else the question.
        adminNote: decided ? r.decisionNote : (question?.text ?? null),
        needsClarification: r.status === 'NEEDS_CLARIFICATION',
        question: r.status === 'NEEDS_CLARIFICATION' ? question : null,
        messages, decision,
        reviewerName: supervisor ? employeeName(supervisor) : null,
        createdAt: r.createdAt,
      };
    });
  }

  /** TS-5 */
  async listEdits(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const rows = await this.prisma.timeEditRequest.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: 'desc' }, take: 100 });
    return { data: { items: await this.editViews(rows, employee.supervisorId) } };
  }

  /** TS-10 */
  async editDetail(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    const row = await this.ctx.mustFind(this.prisma.timeEditRequest.findFirst({ where: { id, employeeId: employee.id } }), 'Edit request');
    const [view] = await this.editViews([row], employee.supervisorId);
    const timeline = [
      { at: row.createdAt.toISOString(), event: 'SUBMITTED', by: employeeName(employee) as string | null },
      ...view.messages.map((m) => ({ at: m.at, event: m.from === 'OFFICE' ? 'QUESTION' : 'REPLY', by: m.name })),
      view.decision
        ? { at: view.decision.at?.toISOString() ?? null, event: view.decision.status, by: view.decision.by }
        : { at: null, event: view.needsClarification ? 'WAITING_FOR_YOU' : 'PENDING_REVIEW', by: null },
    ];
    return { data: { ...view, timeline } };
  }

  /** TS-6 */
  async respondEdit(userId: string, id: string, dto: EditRespondDto) {
    const { employee } = await this.ctx.actor(userId);
    const r = await this.ctx.mustFind(this.prisma.timeEditRequest.findFirst({ where: { id, employeeId: employee.id } }), 'Edit request');
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (r.status !== 'NEEDS_CLARIFICATION') throw new ConflictException({ code: 'INVALID_STATE', message: 'No clarification was requested.' });
      const attachmentUrl = await this.ctx.fileUrl('time-edit', undefined, dto.attachment);
      const reply: TimeEditMessage = {
        at: new Date().toISOString(), from: 'EMPLOYEE', name: employeeName(employee), text: dto.message.trim(),
        ...(attachmentUrl ? { attachmentUrl, attachmentName: dto.attachment?.fileName ?? 'attachment' } : {}),
      };
      await this.prisma.$transaction(async (tx) => {
        // Never over a decision or a new question that came in meanwhile.
        const { count } = await tx.timeEditRequest.updateMany({
          where: { id, status: 'NEEDS_CLARIFICATION', updatedAt: r.updatedAt },
          data: { status: 'PENDING', needsClarification: false, messages: [...messagesOf(r), reply] },
        });
        if (!count) throw new ConflictException({ code: 'INVALID_STATE', message: 'This request just changed. Open it again.' });
        await settle(tx, [employee.id], [`tecl:${id}`]);
      });
      await this.syncOpenEditFlag(employee.id);
      return { data: { id, status: 'PENDING' } };
    });
  }

  // ── Time off ──
  /** TO-1 */
  async balances(userId: string) {
    const { employee: e } = await this.ctx.actor(userId);
    return { data: { PTO: { balance: num(e.ptoBalance), annual: num(e.ptoAnnual), used: num(e.ptoUsed), scheduled: num(e.ptoScheduled) }, SICK: { balance: num(e.sickBalance), annual: num(e.sickAnnual), used: num(e.sickUsed) }, HOLIDAY: { balance: num(e.holidayBalance), observed: num(e.holidayObserved), taken: num(e.holidayTaken) } } };
  }

  /** TO-2 */
  async listOff(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const rows = await this.prisma.timeOffRequest.findMany({ where: { employeeId: employee.id, archivedAt: null }, orderBy: { startDate: 'desc' }, take: 100 });
    return { data: { items: await this.offViews(rows) } };
  }

  /** TO-6 */
  async offDetail(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    const row = await this.ctx.mustFind(this.prisma.timeOffRequest.findFirst({ where: { id, employeeId: employee.id, archivedAt: null } }), 'Request');
    const [view] = await this.offViews([row]);
    const timeline = [
      { at: view.requestedAt, event: 'SUBMITTED', by: employeeName(employee) as string | null },
      row.status === 'PENDING' ? { at: null, event: 'PENDING_APPROVAL', by: null } : { at: view.decidedAt, event: row.status as string, by: view.decidedBy },
    ];
    return { data: { ...view, timeline } };
  }

  private async offViews(rows: TimeOffRequest[]) {
    const ids = [...new Set(rows.flatMap((r) => r.decidedById ?? []))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }) : [];
    const names = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || null]));
    return rows.map((r) => {
      const files = (Array.isArray(r.attachments) ? r.attachments : []) as { kind?: string; url?: string }[];
      return {
        id: r.id, type: r.type, status: r.status, startDate: isoDate(r.startDate), endDate: isoDate(r.endDate), dayCount: r.dayCount, hoursRequested: num(r.hoursRequested),
        partialDay: r.durationMode === 'PARTIAL', partDayDetail: r.partDayDetail, balanceAfter: r.balanceAfter == null ? null : num(r.balanceAfter),
        reason: r.reason, signatureUrl: files.find((file) => file.kind === 'SIGNATURE')?.url ?? null,
        adminNote: r.decisionNote, decidedAt: r.decidedAt, decidedBy: names.get(r.decidedById ?? '') ?? null, requestedAt: r.requestedAt,
      };
    });
  }

  /** Same flag the HR time-edit list reads. */
  private async syncOpenEditFlag(employeeId: string) {
    const open = await this.prisma.timeEditRequest.count({
      where: { employeeId, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } },
    });
    await this.prisma.employee.update({ where: { id: employeeId }, data: { hasOpenTimeEdit: open > 0 } });
  }

  /** The hours of a part day given by its times. Null without both. */
  private partDay(dto: TimeOffPreviewDto) {
    if (!dto.partialDay || !dto.startTime || !dto.endTime) return null;
    const [from, to] = [asClock(dto.startTime, 'startTime'), asClock(dto.endTime, 'endTime')];
    const hours = +((clockMinutes(to)! - clockMinutes(from)!) / 60).toFixed(1);
    if (hours <= 0) throw badRequest('The end time must be after the start time.', { endTime: 'Must be after startTime.' });
    return { hours, text: `${from} to ${to}` };
  }

  private portalOff(employeeId: string, dto: TimeOffPreviewDto) {
    return {
      employeeId,
      type: dto.type,
      startDate: dto.startAt.slice(0, 10),
      endDate: dto.endAt.slice(0, 10),
      durationMode: dto.partialDay ? 'PARTIAL' : 'ALL_DAY',
      partialHours: dto.partialDay ? (this.partDay(dto)?.hours ?? dto.partialHours ?? 4) : undefined,
    };
  }

  /** TO-3. Uses the same balance math as the HR time-off screen. */
  async preview(userId: string, dto: TimeOffPreviewDto) {
    const { employee } = await this.ctx.actor(userId);
    const preview = await this.timeOff.preview(this.portalOff(employee.id, dto));
    return {
      data: {
        dayCount: preview.data.dayCount,
        hoursRequested: preview.data.hoursRequested,
        balanceBefore: preview.data.balanceBefore,
        balanceAfter: preview.data.balanceAfter,
        sufficient: !preview.data.insufficient,
      },
    };
  }

  /** TO-4. Creates the request through the HR time-off service so it shows on the admin portal. */
  async createOff(userId: string, dto: TimeOffCreateDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const body = { ...this.portalOff(employee.id, dto), reason: dto.reason };
      const preview = await this.timeOff.preview(body);
      if (preview.data.insufficient) {
        throw new UnprocessableEntityException({ code: 'INSUFFICIENT_BALANCE', message: 'Not enough balance for this request.' });
      }
      const created = await this.timeOff.create(body);
      const signatureUrl = await this.ctx.fileUrl('time-off', undefined, dto.signature);
      const partDayDetail = this.partDay(dto)?.text;
      if (signatureUrl || partDayDetail) {
        await this.prisma.timeOffRequest.update({
          where: { id: created.data.id },
          data: { partDayDetail, attachments: signatureUrl ? [{ kind: 'SIGNATURE', url: signatureUrl }] : undefined },
        });
      }
      return { data: { id: created.data.id, status: created.data.status } };
    });
  }

  /** TO-5 */
  async cancelOff(userId: string, id: string) {
    const { employee } = await this.ctx.actor(userId);
    const r = await this.ctx.mustFind(this.prisma.timeOffRequest.findFirst({ where: { id, employeeId: employee.id, archivedAt: null } }), 'Request');
    if (r.status !== 'PENDING') throw new ConflictException({ code: 'INVALID_STATE', message: 'Only pending requests can be cancelled.' });
    // Forms from the client's files are kept (an unsigned form is PENDING but is not the technician's to withdraw).
    if (isImported(r)) throw new ConflictException({ code: 'INVALID_STATE', message: 'Imported requests cannot be cancelled.' });
    await this.prisma.timeOffRequest.update({ where: { id }, data: { archivedAt: new Date() } });
    return { data: { id, cancelled: true } };
  }
}
