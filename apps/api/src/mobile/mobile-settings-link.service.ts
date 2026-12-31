import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Employee, FormStage, Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { requiredFormsOf, type RequiredForm } from '../forms/required-forms';
import { overtimeLimitWords } from '../hr/pay-cycle/overtime-limit';
import { YARD_TZ } from '../common/utils/yard-time.util';
import { PrismaService } from '../prisma/prisma.service';
import type { QueueReportDto } from './dto/mobile.dto';

const SYNC_FAILED = 'MOBILE SYNC FAILED';
/** In the job's history: a manager let the work start without its before-work forms. */
export const START_ALLOWED = 'START_ALLOWED';
/** What a job card needs of its work order. */
export const CARD_JOB = {
  customer: true, contact: { select: { fullName: true, mobile: true, officePhone: true } }, location: { include: { siteContactRef: { select: { fullName: true, mobile: true, officePhone: true } } } },
} satisfies Prisma.WorkOrderInclude;
type CardRow = { workOrderId: string; workOrder: Prisma.WorkOrderGetPayload<{ include: typeof CARD_JOB }> };
type MissingBeforeWork = Pick<RequiredForm, 'formId' | 'name' | 'state' | 'submissionId'>;

/** Yard time, as the rest of the dashboard. */
const stamp = (at: Date) => at.toLocaleString('en-US', { timeZone: YARD_TZ, hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }).toUpperCase();
const sizeWords = (bytes?: number) => (bytes === undefined ? '—' : bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);
/** How a phone stands on the Mobile Sync screen. */
const queueState = (failed: number, queued: number, offline = false) => {
  const [status, statusLabel] = failed > 0 ? ['ITEM_FAILED', 'ITEM FAILED'] : offline ? ['OFFLINE', 'NO SYNC 24H'] : queued > 0 ? ['SYNCING', 'ITEMS WAITING'] : ['UP_TO_DATE', 'UP TO DATE'];
  return { status, statusLabel, attention: failed > 0 || offline };
};

/** Dashboard settings the field app reads, and the device row the Mobile Sync screen lists. */
@Injectable()
export class MobileSettingsLink {
  constructor(private readonly prisma: PrismaService) {}

  private techName(employee: Pick<Employee, 'displayName' | 'firstName' | 'lastName'>) {
    return (employee.displayName ?? `${employee.firstName} ${employee.lastName}`).trim();
  }

  /** The phones this login is signed in on, never by name: two people can share one. */
  private async devicesFor(userId: string | null) {
    if (!userId) return [];
    const phones = await this.prisma.mobileDevice.findMany({ where: { userId }, orderBy: { lastSeenAt: 'desc' }, select: { deviceId: true, lastSeenAt: true } });
    const rows = await this.prisma.fieldDevice.findMany({ where: { deviceId: { in: phones.map((phone) => phone.deviceId) } } });
    return phones.flatMap((phone) => rows.filter((row) => row.deviceId === phone.deviceId).map((row) => ({ ...row, lastSeenAt: phone.lastSeenAt })));
  }

  /** Register or refresh the dashboard Mobile Sync row for this install. */
  async touchDevice(employee: Employee, device: { deviceId: string; platform: string; appVersion?: string }) {
    const name = this.techName(employee);
    const shared = {
      technician: name,
      truck: employee.assignedTruck ?? 'UNASSIGNED',
      appVersion: device.appVersion ?? 'MOBILE',
      phone: employee.phone,
      email: employee.email,
      crew: employee.crew,
      platform: device.platform.toUpperCase(),
      connectivity: 'ONLINE',
      sessionLabel: 'SIGNED IN',
      lastSyncLabel: 'JUST NOW',
      lastSyncDetail: 'REGISTERED FROM THE MOBILE APP',
      syncAge: 0,
    };
    const existing = await this.prisma.fieldDevice.findFirst({ where: { deviceId: device.deviceId } });
    if (existing) {
      await this.prisma.fieldDevice.update({
        where: { id: existing.id },
        data: {
          ...shared,
          ...queueState(existing.failed, existing.queued),
        },
      });
      return;
    }
    const short = `MOB-${device.deviceId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase() || 'DEVICE'}`;
    // Install ids can start alike, and the code is unique.
    const taken = await this.prisma.fieldDevice.count({ where: { code: short } });
    const code = taken ? `${short}-${createHash('sha256').update(device.deviceId).digest('hex').slice(0, 8).toUpperCase()}` : short;
    await this.prisma.fieldDevice.create({
      data: {
        ...shared,
        code,
        deviceId: device.deviceId,
        status: 'UP_TO_DATE',
        statusLabel: 'UP TO DATE',
        attention: false,
        sortOrder: 0,
      },
    });
  }

