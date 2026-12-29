import { Injectable } from '@nestjs/common';
import { Employee } from '@prisma/client';
import { returnedForm } from '../operations/common/filed-forms';
import { PrismaService } from '../prisma/prisma.service';
import { handoffCoverageForWorkOrder, handoffCoversForm } from '../settings/form-handoff.filings';

const SYNC_FAILED = 'MOBILE SYNC FAILED';

/** Dashboard settings the field app reads, and the device row the Mobile Sync screen lists. */
@Injectable()
export class MobileSettingsLink {
  constructor(private readonly prisma: PrismaService) {}

  private techName(employee: Pick<Employee, 'displayName' | 'firstName' | 'lastName'>) {
    return (employee.displayName ?? `${employee.firstName} ${employee.lastName}`).trim();
  }

  private async devicesFor(employee: Employee) {
    const name = this.techName(employee);
    return this.prisma.fieldDevice.findMany({
      where: { technician: { equals: name, mode: 'insensitive' } },
      orderBy: { updatedAt: 'desc' },
    });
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
          status: existing.failed > 0 ? existing.status : 'UP_TO_DATE',
          statusLabel: existing.failed > 0 ? existing.statusLabel : 'UP TO DATE',
          attention: existing.failed > 0,
        },
      });
      return;
    }
    const code = `MOB-${device.deviceId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase() || 'DEVICE'}`;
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

  async signOutDevice(deviceId: string) {
    const row = await this.prisma.fieldDevice.findFirst({ where: { deviceId } });
    if (!row) return;
    await this.prisma.fieldDevice.update({
      where: { id: row.id },
      data: { status: 'OFFLINE', statusLabel: 'SIGNED OUT', connectivity: 'OFFLINE', sessionLabel: 'SIGNED OUT' },
    });
  }

  /** A successful clock or sync moves the dashboard "last sync" stamp. */
  async recordHeartbeat(employee: Employee) {
    if (employee.userId) {
      await this.prisma.mobileDevice.updateMany({ where: { userId: employee.userId }, data: { lastSeenAt: new Date() } });
    }
    const rows = await this.devicesFor(employee);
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
    const status = failed > 0 ? 'ITEM_FAILED' : offline ? 'OFFLINE' : 'UP_TO_DATE';
    const statusLabel = failed > 0 ? 'ITEM FAILED' : offline ? 'NO SYNC 24H' : 'UP TO DATE';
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
        attention: failed > 0 || offline,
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

  /** Failed offline events land on the same device queue the dashboard error screen reads. */
  async recordSyncFailures(employee: Employee, failures: { detail: string }[]) {
    if (!failures.length) return;
    const [device] = await this.devicesFor(employee);
    if (!device) return;
    const stamp = new Date().toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }).toUpperCase();
    await this.prisma.fieldDeviceQueueItem.createMany({
      data: failures.map((failure) => ({
        deviceId: device.id,
        itemType: 'SYNC',
        detail: failure.detail.slice(0, 180),
        createdLabel: stamp,
        sizeLabel: '1 EVENT',
        status: 'FAILED',
      })),
    });
    const failed = await this.prisma.fieldDeviceQueueItem.count({ where: { deviceId: device.id, status: 'FAILED' } });
    await this.prisma.fieldDevice.update({
      where: { id: device.id },
      data: {
        failed,
        status: 'ITEM_FAILED',
        statusLabel: 'ITEM FAILED',
        attention: true,
        lastSyncLabel: 'JUST NOW',
        lastSyncDetail: 'SYNC FAILED FROM THE MOBILE APP',
      },
    });
  }

  async syncSnapshot(employee: Employee, userId: string) {
    const rows = await this.devicesFor(employee);
    if (!rows.length) {
      const failed = await this.prisma.mobileNotification.count({
        // These ask for nothing, so they are done once read.
        where: { userId, type: 'OFFLINE_SYNC_FAILED', resolved: false, readAt: null },
      });
      return { pendingCount: 0, failedCount: failed, lastSyncedAt: null as Date | null, devices: [] as { deviceId: string; status: string; appVersion: string; queued: number; failed: number; lastSyncLabel: string }[] };
    }
    return {
      pendingCount: rows.reduce((sum, row) => sum + row.queued, 0),
      failedCount: rows.reduce((sum, row) => sum + row.failed, 0),
      lastSyncedAt: rows[0].updatedAt,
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
    const [onCall, categories, payroll, notifications] = await Promise.all([
      this.prisma.onCallRules.findUnique({ where: { id: 'default' } }),
      this.prisma.timeCategory.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.payrollRules.findUnique({ where: { id: 'default' } }),
      this.prisma.notificationPreference.findMany({ orderBy: { sortOrder: 'asc' } }),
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
            overtimeThreshold: payroll.overtimeThreshold,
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

  /**
   * Required and still-missing forms of several work orders. Required: CRM customer rules, Settings form rules whose
   * job or customer matches the work order, forms an admin added to it, and the forms chosen for this one job.
   */
  private async formsOf(orders: { id: string; customerId: string }[], withMissing: boolean) {
    const ids = [...new Set(orders.map((o) => o.id))];
    const out = new Map<string, { required: string[]; missing: string[] }>();
    if (!ids.length) return out;
    const [rows, crmRules, settingsRules, added, own, subs] = await Promise.all([
      this.prisma.workOrder.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, category: true, title: true, customer: { select: { name: true } } } }),
      this.prisma.formRule.findMany({ where: { customerId: { in: [...new Set(orders.map((o) => o.customerId))] }, status: 'ACTIVE', required: true } }),
      this.prisma.settingsFormRule.findMany({ where: { active: 'ACTIVE' } }),
      // "Approve & Add Form" on an additional form request makes that form required on this job.
      this.prisma.additionalFormRequest.findMany({ where: { workOrderId: { in: ids }, status: { in: ['FORM_ADDED', 'APPROVED'] } }, select: { workOrderId: true, formRequested: true } }),
      // Chosen on the create form for this job only (WorkOrderRequiredForm).
      this.prisma.workOrderRequiredForm.findMany({ where: { workOrderId: { in: ids } }, select: { workOrderId: true, formName: true } }),
      withMissing
        ? this.prisma.safetyFormSubmission.findMany({
            where: { workOrderId: { in: ids }, status: { in: ['SUBMITTED', 'LOCKED'] }, NOT: returnedForm },
            select: { workOrderId: true, form: { select: { title: true, code: true } } },
          })
        : ([] as { workOrderId: string | null; form: { title: string; code: string } }[]),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    await Promise.all(orders.map(async ({ id, customerId }) => {
      const wo = byId.get(id);
      const hay = `${wo?.category ?? ''} ${wo?.title ?? ''} ${wo?.customer.name ?? ''}`.toUpperCase();
      const matchesJob = (scope?: string | null) => {
        const text = (scope ?? '').toUpperCase();
        if (!text || text.includes('ALL')) return true;
        return hay.includes(text);
      };
      const names = crmRules
        .filter((rule) => rule.customerId === customerId && (matchesJob(rule.appliesTo) || matchesJob(rule.jobType)))
        .map((rule) => rule.formTemplate);
      for (const rule of settingsRules) {
        const token = (rule.appliesTo.split('·').pop() ?? rule.appliesTo).trim().toUpperCase();
        if (!token || !hay.includes(token)) continue;
        names.push(...rule.forms.split(',').map((name) => name.trim()).filter(Boolean));
      }
      names.push(...added.filter((row) => row.workOrderId === id).map((row) => row.formRequested));
      names.push(...own.filter((row) => row.workOrderId === id).map((row) => row.formName));
      const required = [...new Set(names)];
      const done = subs.filter((row) => row.workOrderId === id).flatMap((row) => [row.form.title.toLowerCase(), row.form.code.toLowerCase()]);
      let missing = withMissing
        ? required.filter((name) => {
            const token = name.toLowerCase();
            return !done.some((have) => have === token || have.includes(token) || token.includes(have));
          })
        : [];
      // The client's own filings are only read when the app's submissions leave something open.
      if (missing.length && wo) {
        const { kinds } = await handoffCoverageForWorkOrder(this.prisma, wo.code);
        missing = missing.filter((name) => !handoffCoversForm(name, kinds));
      }
      out.set(id, { required, missing });
    }));
    return out;
  }

  async requiredFormNames(workOrderId: string, customerId: string) {
    return (await this.formsOf([{ id: workOrderId, customerId }], false)).get(workOrderId)?.required ?? [];
  }

  async missingFormNames(workOrderId: string, customerId: string) {
    return (await this.formsOf([{ id: workOrderId, customerId }], true)).get(workOrderId)?.missing ?? [];
  }

  /** Required and submitted form counts per work order, with the names still missing. */
  async formProgress(orders: { id: string; customerId: string }[]) {
    const forms = await this.formsOf(orders, true);
    return new Map([...forms].map(([id, f]) => [id, { required: f.required.length, submitted: f.required.length - f.missing.length, missing: f.missing }]));
  }
}
