import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TimeOffService } from '../hr/time-off/time-off.service';
import { isImported } from '../hr/time-off/time-off-status';
import { YARD_TZ } from '../common/utils/yard-time.util';
import { EditRequestDto, EditRespondDto, EntryNoteDto, EntryNotesDto, TimeOffCreateDto, TimeOffPreviewDto, TimesheetQuery } from './dto/mobile.dto';
import { changedTime, shiftInstants } from './shift-instants';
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
    return { data: { items: rows.map((c) => ({ id: c.id, label: c.label, code: c.code, startDate: isoDate(c.startDate), endDate: isoDate(c.endDate), status: c.status })) } };
  }

  private range(q: TimesheetQuery) {
    const today = dateOnly(new Date());
    if (q.from && q.to) return { from: dateOnly(new Date(q.from)), to: dateOnly(new Date(q.to)) };
    const dow = (today.getUTCDay() + 6) % 7; // Monday = 0
    const monday = new Date(today.getTime() - dow * 86_400_000);
    if (q.range === 'PREVIOUS_DAY') { const y = new Date(today.getTime() - 86_400_000); return { from: y, to: y }; }
    if (q.range === 'LAST_WEEK') return { from: new Date(monday.getTime() - 7 * 86_400_000), to: new Date(monday.getTime() - 86_400_000) };
    return { from: monday, to: new Date(monday.getTime() + 6 * 86_400_000) };
  }

  /** TS-2 */
  async timesheet(userId: string, q: TimesheetQuery) {
    const { employee: e } = await this.ctx.actor(userId);
    const { from, to } = this.range(q);
    const [rows, leave, edits, config] = await Promise.all([
      this.prisma.timeEntry.findMany({ where: { employeeId: e.id, archivedAt: null, OR: [{ jobSiteLabel: null }, { jobSiteLabel: { not: 'HANDOFF' } }], workDate: { gte: from, lte: to } }, orderBy: [{ workDate: 'desc' }, { clockIn: 'desc' }] }),
      this.prisma.timeOffRequest.findMany({ where: { employeeId: e.id, type: { in: ['SICK', 'PTO'] }, status: 'APPROVED', archivedAt: null, startDate: { lte: to }, endDate: { gte: from } } }),
      this.prisma.timeEditRequest.findMany({ where: { employeeId: e.id, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } }, select: { timeEntryId: true, status: true } }),
      this.link.snapshot(),
    ]);
    const pending = new Map(edits.map((x) => [x.timeEntryId, x.status]));
    const leaveHours = (type: string) => +leave.filter((r) => r.type === type).reduce((s, r) => s + num(r.hoursRequested), 0).toFixed(1);
    const sum = (f: (r: (typeof rows)[number]) => boolean) => +rows.filter(f).reduce((s, r) => s + num(r.hours), 0).toFixed(1);
    return {
      data: {
        from: isoDate(from), to: isoDate(to),
        totals: {
          regularHours: sum((r) => r.category === 'REGULAR' || r.category === 'ON_JOB_TRAINING'),
          overtimeHours: sum((r) => r.category === 'OVERTIME'),
          nonBillableHours: sum((r) => r.category === 'NON_BILLABLE'),
          sickHours: leaveHours('SICK'),
          ptoHours: leaveHours('PTO'),
          totalHours: sum(() => true),
        },
        timeCategories: config.timeCategories,
        payroll: config.payroll,
        timeZone: YARD_TZ,
        items: rows.map((r) => ({
          id: r.id, code: r.code, workDate: isoDate(r.workDate), clockIn: r.clockIn, clockOut: r.clockOut, ...shiftInstants(r), inProgress: !!r.clockIn && !r.clockOut, hours: num(r.hours), category: r.category,
          workOrderCode: r.workOrderCode, customerName: r.customerName, status: r.status, locked: r.locked, gpsFlagged: r.gpsFlagged,
          editRequestStatus: pending.get(r.id) ?? null,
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
    const [pauses, wo, profile] = await Promise.all([
      this.prisma.timeEntryPause.findMany({ where: { timeEntryId: id }, orderBy: { startedAt: 'asc' } }),
      t.workOrderCode ? this.prisma.workOrder.findUnique({ where: { code: t.workOrderCode }, select: { title: true } }) : null,
      this.prisma.mobileProfile.findUnique({ where: { userId } }),
    ]);
    const billable = num(t.billableHours ?? (t.billable ? t.hours : 0));
    const nonBillable = num(t.nonBillableHours ?? (t.billable ? 0 : t.hours));
    const billableMinutes = Math.round(billable * 60);
    const travelMinutes = t.travelHours != null ? Math.round(num(t.travelHours) * 60) : null;
    const billableTravel = Math.min(travelMinutes ?? 0, billableMinutes);
    const clockedOut = !!t.clockOut;
    // Straight line from the saved home pin, the same measure as distanceFromHomeMeters on a job.
    const travelDistanceMi = profile?.homeLat != null && profile.homeLng != null && t.jobLat != null && t.jobLng != null
      ? +(haversineMeters(profile.homeLat, profile.homeLng, t.jobLat, t.jobLng) * MILES_PER_METER).toFixed(1) : null;
    return {
      data: {
        id: t.id, code: t.code, workDate: isoDate(t.workDate), clockIn: t.clockIn, clockOut: t.clockOut, ...shiftInstants(t), timeZone: YARD_TZ,
        inProgress: !!t.clockIn && !clockedOut,
        category: t.category, status: t.status, locked: t.locked,
        title: wo?.title ?? null,
        workOrderCode: t.workOrderCode, customerName: t.customerName, jobLocation: t.jobLocation,
        hours: num(t.hours), billableMinutes, nonBillableMinutes: Math.round(nonBillable * 60),
        billableBreakdown: [
          { category: t.category as string, minutes: billableMinutes - billableTravel },
          { category: 'TRAVEL', minutes: billableTravel },
        ].filter((row) => row.minutes > 0),
        nonBillableReason: t.nonBillableReason,
        gpsRecord: {
          flagged: t.gpsFlagged, label: t.gpsLabel,
          clockIn: t.clockInLat != null ? { lat: t.clockInLat, lng: t.clockInLng, distanceMi: t.clockInDistanceMi } : null,
          clockOut: t.clockOutLat != null ? { lat: t.clockOutLat, lng: t.clockOutLng, distanceMi: t.clockOutDistanceMi } : null,
          job: t.jobLat != null ? { lat: t.jobLat, lng: t.jobLng } : null,
          travelHours: t.travelHours != null ? num(t.travelHours) : null,
          travelMinutes,
          travelDistanceMi,
          // The app sends a position at each clock event, not a trail: active means every one so far had a position.
          trackingActive: t.clockInLat != null && (!clockedOut || t.clockOutLat != null),
        },
        pauses: pauses.map((p) => ({ id: p.id, reason: p.reason, note: p.note, startedAt: p.startedAt, endedAt: p.endedAt, minutes: p.endedAt ? Math.round((p.endedAt.getTime() - p.startedAt.getTime()) / 60000) : null })),
        activity: ((t.editHistory as HistoryItem[] | null) ?? [])
          .map((h) => {
            const what = h.what ?? h.label ?? '';
            // Clock events saved before the name was kept are the technician's own.
            return { at: h.at ?? null, what, actor: h.actor ?? (what.endsWith('(mobile)') ? employeeName(employee) : null) };
          })
          .sort((a, b) => newestFirst(b, a)),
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

  /** TS-4 */
  async createEdit(userId: string, dto: EditRequestDto) {
    const { employee, t } = await this.entry(userId, dto.timeEntryId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (t.locked || t.status === 'LOCKED') throw new HttpException({ code: 'ENTRY_LOCKED', message: 'This pay period is closed.' }, HttpStatus.LOCKED);
      const open = await this.prisma.timeEditRequest.findFirst({ where: { timeEntryId: t.id, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } } });
      if (open) throw new ConflictException({ code: 'EDIT_ALREADY_PENDING', message: 'An edit request is already pending for this entry.' });
      if (!dto.requestedClockIn && !dto.requestedClockOut) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Provide a new clock-in or clock-out time.' });
      const reason = EDIT_REASONS.find((r) => r.code === dto.reasonCode)?.label ?? dto.reasonCode;
      const pauses = await this.prisma.timeEntryPause.findMany({ where: { timeEntryId: t.id } });
      const changed = changedTime(t, { clockIn: dto.requestedClockIn, clockOut: dto.requestedClockOut }, pauses);
      const reqHours = changed && +changed.hours.toFixed(1);
      const delta = reqHours != null ? +(reqHours - num(t.hours)).toFixed(1) : 0;
      const row = await this.prisma.timeEditRequest.create({
        data: {
          employeeId: employee.id, timeEntryId: t.id, workDate: t.workDate, dateLabel: short(t.workDate), cycleLabel: t.cycleLabel,
          workOrderCode: t.workOrderCode, customerName: t.customerName,
          type: dto.requestedClockIn ? 'CLOCK_IN_CHANGE' : 'CLOCK_OUT_CHANGE',
          deltaHours: delta, deltaLabel: `${delta >= 0 ? '+' : ''}${delta}h`,
          originalClockIn: t.clockIn, originalClockOut: t.clockOut, originalHours: t.hours,
          requestedClockIn: dto.requestedClockIn, requestedClockOut: dto.requestedClockOut, requestedHours: reqHours,
          technicianReason: dto.notes ? `${reason}: ${dto.notes}` : reason,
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

  /** TS-5 */
  async listEdits(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const rows = await this.prisma.timeEditRequest.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: 'desc' }, take: 100 });
    return { data: { items: rows.map((r) => ({ id: r.id, timeEntryId: r.timeEntryId, workDate: isoDate(r.workDate), status: r.status, originalClockIn: r.originalClockIn, originalClockOut: r.originalClockOut, requestedClockIn: r.requestedClockIn, requestedClockOut: r.requestedClockOut, timeZone: YARD_TZ, deltaLabel: r.deltaLabel, reason: r.technicianReason, adminNote: r.adminNote, needsClarification: r.status === 'NEEDS_CLARIFICATION', createdAt: r.createdAt })) } };
  }

  /** TS-6 */
  async respondEdit(userId: string, id: string, dto: EditRespondDto) {
    const { employee } = await this.ctx.actor(userId);
    const r = await this.ctx.mustFind(this.prisma.timeEditRequest.findFirst({ where: { id, employeeId: employee.id } }), 'Edit request');
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (r.status !== 'NEEDS_CLARIFICATION') throw new ConflictException({ code: 'INVALID_STATE', message: 'No clarification was requested.' });
      const attachmentUrl = await this.ctx.fileUrl('time-edit', undefined, dto.attachment);
      await this.prisma.$transaction(async (tx) => {
        await tx.timeEditRequest.update({
          where: { id },
          data: {
            status: 'PENDING', needsClarification: false, technicianReason: `${r.technicianReason ?? ''}\nReply: ${dto.message}${attachmentUrl ? ' (attachment saved)' : ''}`.trim(),
            attachments: attachmentUrl ? [...((r.attachments as object[] | null) ?? []), { url: attachmentUrl, at: new Date().toISOString() }] : undefined,
          },
        });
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
    return { data: { items: rows.map((r) => ({ id: r.id, type: r.type, status: r.status, startDate: isoDate(r.startDate), endDate: isoDate(r.endDate), dayCount: r.dayCount, hoursRequested: num(r.hoursRequested), reason: r.reason, adminNote: r.decisionNote, requestedAt: r.requestedAt })) } };
  }

  /** Same flag the HR time-edit list reads. */
  private async syncOpenEditFlag(employeeId: string) {
    const open = await this.prisma.timeEditRequest.count({
      where: { employeeId, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } },
    });
    await this.prisma.employee.update({ where: { id: employeeId }, data: { hasOpenTimeEdit: open > 0 } });
  }

  private portalOff(employeeId: string, dto: TimeOffPreviewDto) {
    return {
      employeeId,
      type: dto.type,
      startDate: dto.startAt.slice(0, 10),
      endDate: dto.endAt.slice(0, 10),
      durationMode: dto.partialDay ? 'PARTIAL' : 'ALL_DAY',
      partialHours: dto.partialDay ? dto.partialHours ?? 4 : undefined,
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
      if (signatureUrl) {
        await this.prisma.timeOffRequest.update({
          where: { id: created.data.id },
          data: { attachments: [{ kind: 'SIGNATURE', url: signatureUrl }] },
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
