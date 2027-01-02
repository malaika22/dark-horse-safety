import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { OnCallRules, Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { NOT_CLIENT } from '../common/client-record';
import { normalizePhone } from '../common/utils/phone.util';
import { RestrictedService } from '../hr/employees/restricted.service';
import { YARD_TZ, yardInstant } from '../common/utils/yard-time.util';
import { PrismaService } from '../prisma/prisma.service';
import { unanswered } from '../operations/dispatch/response-window';
import {
  ChangePasswordDto, DeviceDto, HomeLocationChangeDto, HomeLocationDto, NoteDto, PageQuery,
  SettingsDto, SupervisorMessageDto, UpdateProfileDto,
} from './dto/mobile.dto';
import { MobileContext, dateOnly, haversineMeters, isoDate } from './mobile-context.service';
import { clockMinutes, shiftInstants } from './shift-instants';
import { serviceTypeOf } from './mobile-jobs.service';
import { CARD_JOB, MobileSettingsLink } from './mobile-settings-link.service';

type Area = { lat: number; lng: number; radiusFt: number };
type OnCallRow = Prisma.OnCallAssignmentGetPayload<object>;
type HomeJob = Prisma.DispatchAssignmentGetPayload<{ include: { workOrder: { include: typeof CARD_JOB & { closeoutReviews: { select: { status: true } } } } } }>;

const ACCESS_SUBJECT = 'App access';
const ACCESS_BODY = 'Asks for access to the phone app. It is turned off on the employee record: turn it on there, or answer the person.';
const accessRequest = (row: { id: string; createdAt: Date; doneAt: Date | null; doneByName: string | null; doneNote: string | null }) => ({
  id: row.id, status: row.doneAt ? 'HANDLED' : 'SENT', createdAt: row.createdAt, reviewer: row.doneByName, decidedAt: row.doneAt, decisionNote: row.doneNote,
});

const INSIDE = ' (inside the area)';
const OUTSIDE = ' (outside the area)';

/** A job on the home screen. It is done for the technician once the closeout is in, unless the office sent that back. */
function homeStatus(a: HomeJob) {
  if (a.status === 'POSTED') return 'ASSIGNED';
  if (a.workOrder.status === 'COMPLETE' || a.workOrder.closeoutReviews.some((review) => review.status !== 'RETURNED')) return 'COMPLETED';
  return a.workOrder.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'ACCEPTED';
}

@Injectable()
export class MobileProfileService {
  constructor(
    private readonly ctx: MobileContext,
    private readonly prisma: PrismaService,
    private readonly link: MobileSettingsLink,
    private readonly restricted: RestrictedService,
  ) {}

  private async profile(userId: string) {
    return this.prisma.mobileProfile.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });
  }

  /** PR-1 */
  async me(userId: string) {
    const { employee: e } = await this.ctx.actor(userId);
    const [p, user, supervisor, approvedHome] = await Promise.all([
      this.profile(userId),
      this.prisma.user.findUnique({ where: { id: userId } }),
      e.supervisorId ? this.prisma.employee.findUnique({ where: { id: e.supervisorId }, include: { user: { select: { phone: true } } } }) : null,
      this.prisma.homeLocationChangeRequest.findFirst({ where: { userId, status: 'APPROVED' }, orderBy: { decidedAt: 'desc' }, select: { decidedAt: true } }),
    ]);
    return {
      data: {
        id: userId,
        employeeId: e.id,
        employeeCode: e.code,
        status: e.status,
        name: [e.firstName, e.lastName].filter(Boolean).join(' ') || e.displayName,
        firstName: e.firstName,
        lastName: e.lastName,
        roleTitle: e.roleTitle,
        email: user?.email ?? e.email,
        phone: user?.phone ?? null,
        crew: e.crew,
        assignedTruck: e.assignedTruck,
        // Their own number, in full: the app fills its form with it and may send it back unchanged.
        emergencyContact: { name: e.emergencyContactName, phone: await this.restricted.emergencyPhone(e.id) },
        supervisor: supervisor
          ? { id: supervisor.id, name: supervisor.displayName ?? `${supervisor.firstName} ${supervisor.lastName}`, phone: supervisor.user?.phone ?? null }
          : null,
        homeLocation: p.homeAddress != null || p.homeLat != null ? { address: p.homeAddress, lat: p.homeLat, lng: p.homeLng, setAt: p.homeLocationSetAt,
              // The office approved this very address; the first one, set on the phone, was never checked.
              verified: !!approvedHome?.decidedAt && approvedHome.decidedAt.getTime() === p.homeLocationSetAt?.getTime() } : null,
        settings: {
          defaultTimeCategory: e.defaultTimeCategory ?? 'REGULAR', defaultNonBillableReason: p.nonBillableReason,
          notificationsEnabled: p.notificationsEnabled, autoSync: p.autoSync, syncEveryMinutes: p.syncEveryMinutes,
        },
      },
    };
  }

  /** PR-2 */
  async update(userId: string, dto: UpdateProfileDto) {
    const { employee } = await this.ctx.actor(userId);
    const phone = dto.phone ? normalizePhone(dto.phone) : undefined;
    if (phone) {
      const clash = await this.prisma.user.findUnique({ where: { phone } });
      if (clash && clash.id !== userId) {
        throw new ConflictException({ code: 'CONFLICT', message: 'That phone number is already in use.' });
      }
      await this.prisma.user.update({ where: { id: userId }, data: { phone } });
    }
    // The login phone lives on User; personal phones are restricted, so no plain copy on Employee.
    if (dto.emergencyContactName != null)
      await this.prisma.employee.update({
        where: { id: employee.id },
        data: { emergencyContactName: dto.emergencyContactName },
      });
    // An app opened before this version can still hold the old "•••• 1234" and send it back: that is not a number.
    if (dto.emergencyContactPhone != null && !dto.emergencyContactPhone.includes('•'))
      await this.restricted.selfEdit(employee.id, { id: userId, email: '', role: '', status: '' }, dto.emergencyContactPhone);
    return this.me(userId);
  }

  /** PR-3a */
  async setHome(userId: string, dto: HomeLocationDto) {
    await this.ctx.actor(userId);
    const p = await this.profile(userId);
    if (p.homeAddress != null || p.homeLat != null) {
      throw new ConflictException({ code: 'HOME_LOCATION_EXISTS', message: 'Home location is already set. Submit a change request instead.' });
    }
    const saved = await this.prisma.mobileProfile.update({
      where: { userId },
      data: { homeAddress: dto.address, homeLat: dto.lat ?? null, homeLng: dto.lng ?? null, homeLocationSetAt: new Date() },
    });
    return { data: { homeLocation: { address: saved.homeAddress, lat: saved.homeLat, lng: saved.homeLng }, status: 'ACTIVE' } };
  }

  /** PR-3b */
  async requestHomeChange(userId: string, dto: HomeLocationChangeDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const row = await this.prisma.homeLocationChangeRequest.create({
        data: { userId, employeeId: employee.id, address: dto.address, lat: dto.lat, lng: dto.lng, reason: dto.reason },
      });
      return { data: { id: row.id, status: row.status } };
    });
  }

  /** PR-3c. Lets the app show a pending address change after a restart. Newest first. */
  async homeChangeRequests(userId: string) {
    await this.ctx.actor(userId);
    const rows = await this.prisma.homeLocationChangeRequest.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 });
    return {
      data: {
        items: rows.map((r) => ({
          id: r.id, status: r.status, createdAt: r.createdAt, reviewer: r.reviewer, decidedAt: r.decidedAt,
          address: r.address, lat: r.lat, lng: r.lng, reason: r.reason, decisionNote: r.decisionNote,
        })),
      },
    };
  }

  /** PR-8b. Lets the app show "Access Request Sent" after a restart. Newest first. */
  async locationAccessRequests(userId: string) {
    await this.ctx.actor(userId);
    const rows = await this.prisma.locationAccessRequest.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 });
    return { data: { items: rows.map((r) => ({ id: r.id, status: r.status, createdAt: r.createdAt, reviewer: r.reviewer, decidedAt: r.decidedAt, note: r.note, decisionNote: r.decisionNote })) } };
  }

  /** PR-4 */
  async changePassword(userId: string, dto: ChangePasswordDto) {
    await this.ctx.actor(userId);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.passwordHash || !(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Current password is incorrect.' });
    }
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(dto.newPassword, 12) } });
    return { data: { changed: true } };
  }

  /** PR-5 (Phase 2) */
  async certifications(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const rows = await this.prisma.trainingCertificate.findMany({ where: { employeeId: employee.id }, orderBy: { expiryAt: 'asc' } });
    const soon = Date.now() + (employee.certReminderLeadDays ?? 30) * 86_400_000;
    return {
      data: {
        items: rows.map((r) => ({
          id: r.id,
          label: r.label,
          issuingBody: r.issuingBody,
          expiresOn: r.expiryAt ? isoDate(r.expiryAt) : null,
          status: !r.expiryAt ? 'VALID' : r.expiryAt.getTime() < Date.now() ? 'EXPIRED' : r.expiryAt.getTime() < soon ? 'EXPIRING' : 'VALID',
        })),
      },
    };
  }

  /** PR-6 (Phase 2) */
  async equipment(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    return { data: { assignedTruck: employee.assignedTruck, ppeIssued: employee.ppeIssued ?? [], assignedEquipment: employee.assignedEquipment ?? [] } };
  }

  /** PR-7 */
  async settings(userId: string, dto: SettingsDto) {
    const { employee } = await this.ctx.actor(userId);
    if (dto.defaultTimeCategory) {
      await this.prisma.employee.update({ where: { id: employee.id }, data: { defaultTimeCategory: dto.defaultTimeCategory } });
    }
    await this.profile(userId);
    await this.prisma.mobileProfile.update({
      where: { userId },
      data: {
        notificationsEnabled: dto.notificationsEnabled, autoSync: dto.autoSync, syncEveryMinutes: dto.syncEveryMinutes,
        nonBillableReason: dto.defaultNonBillableReason === undefined ? undefined : dto.defaultNonBillableReason.trim() || null,
      },
    });
    return { data: (await this.me(userId)).data.settings };
  }

  /** PR-8 */
  async locationAccess(userId: string, dto: NoteDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const row = await this.prisma.locationAccessRequest.create({ data: { userId, employeeId: employee.id, note: dto.note } });
      return { data: { id: row.id, status: row.status, createdAt: row.createdAt } };
    });
  }

  /**
   * PR-9. "Request access" on the Permission denied screen: the one thing a person whose app access is off can still do.
   * The office reads it with the other messages from technicians. One open request per person.
   */
  async requestAppAccess(userId: string) {
    const employee = await this.unchecked(userId);
    if (employee.mobileAppAccess) throw new ConflictException({ code: 'ACCESS_ALREADY_ON', message: 'Your app access is on. Load your profile again.' });
    const row = await this.prisma.$transaction(async (tx) => {
      // Two taps at once: the second waits here and then finds the first one's request.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const open = await tx.supervisorMessage.findFirst({ where: { userId, kind: 'MESSAGE', subject: ACCESS_SUBJECT, doneAt: null }, orderBy: { createdAt: 'desc' } });
      return open ?? tx.supervisorMessage.create({ data: { userId, employeeId: employee.id, supervisorId: employee.supervisorId, subject: ACCESS_SUBJECT, body: ACCESS_BODY } });
    });
    return { data: accessRequest(row) };
  }

  /** PR-9b. */
  async appAccessRequests(userId: string) {
    await this.unchecked(userId);
    const rows = await this.prisma.supervisorMessage.findMany({ where: { userId, kind: 'MESSAGE', subject: ACCESS_SUBJECT }, orderBy: { createdAt: 'desc' }, take: 20 });
    return { data: { items: rows.map(accessRequest) } };
  }

  /** The person of this login, also with app access off. Everything else asks MobileContext.actor. */
  private async unchecked(userId: string) {
    const employee = await this.prisma.employee.findUnique({ where: { userId } });
    if (!employee || employee.archivedAt) throw new ForbiddenException({ code: 'EMPLOYEE_NOT_LINKED', message: 'Your login is not linked to an active employee record. Ask the office to link it.' });
    return employee;
  }

  /** MSG-1 */
  async messageSupervisor(userId: string, dto: SupervisorMessageDto) {
    const { employee } = await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      // A job they have or had, a declined one too: the office opens it from the message.
      if (dto.workOrderId) {
        await this.ctx.mustFind(
          this.prisma.workOrder.findFirst({
            where: { id: dto.workOrderId, OR: [{ dispatchAssignments: { some: { employeeId: employee.id } } }, { timeEntries: { some: { employeeId: employee.id, archivedAt: null } } }] },
            select: { id: true },
          }),
          'Work order',
        );
      }
      const row = await this.prisma.supervisorMessage.create({
        data: { userId, employeeId: employee.id, supervisorId: employee.supervisorId, subject: dto.subject?.trim() || null, body: dto.body.trim(), workOrderId: dto.workOrderId || null },
      });
      return { data: { id: row.id, sentAt: row.createdAt } };
    });
  }

  /** MSG-2. What this person sent, with every answer of the office. Newest first. */
  async sentMessages(userId: string, q: PageQuery) {
    const { employee } = await this.ctx.actor(userId);
    const [page, pageSize] = [q.page ?? 1, q.pageSize ?? 25];
    const where = { userId };
    const [rows, total] = await Promise.all([
      this.prisma.supervisorMessage.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
        include: { replies: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, body: true, userName: true, createdAt: true } } },
      }),
      this.prisma.supervisorMessage.count({ where }),
    ]);
    const jobIds = rows.map((r) => r.workOrderId).filter((id): id is string => !!id);
    const [jobs, assignments] = await Promise.all([
      this.prisma.workOrder.findMany({ where: { id: { in: jobIds } }, select: { id: true, code: true } }),
      this.prisma.dispatchAssignment.findMany({ where: { employeeId: employee.id, workOrderId: { in: jobIds } }, orderBy: { scheduledDate: 'desc' }, select: { id: true, workOrderId: true } }),
    ]);
    return {
      data: {
        items: rows.map((r) => {
          const checkIn = r.kind === 'ONCALL_CHECKIN';
          return {
            id: r.id, code: r.code, kind: r.kind, issueType: r.issueType, photoUrl: r.photoUrl, subject: checkIn ? null : r.subject, body: r.body, sentAt: r.createdAt,
            shiftId: checkIn ? r.subject : null,
            workOrderId: r.workOrderId,
            workOrderCode: jobs.find((job) => job.id === r.workOrderId)?.code ?? null,
            assignmentId: assignments.find((row) => row.workOrderId === r.workOrderId)?.id ?? null,
            status: checkIn ? 'NO_ANSWER_NEEDED' : r.doneAt ? 'DONE' : 'OPEN',
            doneAt: r.doneAt, doneBy: r.doneByName, doneNote: r.doneNote,
            replies: r.replies.map((reply) => ({ id: reply.id, body: reply.body, by: reply.userName, sentAt: reply.createdAt })),
          };
        }),
        page, pageSize, total,
      },
    };
  }

  /** DV-1 */
  async registerDevice(userId: string, dto: DeviceDto) {
    const { employee } = await this.ctx.actor(userId);
    // A push token belongs to one install: an older row with it (the app was reinstalled) may be someone else's.
    if (dto.pushToken) await this.prisma.mobileDevice.updateMany({ where: { pushToken: dto.pushToken, deviceId: { not: dto.deviceId } }, data: { pushToken: null } });
    const row = await this.prisma.mobileDevice.upsert({
      where: { deviceId: dto.deviceId },
      create: { userId, deviceId: dto.deviceId, platform: dto.platform, pushToken: dto.pushToken, appVersion: dto.appVersion, locationPermission: dto.locationPermission, pushEnabled: dto.pushEnabled ?? true },
      update: { userId, platform: dto.platform, pushToken: dto.pushToken, appVersion: dto.appVersion, locationPermission: dto.locationPermission, pushEnabled: dto.pushEnabled, lastSeenAt: new Date() },
    });
    await this.link.touchDevice(employee, { deviceId: dto.deviceId, platform: dto.platform, appVersion: dto.appVersion });
    return { data: { deviceId: row.deviceId, registered: true } };
  }

  /** DV-2 */
  async removeDevice(userId: string, deviceId: string) {
    await this.ctx.actor(userId);
    await this.link.signOutDevice(userId, deviceId);
    return { data: { removed: true } };
  }

  /** HM-1 */
  async home(userId: string, date?: string) {
    const { employee: e } = await this.ctx.actor(userId);
    const day = dateOnly(date ? new Date(date) : new Date());
    if (Number.isNaN(day.getTime())) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid date' });

    const [open, assignments, pendingEdits, unread, attention, oncall, pause, sync] = await Promise.all([
      this.prisma.timeEntry.findFirst({ where: { employeeId: e.id, clockOut: null, archivedAt: null }, orderBy: { createdAt: 'desc' } }),
      this.prisma.dispatchAssignment.findMany({
        where: { employeeId: e.id, scheduledDate: day, status: { in: ['POSTED', 'ACCEPTED'] }, NOT: unanswered() },
        include: { workOrder: { include: { ...CARD_JOB, closeoutReviews: { select: { status: true } } } } },
        orderBy: { startTime: 'asc' },
      }),
      this.prisma.timeEditRequest.count({ where: { employeeId: e.id, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } } }),
      this.prisma.mobileNotification.count({ where: { userId, readAt: null } }),
      this.prisma.mobileNotification.count({ where: { userId, requiresAction: true, resolved: false } }),
      this.prisma.onCallAssignment.findFirst({ where: { date: day, published: true, OR: [{ employeeId: e.id }, { backupId: e.id }] } }),
      this.prisma.timeEntryPause.findFirst({ where: { employeeId: e.id, endedAt: null } }),
      this.link.syncSnapshot(userId),
    ]);

    const [rules, extras, checkIns] = await Promise.all([this.onCallRules(), this.link.cardExtras(assignments), this.checkIns(userId, oncall ? [oncall.id] : [])]);
    const mode = open ? 'WORKING' : oncall ? (oncall.employeeId === e.id ? 'ON_CALL' : 'STANDBY') : 'OFF_DUTY';
    const schedule = assignments.map((a) => ({
      assignmentId: a.id,
      workOrderId: a.workOrderId,
      workOrderCode: a.workOrder.code,
      title: a.workOrder.title,
      serviceType: serviceTypeOf(a.workOrder),
      customer: a.workOrder.customer.name,
      location: a.workOrder.location?.name ?? null,
      startTime: a.startTime,
      endTime: a.endTime,
      status: homeStatus(a),
      ...extras(a),
    }));
    const nextJob = schedule.find((job) => job.status !== 'COMPLETED') ?? null;
    const [refused, nextShift, lastClockOutAt] = await Promise.all([
      !open && nextJob?.formsMissingBeforeWork.length ? this.link.startRefused(nextJob.workOrderId) : false,
      this.nextShift(e.id, day, rules),
      this.lastClockOut(e.id),
    ]);
    return {
      data: {
        date: isoDate(day),
        // The zone of every "HH:mm" below.
        timeZone: YARD_TZ,
        mode,
        // Why clock-in on nextJob would be refused now; its formsMissingBeforeWork says which forms. Null: it would not.
        blockedReason: refused ? 'FORMS_MISSING_BEFORE_WORK' : null,
        clock: {
          status: open ? (pause ? 'PAUSED' : 'CLOCKED_IN') : 'CLOCKED_OUT',
          timeEntryId: open?.id ?? null,
          clockIn: open?.clockIn ?? null,
          clockInAt: open ? shiftInstants(open).clockInAt : null,
          workOrderCode: open?.workOrderCode ?? null,
          lastClockOutAt,
        },
        attentionCount: attention,
        unreadNotifications: unread,
        pendingEditsCount: pendingEdits,
        unsyncedCount: sync.pendingCount + sync.failedCount,
        nextJob,
        schedule,
        nextShift,
        onCall: oncall ? { id: oncall.id, ...this.shiftWindow(oncall, rules), zone: oncall.zone, status: oncall.status, role: oncall.employeeId === e.id ? 'PRIMARY' : 'BACKUP', ...checkIns(oncall.id) } : null,
      },
    };
  }

  /** The end of the latest finished shift, also while a new one is running; null before the first one. */
  private async lastClockOut(employeeId: string) {
    const recent = await this.prisma.timeEntry.findMany({
      where: { employeeId, archivedAt: null, clockOut: { not: null }, ...NOT_CLIENT.TIME },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
      take: 20,
      select: { workDate: true, clockIn: true, clockOut: true, clockInAt: true, clockOutAt: true },
    });
    const last = Math.max(0, ...recent.map((entry) => shiftInstants(entry).clockOutAt?.getTime() ?? 0));
    return last ? new Date(last) : null;
  }

  /** The first job or published on-call shift after `day`, whichever starts first. */
  private async nextShift(employeeId: string, day: Date, rules: OnCallRules | null) {
    const [job, shift] = await Promise.all([
      this.prisma.dispatchAssignment.findFirst({
        where: { employeeId, scheduledDate: { gt: day }, status: { in: ['POSTED', 'ACCEPTED'] }, NOT: unanswered(), workOrder: { archivedAt: null, status: { not: 'COMPLETE' } } },
        orderBy: [{ scheduledDate: 'asc' }, { startTime: 'asc' }],
        include: { workOrder: { select: { code: true, title: true, jobType: true, category: true, location: { select: { name: true } } } } },
      }),
      this.prisma.onCallAssignment.findFirst({ where: { date: { gt: day }, published: true, OR: [{ employeeId }, { backupId: employeeId }] }, orderBy: { date: 'asc' } }),
    ]);
    const window = shift ? this.shiftWindow(shift, rules) : null;
    const sortKey = (date: Date, time: string | null) => `${isoDate(date)} ${time ?? '24:00'}`;
    if (job && (!shift || sortKey(job.scheduledDate, job.startTime) <= sortKey(shift.date, window!.startTime))) {
      const start = clockMinutes(job.startTime);
      return {
        kind: 'JOB', date: isoDate(job.scheduledDate), startTime: job.startTime, endTime: job.endTime,
        startsAt: start === null ? null : yardInstant(isoDate(job.scheduledDate), start),
        assignmentId: job.id, workOrderCode: job.workOrder.code, title: job.workOrder.title, serviceType: serviceTypeOf(job.workOrder),
        location: job.workOrder.location?.name ?? null, onCallShiftId: null, role: null,
      };
    }
    if (!shift || !window) return null;
    return {
      kind: 'ON_CALL', date: isoDate(shift.date), startTime: window.startTime, endTime: window.endTime, startsAt: window.startsAt,
      assignmentId: null, workOrderCode: null, title: null, serviceType: null, location: shift.zone,
      onCallShiftId: shift.id, role: shift.employeeId === employeeId ? 'PRIMARY' : 'BACKUP',
    };
  }

  /** This person's last check-in on each shift, as OC-3 answered it. */
  private async checkIns(userId: string, shiftIds: string[]) {
    const rows = shiftIds.length
      ? await this.prisma.supervisorMessage.findMany({
          where: { userId, kind: 'ONCALL_CHECKIN', subject: { in: shiftIds } },
          orderBy: { createdAt: 'desc' },
          select: { subject: true, body: true, createdAt: true },
        })
      : [];
    return (shiftId: string) => {
      const row = rows.find((one) => one.subject === shiftId);
      return { checkedInAt: row?.createdAt ?? null, withinArea: row?.body.endsWith(INSIDE) ? true : row?.body.endsWith(OUTSIDE) ? false : null };
    };
  }

  private onCallRules() {
    return this.prisma.onCallRules.findUnique({ where: { id: 'default' } });
  }

  /** The shift's own times, else the on-call rules' defaults; null until the office sets either. */
  private shiftWindow(r: OnCallRow, rules: OnCallRules | null) {
    const startTime = r.startTime ?? rules?.shiftStart ?? null;
    const endTime = r.endTime ?? rules?.shiftEnd ?? null;
    const start = clockMinutes(startTime);
    const end = clockMinutes(endTime);
    const day = isoDate(r.date);
    return {
      startTime, endTime,
      startsAt: start === null ? null : yardInstant(day, start),
      // A shift that ends at or before its start time ends the next day.
      endsAt: end === null ? null : yardInstant(day, end + (start !== null && end <= start ? 1440 : 0)),
      timeZone: YARD_TZ,
      responseMinutes: r.responseMinutes ?? rules?.responseMinutes ?? null,
    };
  }

  private shiftArea(r: OnCallRow, rules: OnCallRules | null) {
    const area = r.zone ? (rules?.zoneAreas as Record<string, Area> | null)?.[r.zone] : null;
    return area ? { lat: area.lat, lng: area.lng, radiusFeet: area.radiusFt, radiusMeters: Math.round(area.radiusFt / 3.28084) } : null;
  }

  /** OC-1 */
  async onCall(userId: string, from?: string, to?: string) {
    const { employee: e } = await this.ctx.actor(userId);
    const start = dateOnly(from ? new Date(from) : new Date());
    const end = dateOnly(to ? new Date(to) : new Date(Date.now() + 30 * 86_400_000));
    const rows = await this.prisma.onCallAssignment.findMany({
      where: { date: { gte: start, lte: end }, published: true, OR: [{ employeeId: e.id }, { backupId: e.id }] },
      orderBy: { date: 'asc' },
    });
    const [settings, rules, checkIns] = await Promise.all([this.link.snapshot(), this.onCallRules(), this.checkIns(userId, rows.map((r) => r.id))]);
    return {
      data: {
        rules: settings.onCall,
        items: rows.map((r) => ({ id: r.id, date: isoDate(r.date), ...this.shiftWindow(r, rules), zone: r.zone, status: r.status, role: r.employeeId === e.id ? 'PRIMARY' : 'BACKUP', notes: r.notes, ...checkIns(r.id) })),
      },
    };
  }

  /** Settings the dashboard already saves: on-call, time categories, payroll, notification channels. */
  async fieldSettings(userId: string) {
    await this.ctx.actor(userId);
    return { data: await this.link.snapshot() };
  }

  /** OC-2 */
  async onCallShift(userId: string, id: string) {
    const { employee: e } = await this.ctx.actor(userId);
    const r = await this.ctx.mustFind(this.prisma.onCallAssignment.findFirst({ where: { id, OR: [{ employeeId: e.id }, { backupId: e.id }] }, include: { dispatchAssignment: { select: { id: true, employeeId: true, workOrder: { select: { code: true } } } } } }), 'On-call shift');
    const [supervisor, rules, checkIns] = await Promise.all([this.supervisorOf(e.supervisorId), this.onCallRules(), this.checkIns(userId, [r.id])]);
    return {
      data: {
        id: r.id, date: isoDate(r.date), ...this.shiftWindow(r, rules), zone: r.zone, status: r.status,
        area: this.shiftArea(r, rules),
        workOrderCode: r.dispatchAssignment?.workOrder.code ?? null,
        // Only the person on the job can open it.
        assignmentId: r.dispatchAssignment?.employeeId === e.id ? r.dispatchAssignment.id : null,
        role: r.employeeId === e.id ? 'PRIMARY' : 'BACKUP', instructions: r.notes,
        supervisor: supervisor ? { name: `${supervisor.firstName} ${supervisor.lastName}`, phone: supervisor.user?.phone ?? null } : null,
        ...checkIns(r.id),
      },
    };
  }

  private supervisorOf(id: string | null) {
    return id ? this.prisma.employee.findUnique({ where: { id }, include: { user: { select: { phone: true } } } }) : null;
  }

  /** OC-3 */
  async onCallCheckIn(userId: string, id: string, dto: { clientRequestId?: string; lat?: number; lng?: number }) {
    const { employee: e } = await this.ctx.actor(userId);
    const shift = await this.ctx.mustFind(this.prisma.onCallAssignment.findFirst({ where: { id, OR: [{ employeeId: e.id }, { backupId: e.id }] } }), 'On-call shift');
    return this.ctx.idempotent(userId, dto.clientRequestId, async () => {
      const area = this.shiftArea(shift, await this.onCallRules());
      // Unknown (null) when the phone sent no position or the office has not drawn the zone's area.
      const withinArea = area && dto.lat != null && dto.lng != null
        ? haversineMeters(dto.lat, dto.lng, area.lat, area.lng) * 3.28084 <= area.radiusFeet : null;
      const row = await this.prisma.supervisorMessage.create({
        data: { userId, employeeId: e.id, supervisorId: e.supervisorId, kind: 'ONCALL_CHECKIN', subject: id, body: `On-call check-in at ${dto.lat ?? '?'},${dto.lng ?? '?'}${withinArea === null ? '' : withinArea ? INSIDE : OUTSIDE}` },
      });
      return { data: { checkedInAt: row.createdAt, withinArea } };
    });
  }
}
