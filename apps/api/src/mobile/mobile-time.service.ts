import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TimeOffService } from '../hr/time-off/time-off.service';
import { isImported } from '../hr/time-off/time-off-status';
import { EditRequestDto, EditRespondDto, EntryNotesDto, TimeOffCreateDto, TimeOffPreviewDto, TimesheetQuery } from './dto/mobile.dto';
import { MobileContext, dateOnly, isoDate, num } from './mobile-context.service';
import { MobileSettingsLink } from './mobile-settings-link.service';

const EDIT_REASONS = [
  { code: 'FORGOT_CLOCK_IN', label: 'Forgot to clock in' },
  { code: 'FORGOT_CLOCK_OUT', label: 'Forgot to clock out' },
  { code: 'WRONG_JOB', label: 'Clocked in to wrong job' },
  { code: 'GPS_ISSUE', label: 'GPS or connectivity issue' },
  { code: 'DEVICE_ISSUE', label: 'Device problem' },
  { code: 'OTHER', label: 'Other' },
];
const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const mins = (hm?: string | null) => (hm ? Number(hm.split(':')[0]) * 60 + Number(hm.split(':')[1]) : 0);
type Note = { id: string; text: string; at: string; by?: string };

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
    const [rows, sick, edits, config] = await Promise.all([
      this.prisma.timeEntry.findMany({ where: { employeeId: e.id, archivedAt: null, OR: [{ jobSiteLabel: null }, { jobSiteLabel: { not: 'HANDOFF' } }], workDate: { gte: from, lte: to } }, orderBy: [{ workDate: 'desc' }, { clockIn: 'desc' }] }),
      this.prisma.timeOffRequest.findMany({ where: { employeeId: e.id, type: 'SICK', status: 'APPROVED', archivedAt: null, startDate: { lte: to }, endDate: { gte: from } } }),
      this.prisma.timeEditRequest.findMany({ where: { employeeId: e.id, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } }, select: { timeEntryId: true, status: true } }),
      this.link.snapshot(),
    ]);
    const pending = new Map(edits.map((x) => [x.timeEntryId, x.status]));
    const sum = (f: (r: (typeof rows)[number]) => boolean) => +rows.filter(f).reduce((s, r) => s + num(r.hours), 0).toFixed(1);
    return {
      data: {
        from: isoDate(from), to: isoDate(to),
        totals: {
          regularHours: sum((r) => r.category === 'REGULAR' || r.category === 'ON_JOB_TRAINING'),
          overtimeHours: sum((r) => r.category === 'OVERTIME'),
          nonBillableHours: sum((r) => r.category === 'NON_BILLABLE'),
          sickHours: +sick.reduce((s, r) => s + num(r.hoursRequested), 0).toFixed(1),
          totalHours: sum(() => true),
        },
        timeCategories: config.timeCategories,
        payroll: config.payroll,
        items: rows.map((r) => ({
          id: r.id, workDate: isoDate(r.workDate), clockIn: r.clockIn, clockOut: r.clockOut, hours: num(r.hours), category: r.category,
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
    const { t } = await this.entry(userId, id);
    const pauses = await this.prisma.timeEntryPause.findMany({ where: { timeEntryId: id }, orderBy: { startedAt: 'asc' } });
    const billable = num(t.billableHours ?? (t.billable ? t.hours : 0));
    const nonBillable = num(t.nonBillableHours ?? (t.billable ? 0 : t.hours));
    return {
      data: {
        id: t.id, workDate: isoDate(t.workDate), clockIn: t.clockIn, clockOut: t.clockOut, category: t.category, status: t.status, locked: t.locked,
        workOrderCode: t.workOrderCode, customerName: t.customerName, jobLocation: t.jobLocation,
        hours: num(t.hours), billableMinutes: Math.round(billable * 60), nonBillableMinutes: Math.round(nonBillable * 60),
        nonBillableReason: t.nonBillableReason,
        gpsRecord: {
          flagged: t.gpsFlagged, label: t.gpsLabel,
          clockIn: t.clockInLat != null ? { lat: t.clockInLat, lng: t.clockInLng, distanceMi: t.clockInDistanceMi } : null,
          clockOut: t.clockOutLat != null ? { lat: t.clockOutLat, lng: t.clockOutLng, distanceMi: t.clockOutDistanceMi } : null,
          job: t.jobLat != null ? { lat: t.jobLat, lng: t.jobLng } : null,
          travelHours: t.travelHours != null ? num(t.travelHours) : null,
        },
        pauses: pauses.map((p) => ({ id: p.id, reason: p.reason, startedAt: p.startedAt, endedAt: p.endedAt })),
        activity: (t.editHistory as unknown[]) ?? [],
        notes: ((t.notes as Note[] | null) ?? []).filter((n) => n.by === 'EMPLOYEE' || n.by === undefined),
      },
    };
  }

  /** TS-7 */
  async saveNote(userId: string, id: string, dto: EntryNotesDto) {
    const { t } = await this.entry(userId, id);
    const notes = [...((t.notes as Note[] | null) ?? []).filter((n) => n.by !== 'EMPLOYEE'), ...(dto.notes.trim() ? [{ id: `n-${Date.now()}`, text: dto.notes.trim(), at: new Date().toISOString(), by: 'EMPLOYEE' }] : [])];
    await this.prisma.timeEntry.update({ where: { id }, data: { notes: notes } });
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
      const inT = dto.requestedClockIn ?? t.clockIn;
      const outT = dto.requestedClockOut ?? t.clockOut;
      const reqHours = outT && inT ? +(((mins(outT) - mins(inT) + 1440) % 1440) / 60).toFixed(1) : null;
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
      await this.syncOpenEditFlag(employee.id);
      return { data: { id: row.id, status: row.status } };
    });
  }

  /** TS-5 */
  async listEdits(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const rows = await this.prisma.timeEditRequest.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: 'desc' }, take: 100 });
    return { data: { items: rows.map((r) => ({ id: r.id, timeEntryId: r.timeEntryId, workDate: isoDate(r.workDate), status: r.status, originalClockIn: r.originalClockIn, originalClockOut: r.originalClockOut, requestedClockIn: r.requestedClockIn, requestedClockOut: r.requestedClockOut, deltaLabel: r.deltaLabel, reason: r.technicianReason, adminNote: r.adminNote, needsClarification: r.status === 'NEEDS_CLARIFICATION', createdAt: r.createdAt })) } };
  }

  /** TS-6 */
  async respondEdit(userId: string, id: string, dto: EditRespondDto) {
    const { employee } = await this.ctx.actor(userId);
    const r = await this.ctx.mustFind(this.prisma.timeEditRequest.findFirst({ where: { id, employeeId: employee.id } }), 'Edit request');
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      if (r.status !== 'NEEDS_CLARIFICATION') throw new ConflictException({ code: 'INVALID_STATE', message: 'No clarification was requested.' });
      const attachmentUrl = await this.ctx.fileUrl('time-edit', undefined, dto.attachment);
      await this.prisma.timeEditRequest.update({
        where: { id },
        data: { status: 'PENDING', needsClarification: false, technicianReason: `${r.technicianReason ?? ''}\nReply: ${dto.message}${attachmentUrl ? ' (attachment saved)' : ''}`.trim() },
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