  /** Only a phone of this person: anyone else's stays signed in. */
  async signOutDevice(userId: string, deviceId: string) {
    const { count } = await this.prisma.mobileDevice.deleteMany({ where: { userId, deviceId } });
    if (!count) return;
    const row = await this.prisma.fieldDevice.findFirst({ where: { deviceId } });
    if (!row) return;
    await this.prisma.fieldDevice.update({
      where: { id: row.id },
      data: { status: 'OFFLINE', statusLabel: 'SIGNED OUT', attention: false, connectivity: 'OFFLINE', sessionLabel: 'SIGNED OUT' },
    });
  }

  /** A successful clock or sync moves the dashboard "last sync" stamp. */
  async recordHeartbeat(employee: Employee, deviceId?: string) {
    const all = await this.devicesFor(employee.userId);
    const rows = all.some((row) => row.deviceId === deviceId) ? all.filter((row) => row.deviceId === deviceId) : all;
    if (employee.userId) await this.prisma.mobileDevice.updateMany({ where: { userId: employee.userId, ...(rows.length ? { deviceId: { in: rows.map((row) => row.deviceId) } } : {}) }, data: { lastSeenAt: new Date() } });
    if (!rows.length) return;
    await this.prisma.fieldDevice.updateMany({
      where: { id: { in: rows.map((row) => row.id) } },
      data: { lastSyncLabel: 'JUST NOW', lastSyncDetail: 'SYNCED FROM THE MOBILE APP', syncAge: 0, connectivity: 'ONLINE', sessionLabel: 'SIGNED IN' },
    });
  }

  /** Copy a phone's last-seen time onto the dashboard device row. Skips a write when nothing changed. */
  async mirrorDevice(employee: Employee, device: { deviceId: string; platform: string; appVersion: string | null; lastSeenAt: Date }) {
    let row = await this.prisma.fieldDevice.findFirst({ where: { deviceId: device.deviceId } });
    if (!row) {
      await this.touchDevice(employee, { deviceId: device.deviceId, platform: device.platform, appVersion: device.appVersion ?? undefined });
      row = await this.prisma.fieldDevice.findFirst({ where: { deviceId: device.deviceId } });
      if (!row) return false;
    }
    const hours = Math.max(0, Math.floor((Date.now() - device.lastSeenAt.getTime()) / 3_600_000));
    const [failed, queued] = await Promise.all([
      this.prisma.fieldDeviceQueueItem.count({ where: { deviceId: row.id, status: 'FAILED' } }),
      this.prisma.fieldDeviceQueueItem.count({ where: { deviceId: row.id, status: 'QUEUED' } }),
    ]);
    const offline = hours >= 24;
    const { status, statusLabel, attention } = queueState(failed, queued, offline);
    const lastSyncLabel = hours <= 0 ? 'JUST NOW' : hours < 24 ? `${hours}H AGO` : `${Math.floor(hours / 24)}D AGO`;
    const name = this.techName(employee);
    const version = device.appVersion ?? row.appVersion;
    const same =
      row.syncAge === hours &&
      row.status === status &&
      row.failed === failed &&
      row.queued === queued &&
      row.lastSyncLabel === lastSyncLabel &&
      row.technician === name &&
      row.appVersion === version;
    if (same) return false;
    await this.prisma.fieldDevice.update({
      where: { id: row.id },
      data: {
        technician: name,
        truck: employee.assignedTruck ?? row.truck,
        appVersion: version,
        platform: device.platform.toUpperCase(),
        syncAge: hours,
        failed,
        queued,
        status,
        statusLabel,
        attention,
        lastSyncLabel,
        lastSyncDetail: 'SYNCED FROM THE MOBILE APP',
        connectivity: offline ? 'OFFLINE' : 'ONLINE',
        sessionLabel: offline ? 'SIGNED OUT' : 'SIGNED IN',
      },
    });
    return true;
  }

  /** Hourly pass: phones seen since `since`. Daily pass: every registered phone. */
  async mirrorMobileDevices(since?: Date) {
    const devices = await this.prisma.mobileDevice.findMany(since ? { where: { lastSeenAt: { gte: since } } } : undefined);
    let mirrored = 0;
    for (const device of devices) {
      const employee = await this.prisma.employee.findFirst({ where: { userId: device.userId, archivedAt: null, mobileAppAccess: true } });
      if (!employee) continue;
      if (await this.mirrorDevice(employee, device)) mirrored += 1;
    }
    return { seen: devices.length, mirrored };
  }

  /** What a replay of offline events did: a failed one is listed for the office, and leaves the list once it goes through. */
  async recordSync(userId: string, events: { clientRequestId: string; type: string; error: string | null }[], deviceId?: string) {
    const devices = await this.devicesFor(userId);
    const device = devices.find((row) => row.deviceId === deviceId) ?? devices[0];
    if (!device || !events.length) return;
    const failures = events.filter((event) => event.error !== null);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "FieldDevice" WHERE id = ${device.id} FOR UPDATE`;
      await tx.fieldDeviceQueueItem.deleteMany({ where: { deviceId: { in: devices.map((row) => row.id) }, clientRequestId: { in: events.map((event) => event.clientRequestId) } } });
      await tx.fieldDeviceQueueItem.createMany({
        data: failures.map((failure) => ({
          deviceId: device.id, clientRequestId: failure.clientRequestId, itemType: failure.type.replace(/_/g, ' '), detail: failure.error!.slice(0, 180),
          createdLabel: stamp(new Date()), sizeLabel: '1 EVENT', status: 'FAILED',
        })),
      });
      for (const row of devices) await this.recount(tx, row.id, row.id === device.id && failures.length ? { lastSyncDetail: 'SYNC FAILED FROM THE MOBILE APP' } : {});
    });
  }

  /** SYNC-2: the phone's whole queue replaces what the office saw before. Errors with their own page stay until the office closes them. */
  async saveQueue(employee: Employee, userId: string, report: QueueReportDto) {
    const phone = await this.prisma.mobileDevice.findFirst({ where: { userId, deviceId: report.deviceId } });
    if (!phone) throw new NotFoundException({ code: 'DEVICE_NOT_REGISTERED', message: 'Register this phone first.' });
    if (!(await this.prisma.fieldDevice.count({ where: { deviceId: report.deviceId } })))
      await this.touchDevice(employee, { deviceId: phone.deviceId, platform: phone.platform, appVersion: phone.appVersion ?? undefined });
    await this.recordHeartbeat(employee, report.deviceId);
    const waiting = report.items.some((item) => item.status === 'QUEUED');
    await this.prisma.$transaction(async (tx) => {
      const device = await tx.fieldDevice.findFirstOrThrow({ where: { deviceId: report.deviceId }, select: { id: true } });
      // Two reports at once: the second waits, so the list is never both.
      await tx.$queryRaw`SELECT id FROM "FieldDevice" WHERE id = ${device.id} FOR UPDATE`;
      await tx.fieldDeviceQueueItem.deleteMany({ where: { deviceId: device.id, errorCode: null } });
      await tx.fieldDeviceQueueItem.createMany({
        data: report.items.map((item, i) => ({
          deviceId: device.id, clientRequestId: item.clientRequestId, itemType: item.type.replace(/_/g, ' '),
          detail: [item.relatedTo, item.status === 'FAILED' ? item.errorMessage : null].filter(Boolean).join(' · ').slice(0, 330) || '—',
          createdLabel: stamp(new Date(item.createdAt)), sizeLabel: sizeWords(item.sizeBytes), status: item.status, sortOrder: i,
        })),
      });
      await this.recount(tx, device.id, waiting ? {} : { syncRequestedAt: null });
    });
  }

  private async recount(tx: Prisma.TransactionClient, id: string, more: Prisma.FieldDeviceUpdateInput) {
    const [failed, queued] = await Promise.all((['FAILED', 'QUEUED'] as const).map((status) => tx.fieldDeviceQueueItem.count({ where: { deviceId: id, status } })));
    await tx.fieldDevice.update({ where: { id }, data: { failed, queued, ...queueState(failed, queued), ...more } });
  }

  async syncSnapshot(userId: string) {
    const rows = await this.devicesFor(userId);
    if (!rows.length) {
      const failed = await this.prisma.mobileNotification.count({
        // These ask for nothing, so they are done once read.
        where: { userId, type: 'OFFLINE_SYNC_FAILED', resolved: false, readAt: null },
      });
      return { pendingCount: 0, failedCount: failed, lastSyncedAt: null as Date | null, syncRequested: false, devices: [] as { deviceId: string; status: string; appVersion: string; queued: number; failed: number; lastSyncLabel: string }[] };
    }
    return {
      pendingCount: rows.reduce((sum, row) => sum + row.queued, 0),
      failedCount: rows.reduce((sum, row) => sum + row.failed, 0),
      lastSyncedAt: rows[0].lastSeenAt as Date | null,
      syncRequested: rows.some((row) => row.syncRequestedAt !== null),
      devices: rows.map((row) => ({
        deviceId: row.deviceId,
        status: row.status,
        appVersion: row.appVersion,
        queued: row.queued,
        failed: row.failed,
        lastSyncLabel: row.lastSyncLabel,
      })),
    };
  }

  /** Settings → Notifications: off means the notice is saved without a sound. Unlisted types stay on. */
  async inAppAllowed(type: string) {
    if (type !== 'OFFLINE_SYNC_FAILED') return true;
    const pref = await this.prisma.notificationPreference.findFirst({ where: { event: SYNC_FAILED } });
    return pref ? pref.inApp : false;
  }

  async snapshot() {
    const [onCall, categories, payroll, notifications, overtimeThreshold] = await Promise.all([
      this.prisma.onCallRules.findUnique({ where: { id: 'default' } }),
      this.prisma.timeCategory.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.payrollRules.findUnique({ where: { id: 'default' } }),
      this.prisma.notificationPreference.findMany({ orderBy: { sortOrder: 'asc' } }),
      overtimeLimitWords(this.prisma),
    ]);
    return {
      onCall: onCall
        ? {
            maxConsecutiveDays: onCall.maxConsecutiveDays,
            minRestDays: onCall.minRestDays,
            leadHours: onCall.leadHours,
            balanceEvenly: onCall.balanceEvenly,
            autoPublish: onCall.autoPublish,
            requireBackup: onCall.requireBackup,
            sameZoneSwaps: onCall.sameZoneSwaps,
            notifyBeforeShift: onCall.notifyBeforeShift,
          }
        : null,
      timeCategories: categories.map((row) => ({
        code: row.code,
        name: row.name,
        paid: row.paid,
        billable: row.billable,
        countsToOt: row.countsToOt,
        payrollCode: row.payrollCode,
      })),
      payroll: payroll
        ? {
            payCycleLength: payroll.payCycleLength,
            overtimeThreshold,
            longShiftFlag: payroll.longShiftFlag,
            seventhDayRule: payroll.seventhDayRule,
            roundClockEntries: payroll.roundClockEntries,
            gracePeriod: payroll.gracePeriod,
            minimumShift: payroll.minimumShift,
          }
        : null,
      notifications: notifications.map((row) => ({
        code: row.code,
        event: row.event,
        inApp: row.inApp,
        email: row.email,
        sms: row.sms,
      })),
    };
  }

  /** The forms a job needs and whether they are filed (forms/required-forms). */
  async requiredForms(workOrderId: string) {
    return (await requiredFormsOf(this.prisma, [workOrderId])).get(workOrderId) ?? [];
  }

  async requiredFormNames(workOrderId: string) {
    return (await this.requiredForms(workOrderId)).map((form) => form.name);
  }

  async missingFormNames(workOrderId: string) {
    return (await this.requiredForms(workOrderId)).filter((form) => !form.filed).map((form) => form.name);
  }

  /** The forms due before the work starts that are not in, as the phone gets them. */
  async missingBeforeWork(workOrderId: string): Promise<MissingBeforeWork[]> {
    return this.dueBeforeWork(await this.requiredForms(workOrderId));
  }

  private dueBeforeWork(forms: RequiredForm[]): MissingBeforeWork[] {
    return forms
      .filter((form) => form.stage === FormStage.BEFORE_WORK && !form.filed)
      .map(({ formId, name, state, submissionId }) => ({ formId, name, state, submissionId }));
  }

  /** The setting is on, and no manager let this job start without its forms. */
  private async refusing(workOrderId: string) {
    const settings = await this.prisma.globalDefaults.findUnique({ where: { id: 'default' }, select: { startNeedsForms: true } });
    if (!settings?.startNeedsForms) return false;
    return !(await this.prisma.recordEvent.count({ where: { recordType: 'WORK_ORDER', recordId: workOrderId, action: START_ALLOWED } }));
  }

  /** Whether the phone would be refused to start this job now, for the job page. */
  async startRefused(workOrderId: string) {
    return (await this.refusing(workOrderId)) && (await this.missingBeforeWork(workOrderId)).length > 0;
  }

  /**
   * The same list, for a step that starts the work. It only warns, unless an admin turned the refusal on (CRM →
   * Required Forms); a manager can still let this one job start, with a reason (work-orders allowStart).
   */
  async checkBeforeWork(job: { id: string; code: string }) {
    const missing = await this.missingBeforeWork(job.id);
    if (!missing.length || !(await this.refusing(job.id))) return missing;
    const names = new Intl.ListFormat('en').format(missing.map((form) => form.name));
    throw new ConflictException({
      code: 'FORMS_MISSING_BEFORE_WORK',
      message: `Send ${names} first. Work on ${job.code} can't start without ${missing.length > 1 ? 'these forms' : 'this form'}.`,
      details: { formsMissingBeforeWork: missing },
    });
  }

  /** Required and submitted form counts per work order, with the names still missing. */
  async formProgress(workOrderIds: string[]) {
    const forms = await requiredFormsOf(this.prisma, workOrderIds);
    return new Map(
      [...forms].map(([id, list]) => {
        const missing = list.filter((form) => !form.filed).map((form) => form.name);
        return [id, { required: list.length, submitted: list.length - missing.length, missing, beforeWork: this.dueBeforeWork(list) }];
      }),
    );
  }

  /** Card extras that need other tables: form counts, what is due before the work, and the person to ask for. */
  async cardExtras(rows: CardRow[]) {
    const [forms, contacts] = await Promise.all([
      this.formProgress(rows.map((a) => a.workOrderId)),
      this.prisma.contact.findMany({
        where: { primaryCustomerId: { in: [...new Set(rows.map((a) => a.workOrder.customerId))] }, isPrimary: true, archivedAt: null },
        select: { primaryCustomerId: true, fullName: true, mobile: true, officePhone: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    // The contact chosen for this job, then the site's, then the customer's primary one.
    const contactOf = (a: CardRow) => a.workOrder.contact ?? a.workOrder.location?.siteContactRef ?? contacts.find((c) => c.primaryCustomerId === a.workOrder.customerId);
    return (a: CardRow) => ({
      contactName: contactOf(a)?.fullName ?? null,
      // That person's own number, never somebody else's.
      contactPhone: contactOf(a)?.mobile?.trim() || contactOf(a)?.officePhone?.trim() || null,
      formsRequired: forms.get(a.workOrderId)?.required ?? 0,
      formsSubmitted: forms.get(a.workOrderId)?.submitted ?? 0,
      formsMissingBeforeWork: forms.get(a.workOrderId)?.beforeWork ?? [],
    });
  }
}
