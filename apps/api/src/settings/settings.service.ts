import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { type AuthUser } from '../common/decorators/current-user.decorator';
import { isAdmin } from '../auth/guards/admin.guard';
import { maskAnswer } from '../common/utils/mask-phones';
import { auditPhones } from '../hr/payroll-review/cycle-checks';
import { actorLabel } from '../safety/records/safety-input';
import { PrismaService } from '../prisma/prisma.service';
import { linkedWorkOrderPhotos, notSignature, photosForForm } from '../common/r2-media';
import {
  DATA_INTEGRATIONS,
  FORM_DRAFT,
  FORM_LIBRARY_STAT,
  FORM_TEMPLATES,
  NOTIFICATION_PREFERENCES,
  ON_CALL_RULES,
} from './forms.defaults';
import { type FormDocument, type FormField, documentFromSubmission, emptyFormDocument, scalarFields } from './form-documents.data';
import { handoffFilingByNumber, handoffFilingsFor, handoffTemplateCounts, recentHandoffFilings } from './form-handoff.filings';
import { FORM_TEMPLATE_PROFILES, TEMPLATE_PERMISSIONS, formTemplateById, ruleMatchesTemplate } from './form-templates.data';
import {
  RESET_REASONS,
  SYNC_ERROR_CASES,
} from './mobile-sync.defaults';
import {
  BUSINESS_RULES,
  COMPANY_PROFILE,
  GLOBAL_DEFAULTS,
  PAYROLL_RULES,
  RECIPIENTS,
  RETENTION_CLASSES,
  RETENTION_NOTE,
  TIME_CATEGORIES,
} from './settings.defaults';
import {
  FormDraftDto,
  NotificationChannelsDto,
  OnCallRulesDto,
  CompanyProfileDto,
  GlobalDefaultsDto,
  PayrollRulesDto,
  ReorderIdsDto,
  TimeCategoryDto,
  RecordStatusMappingDto,
  CalendarSettingsDto,
  UpdateBusinessRuleDto,
  UpdateRecipientsDto,
  UpdateRetentionClassDto,
} from './dto/settings.dto';

@Injectable()
export class SettingsService implements OnModuleInit {
  private ready: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** The signed-in user as audit rows show people ("R. CRAWFORD"). */
  private async actorName(user: AuthUser) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    return actorLabel(row?.firstName, row?.lastName, user.email);
  }

  onModuleInit() {
    void this.ensure();
    void handoffTemplateCounts(this.prisma).catch(() => undefined);
  }

  /** Seed defaults once per process. Repeating this on every read was the slow part. */
  private ensure() {
    if (!this.ready) {
      this.ready = this.seedSettings().catch((error: unknown) => {
        this.ready = null;
        throw error;
      });
    }
    return this.ready;
  }

  private async seedSettings() {
    const profile = await this.prisma.companyProfile.findUnique({ where: { id: 'default' } });
    if (!profile) {
      await this.prisma.companyProfile.create({ data: COMPANY_PROFILE });
    }
    if ((await this.prisma.businessRule.count()) === 0) {
      await this.prisma.businessRule.createMany({ data: BUSINESS_RULES });
    }
    const policy = await this.prisma.retentionPolicy.findUnique({ where: { id: 'default' } });
    if (!policy) {
      await this.prisma.retentionPolicy.create({
        data: { id: 'default', status: 'DRAFT', note: RETENTION_NOTE },
      });
    }
    if ((await this.prisma.retentionClass.count()) === 0) {
      await this.prisma.retentionClass.createMany({ data: RETENTION_CLASSES });
    }
    const defaults = await this.prisma.globalDefaults.findUnique({ where: { id: 'default' } });
    if (!defaults) {
      await this.prisma.globalDefaults.create({ data: GLOBAL_DEFAULTS });
    }
    if ((await this.prisma.notificationRecipient.count()) === 0) {
      await this.prisma.notificationRecipient.createMany({ data: RECIPIENTS });
    }
    if ((await this.prisma.timeCategory.count()) === 0) {
      await this.prisma.timeCategory.createMany({ data: TIME_CATEGORIES });
    }
    const payroll = await this.prisma.payrollRules.findUnique({ where: { id: 'default' } });
    if (!payroll) {
      await this.prisma.payrollRules.create({ data: PAYROLL_RULES });
    }
    if ((await this.prisma.syncErrorCase.count()) === 0) {
      await this.prisma.syncErrorCase.createMany({ data: SYNC_ERROR_CASES });
    }
    if ((await this.prisma.onCallRules.count()) === 0) {
      await this.prisma.onCallRules.create({ data: ON_CALL_RULES });
    }
    if ((await this.prisma.formLibraryStat.count()) === 0) {
      await this.prisma.formLibraryStat.create({ data: FORM_LIBRARY_STAT });
    }
    if ((await this.prisma.formTemplate.count()) === 0) {
      await this.prisma.formTemplate.createMany({ data: FORM_TEMPLATES });
    }
    // No demo form rules are seeded any more: the 8 that were (CHEVRON GPS PACKET, …) were never client rules.
    if ((await this.prisma.formDraft.count()) === 0) {
      await this.prisma.formDraft.create({ data: FORM_DRAFT });
    }
    if ((await this.prisma.notificationPreference.count()) === 0) {
      const updatedAt = new Date();
      await this.prisma.notificationPreference.createMany({ data: NOTIFICATION_PREFERENCES.map((row) => ({ ...row, updatedAt })) });
    }
    if ((await this.prisma.dataIntegration.count()) === 0) {
      await this.prisma.dataIntegration.createMany({ data: DATA_INTEGRATIONS });
    }
  }

  /** The pay cycle covering today, else the latest one. Null when no cycles exist. */
  private async currentPayCycle() {
    const today = new Date(new Date().toISOString().slice(0, 10));
    const current = await this.prisma.payCycle.findFirst({ where: { startDate: { lte: today }, endDate: { gte: today } }, orderBy: { startDate: 'desc' } });
    return current ?? this.prisma.payCycle.findFirst({ orderBy: { startDate: 'desc' } });
  }

  private async latestAppVersion() {
    const rows = await this.prisma.fieldDevice.findMany({ select: { appVersion: true } });
    return newestVersion(rows.map((row) => row.appVersion));
  }

  async companyProfile() {
    await this.ensure();
    const row = await this.prisma.companyProfile.findUniqueOrThrow({ where: { id: 'default' } });
    return { data: row };
  }

  async saveCompanyProfile(dto: CompanyProfileDto) {
    await this.ensure();
    const row = await this.prisma.companyProfile.update({ where: { id: 'default' }, data: dto });
    return { data: row };
  }

  async businessRules(q?: string, domain?: string, status?: string) {
    await this.ensure();
    const where: Prisma.BusinessRuleWhereInput = {};
    if (domain && domain !== 'ALL') where.domain = domain;
    if (status && status !== 'ALL') where.status = status;
    if (q?.trim()) {
      const contains = q.trim();
      where.OR = [
        { area: { contains, mode: 'insensitive' } },
        { source: { contains, mode: 'insensitive' } },
        { owner: { contains, mode: 'insensitive' } },
        { appliesTo: { contains, mode: 'insensitive' } },
      ];
    }
    const items = await this.prisma.businessRule.findMany({ where, orderBy: { sortOrder: 'asc' } });
    const all = await this.prisma.businessRule.findMany();
    return {
      data: {
        items,
        summary: {
          activeRules: all.filter((row) => row.status === 'ACTIVE').length,
          hardGates: all.filter((row) => row.hardGate).length,
          customerOverrides: all.filter((row) => row.customerOverride).length,
          pendingReview: all.filter((row) => row.pendingReview).length,
        },
        domains: ['ALL', ...new Set(all.map((row) => row.domain))],
      },
    };
  }

  async updateBusinessRule(id: string, dto: UpdateBusinessRuleDto) {
    await this.ensure();
    const existing = await this.prisma.businessRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Business rule not found');
    const status = dto.status ?? existing.status;
    const row = await this.prisma.businessRule.update({
      where: { id },
      data: {
        ...dto,
        pendingReview: status === 'REVIEW',
        statusLabel: dto.statusLabel ?? (status === 'REVIEW' ? 'REVIEW' : 'ACTIVE'),
      },
    });
    return { data: row };
  }

  async overrides(q?: string, domain?: string, days?: string) {
    await this.ensure();
    const where: Prisma.RuleOverrideWhereInput = {};
    const window = Number(days);
    if (Number.isFinite(window) && window > 0) {
      where.occurredAt = { gte: new Date(Date.now() - window * 86_400_000) };
    }
    if (domain && domain !== 'ALL') where.domain = domain;
    if (q?.trim()) {
      const contains = q.trim();
      where.OR = [
        { record: { contains, mode: 'insensitive' } },
        { ruleDomain: { contains, mode: 'insensitive' } },
        { approvedBy: { contains, mode: 'insensitive' } },
        { change: { contains, mode: 'insensitive' } },
      ];
    }
    const items = await this.prisma.ruleOverride.findMany({ where, orderBy: { occurredAt: 'desc' } });
    const domains = await this.prisma.ruleOverride.findMany({ select: { domain: true }, distinct: ['domain'] });
    return { data: { items, domains: ['ALL', ...domains.map((row) => row.domain)] } };
  }

  async retention() {
    await this.ensure();
    const [policy, items] = await Promise.all([
      this.prisma.retentionPolicy.findUniqueOrThrow({ where: { id: 'default' } }),
      this.prisma.retentionClass.findMany({ orderBy: { sortOrder: 'asc' } }),
    ]);
    return { data: { policy, items } };
  }

  async updateRetentionClass(id: string, dto: UpdateRetentionClassDto) {
    await this.ensure();
    const existing = await this.prisma.retentionClass.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Retention class not found');
    if (existing.locked) throw new BadRequestException('This retention class is locked');
    const row = await this.prisma.retentionClass.update({ where: { id }, data: dto });
    return { data: row };
  }

  async previewRetention() {
    await this.ensure();
    const items = await this.prisma.retentionClass.findMany();
    const editable = items.filter((row) => !row.locked);
    return {
      data: {
        affectedClasses: editable.length,
        lockedClasses: items.length - editable.length,
        message: `A policy change would recalculate expiry for ${editable.length} record classes. ${items.length - editable.length} class stays locked under legal hold.`,
      },
    };
  }

  async publishRetention() {
    await this.ensure();
    const policy = await this.prisma.retentionPolicy.update({
      where: { id: 'default' },
      data: { status: 'PUBLISHED' },
    });
    const items = await this.prisma.retentionClass.findMany({ orderBy: { sortOrder: 'asc' } });
    return { data: { policy, items } };
  }

  async globalDefaults() {
    await this.ensure();
    const row = await this.prisma.globalDefaults.findUniqueOrThrow({ where: { id: 'default' } });
    return { data: { ...row, payCycle: payCycleReadout(await this.currentPayCycle()).payCycle } };
  }

  async saveGlobalDefaults(dto: GlobalDefaultsDto) {
    await this.ensure();
    const row = await this.prisma.globalDefaults.update({ where: { id: 'default' }, data: dto });
    return { data: { ...row, payCycle: payCycleReadout(await this.currentPayCycle()).payCycle } };
  }

  async recipients() {
    await this.ensure();
    const items = await this.prisma.notificationRecipient.findMany({ orderBy: { sortOrder: 'asc' } });
    return { data: { items, scope: 'GLOBAL DEFAULTS' } };
  }

  async saveRecipients(dto: UpdateRecipientsDto) {
    await this.ensure();
    await this.prisma.$transaction(
      dto.items.map((item) =>
        this.prisma.notificationRecipient.update({
          where: { id: item.id },
          data: {
            primary: item.primary,
            ccEscalate: item.ccEscalate,
            channel: item.channel,
            trigger: item.trigger,
          },
        }),
      ),
    );
    return this.recipients();
  }

  private static readonly DEFAULT_RECORD_STATUSES = [
    { recordType: 'Work Order', sourceValue: 'Dispatched', internalStatus: 'Active' },
    { recordType: 'Work Order', sourceValue: 'Job Complete', internalStatus: 'Completed' },
    { recordType: 'Sales Ticket', sourceValue: 'Approved for Billing', internalStatus: 'Ready to bill' },
    { recordType: 'Compliance Doc', sourceValue: 'Submitted', internalStatus: 'Complete' },
    { recordType: 'Time Entry', sourceValue: 'Pending QC', internalStatus: 'Needs review' },
  ];

  async recordStatusMappings() {
    if ((await this.prisma.recordStatusMapping.count()) === 0) {
      await this.prisma.recordStatusMapping.createMany({
        data: SettingsService.DEFAULT_RECORD_STATUSES.map((row, i) => ({ ...row, sortOrder: i + 1 })),
      });
    }
    const items = await this.prisma.recordStatusMapping.findMany({ orderBy: { sortOrder: 'asc' } });
    return { data: { items } };
  }

  async createRecordStatusMapping(dto: RecordStatusMappingDto) {
    await this.recordStatusMappings();
    const count = await this.prisma.recordStatusMapping.count();
    const sourceValue = dto.sourceValue.trim();
    if (!sourceValue) throw new BadRequestException('Source value is required');
    const dup = await this.prisma.recordStatusMapping.findUnique({
      where: { recordType_sourceValue: { recordType: dto.recordType, sourceValue } },
    });
    if (dup) throw new BadRequestException('A mapping for this record type and source value already exists');
    const row = await this.prisma.recordStatusMapping.create({
      data: { recordType: dto.recordType, sourceValue, internalStatus: dto.internalStatus, sortOrder: count + 1 },
    });
    return { data: row };
  }

  async updateRecordStatusMapping(id: string, dto: RecordStatusMappingDto) {
    const existing = await this.prisma.recordStatusMapping.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Status mapping not found');
    const sourceValue = dto.sourceValue.trim();
    if (!sourceValue) throw new BadRequestException('Source value is required');
    const dup = await this.prisma.recordStatusMapping.findUnique({
      where: { recordType_sourceValue: { recordType: dto.recordType, sourceValue } },
    });
    if (dup && dup.id !== id) {
      throw new BadRequestException('A mapping for this record type and source value already exists');
    }
    const row = await this.prisma.recordStatusMapping.update({
      where: { id },
      data: { recordType: dto.recordType, sourceValue, internalStatus: dto.internalStatus },
    });
    return { data: row };
  }

  async deleteRecordStatusMapping(id: string) {
    const existing = await this.prisma.recordStatusMapping.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Status mapping not found');
    await this.prisma.recordStatusMapping.delete({ where: { id } });
    return { data: { id } };
  }

  async calendarSettings() {
    const row = await this.prisma.calendarSettings.upsert({
      where: { id: 'default' },
      update: {},
      // Nothing is connected until a real OAuth link exists; the schema default (true) would claim Outlook is on.
      create: { id: 'default', outlookConnected: false },
    });
    return { data: row };
  }

  async saveCalendarSettings(dto: CalendarSettingsDto, user: AuthUser) {
    if (user.role !== 'ADMIN') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only admins can do this' });
    }
    const row = await this.prisma.calendarSettings.upsert({
      where: { id: 'default' },
      update: dto,
      create: { id: 'default', ...dto },
    });
    return { data: row };
  }

  async timeCategories() {
    await this.ensure();
    const items = await this.prisma.timeCategory.findMany({ orderBy: { sortOrder: 'asc' } });
    const used = await this.timeEntryCounts();
    return { data: { items: items.map((row) => ({ ...row, entryCount: used.get(row.code) ?? 0 })) } };
  }

  /** Real time entries per category code (the stored entryCount held sample numbers). */
  private async timeEntryCounts() {
    const byCategory: Record<string, string> = { REGULAR: 'TC-REG', OVERTIME: 'TC-OT', NON_BILLABLE: 'TC-NB', ON_JOB_TRAINING: 'TC-OJT' };
    const rows = await this.prisma.timeEntry.groupBy({ by: ['category'], _count: { _all: true } });
    return new Map(rows.map((row) => [byCategory[row.category], row._count._all]));
  }

  async createTimeCategory(dto: TimeCategoryDto) {
    await this.ensure();
    const count = await this.prisma.timeCategory.count();
    const row = await this.prisma.timeCategory.create({
      data: {
        code: `TC-${Date.now().toString(36).toUpperCase()}`,
        name: dto.name.trim().toUpperCase(),
        entryCount: 0,
        paid: dto.paid,
        billable: dto.billable,
        countsToOt: dto.countsToOt,
        payrollCode: dto.payrollCode,
        sortOrder: count + 1,
      },
    });
    return { data: row };
  }

  async updateTimeCategory(id: string, dto: TimeCategoryDto) {
    await this.ensure();
    const existing = await this.prisma.timeCategory.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Time category not found');
    const row = await this.prisma.timeCategory.update({
      where: { id },
      data: {
        name: dto.name.trim().toUpperCase(),
        paid: dto.paid,
        billable: dto.billable,
        countsToOt: dto.countsToOt,
        payrollCode: dto.payrollCode,
      },
    });
    return { data: row };
  }

  async deleteTimeCategory(id: string) {
    await this.ensure();
    const existing = await this.prisma.timeCategory.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Time category not found');
    const inUse = (await this.timeEntryCounts()).get(existing.code) ?? 0;
    if (inUse > 0) {
      throw new BadRequestException({
        code: 'CATEGORY_IN_USE',
        message: `Cannot delete — ${inUse} entries use this category`,
      });
    }
    await this.prisma.timeCategory.delete({ where: { id } });
    return { data: { id } };
  }

  async reorderTimeCategories(dto: ReorderIdsDto) {
    await this.ensure();
    await this.prisma.$transaction(
      dto.ids.map((id, index) =>
        this.prisma.timeCategory.update({ where: { id }, data: { sortOrder: index + 1 } }),
      ),
    );
    return this.timeCategories();
  }

  async payrollRules() {
    await this.ensure();
    const row = await this.prisma.payrollRules.findUniqueOrThrow({ where: { id: 'default' } });
    return { data: await this.withPayrollReadouts(row) };
  }

  async savePayrollRules(dto: PayrollRulesDto) {
    await this.ensure();
    const row = await this.prisma.payrollRules.update({ where: { id: 'default' }, data: dto });
    return { data: await this.withPayrollReadouts(row) };
  }

  /** Records the export on the latest pay cycle, the same stamp /hr/payroll-export sets. */
  async exportPayroll() {
    await this.ensure();
    const latest = await this.prisma.payCycle.findFirst({ orderBy: { startDate: 'desc' }, select: { id: true } });
    if (latest) await this.prisma.payCycle.update({ where: { id: latest.id }, data: { payrollReportAt: new Date() } });
    return this.payrollRules();
  }

  /** Current cycle start, last export and next close come from the pay cycles; the stored text was sample data. */
  private async withPayrollReadouts<T extends object>(row: T) {
    const [exported, next, current] = await Promise.all([
      this.prisma.payCycle.findFirst({ where: { payrollReportAt: { not: null } }, orderBy: { payrollReportAt: 'desc' } }),
      this.prisma.payCycle.findFirst({ where: { lockAt: { gt: new Date() } }, orderBy: { lockAt: 'asc' } }),
      this.currentPayCycle(),
    ]);
    const day = cycleDay;
    return {
      ...row,
      currentCycleStart: payCycleReadout(current).currentCycleStart,
      lastExportLabel: exported ? `CYCLE ${exported.code} · ${day(exported.startDate)} – ${day(exported.endDate)}` : 'NO PAYROLL EXPORTED YET',
      lastExportDate: exported?.payrollReportAt ? day(exported.payrollReportAt) : '—',
      nextCloseLabel: next?.lockAt ? `CYCLE ${next.code} LOCKS ${day(next.lockAt)}` : 'NO CYCLE LOCK SCHEDULED',
      nextCloseDate: next ? day(next.endDate) : '—',
    };
  }

  async mobileSync(
    q?: string,
    status?: string,
    page = 1,
    sort = 'ATTENTION',
    pageSize = 8,
    crew?: string,
    version?: string,
  ) {
    await this.ensure();
    const size = Math.min(100, Math.max(1, pageSize || 8));
    const latestVersion = await this.latestAppVersion();
    const where: Prisma.FieldDeviceWhereInput = {};
    if (q?.trim()) {
      const contains = q.trim();
      where.OR = [
        { technician: { contains, mode: 'insensitive' } },
        { deviceId: { contains, mode: 'insensitive' } },
        { truck: { contains, mode: 'insensitive' } },
      ];
    }
    if (status === 'QUEUED') where.queued = { gt: 0 };
    else if (status && status !== 'ALL') {
      where.status = status === 'NEEDS_ATTENTION' ? { in: ['OFFLINE', 'ITEM_FAILED', 'SYNCING'] } : status;
    }
    if (crew && crew !== 'ALL') where.crew = crew;
    if (version === 'LATEST') where.appVersion = latestVersion;
    if (version === 'OUTDATED') where.appVersion = { not: latestVersion };
    const rows = await this.prisma.fieldDevice.findMany({
      where,
      include: {
        queueItems: { orderBy: { sortOrder: 'asc' } },
        incidents: { select: { code: true } },
      },
    });
    const rank: Record<string, number> = { OFFLINE: 0, ITEM_FAILED: 1, SYNCING: 2, UP_TO_DATE: 3 };
    rows.sort((a, b) => {
      if (sort === 'TECHNICIAN') return a.technician.localeCompare(b.technician);
      if (sort === 'DEVICE_ID') return a.deviceId.localeCompare(b.deviceId);
      if (sort === 'LAST_SYNC') return a.syncAge - b.syncAge;
      return (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || a.sortOrder - b.sortOrder;
    });
    const current = Math.max(1, page);
    const start = (current - 1) * size;
    const crews = await this.prisma.fieldDevice.findMany({ select: { crew: true }, distinct: ['crew'], orderBy: { crew: 'asc' } });
    return {
      data: {
        items: rows.slice(start, start + size),
        summary: await this.deviceSummary(),
        crews: crews.map((row) => row.crew).filter((value): value is string => Boolean(value)),
        latestVersion,
        resetReasons: [...RESET_REASONS],
        page: current,
        pageSize: size,
        total: rows.length,
      },
    };
  }

  async forceSyncAll(ids?: string[]) {
    await this.ensure();
    const devices = await this.prisma.fieldDevice.findMany({
      where: ids?.length ? { id: { in: ids } } : { status: { not: 'UP_TO_DATE' } },
    });
    const started: string[] = [];
    const deferred: string[] = [];
    for (const device of devices) {
      if (device.status === 'OFFLINE') {
        await this.noteForceSync(device.id);
        deferred.push(device.deviceId);
      } else {
        await this.applyForceSync(device.id);
        started.push(`${device.technician} · ${device.deviceId}`);
      }
    }
    const page = await this.mobileSync();
    return { data: { ...page.data, started, deferred } };
  }

  async forceSyncDevice(id: string) {
    await this.ensure();
    const device = await this.prisma.fieldDevice.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Device not found');
    const deferred = device.status === 'OFFLINE';
    if (deferred) await this.noteForceSync(device.id);
    else await this.applyForceSync(device.id);
    return { data: { deferred, technician: device.technician, deviceId: device.deviceId } };
  }

  async resetDevice(id: string, reason: string, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    if (!RESET_REASONS.includes(reason as (typeof RESET_REASONS)[number])) {
      throw new BadRequestException({ code: 'RESET_REASON_REQUIRED', message: 'Choose a reset reason' });
    }
    const existing = await this.prisma.fieldDevice.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Device not found');
    await this.prisma.deviceReset.create({ data: { deviceId: id, reason, actorName: actor } });
    await this.prisma.fieldDeviceQueueItem.deleteMany({ where: { deviceId: id } });
    await this.prisma.fieldDevice.update({
      where: { id },
      data: {
        status: 'UP_TO_DATE',
        statusLabel: 'UP TO DATE',
        failed: 0,
        queued: 0,
        attention: false,
        lastSyncLabel: 'JUST NOW',
        lastSyncDetail: null,
        syncAge: 0,
      },
    });
    await this.prisma.deviceHistoryEvent.create({
      data: {
        deviceId: id,
        whenLabel: 'NOW',
        title: 'DEVICE RESET',
        detail: `${reason} · ${actor}`,
        status: 'UPDATED',
        sortOrder: 0,
      },
    });
    return { data: { id, reason } };
  }

  async contactTechnician(id: string) {
    await this.ensure();
    const device = await this.prisma.fieldDevice.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Device not found');
    return {
      data: {
        message: `Message queued for ${device.technician} · ${device.truck}`,
        phone: device.phone,
        email: device.email,
      },
    };
  }

  async contactTechnicians(ids: string[]) {
    await this.ensure();
    const devices = await this.prisma.fieldDevice.findMany({ where: { id: { in: ids } } });
    if (!devices.length) throw new NotFoundException('Device not found');
    return {
      data: {
        message: `Message queued for ${devices.map((device) => device.technician).join(', ')}`,
        count: devices.length,
      },
    };
  }

  async deviceHistory(id: string) {
    await this.ensure();
    const device = await this.prisma.fieldDevice.findUnique({
      where: { id },
      include: { history: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!device) throw new NotFoundException('Device not found');
    return {
      data: {
        deviceId: device.deviceId,
        technician: device.technician,
        truck: device.truck,
        platform: device.platform,
        appVersion: device.appVersion,
        events: device.history,
      },
    };
  }

  async syncIncident(code: string) {
    await this.ensure();
    const incident = await this.prisma.syncIncident.findUnique({
      where: { code },
      include: {
        device: true,
        items: { orderBy: { sortOrder: 'asc' } },
        steps: { orderBy: { sortOrder: 'asc' } },
        attempts: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!incident) throw new NotFoundException('Sync error not found');
    const cases = await this.prisma.syncErrorCase.findMany({ orderBy: { sortOrder: 'asc' } });
    return { data: { ...incident, cases } };
  }

  async setIncidentStep(code: string, stepId: string, done: boolean, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    const step = await this.prisma.syncIncidentStep.findFirst({ where: { id: stepId, incident: { code } } });
    if (!step) throw new NotFoundException('Resolution step not found');
    await this.prisma.syncIncidentStep.update({ where: { id: stepId }, data: { done } });
    if (done) await this.addAttempt(step.incidentId, 'NOW', `STEP ${step.number} CHECKED · ${actor}`, 'default');
    return this.syncIncident(code);
  }

  async retryIncident(code: string) {
    await this.ensure();
    const incident = await this.prisma.syncIncident.findUnique({ where: { code }, include: { device: true } });
    if (!incident) throw new NotFoundException('Sync error not found');
    if (incident.retryMode === 'WAITING') {
      throw new BadRequestException({
        code: 'WAITING_FOR_SIGN_IN',
        message: 'Waiting for the technician to sign in',
      });
    }
    const offline = incident.device.status === 'OFFLINE';
    await this.addAttempt(
      incident.id,
      'NOW',
      offline ? 'RETRY QUEUED UNTIL THE DEVICE RECONNECTS' : `RETRY REQUESTED · ${code}`,
      offline ? 'danger' : 'default',
    );
    if (!offline) {
      await this.prisma.fieldDevice.update({
        where: { id: incident.deviceId },
        data: { status: 'SYNCING', statusLabel: 'SYNCING', lastSyncLabel: 'SYNCING NOW', syncAge: 0 },
      });
    }
    return this.syncIncident(code);
  }

  async discardIncident(code: string, reason: string, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    const incident = await this.prisma.syncIncident.findUnique({ where: { code } });
    if (!incident) throw new NotFoundException('Sync error not found');
    await this.prisma.syncIncident.update({
      where: { id: incident.id },
      data: { discarded: true, discardReason: reason, statusNote: 'DISCARDED' },
    });
    await this.prisma.fieldDeviceQueueItem.deleteMany({ where: { deviceId: incident.deviceId, errorCode: code } });
    const remaining = await this.prisma.fieldDeviceQueueItem.findMany({ where: { deviceId: incident.deviceId } });
    const failed = remaining.filter((item) => item.status === 'FAILED').length;
    const queued = remaining.filter((item) => item.status === 'QUEUED').length;
    await this.prisma.fieldDevice.update({
      where: { id: incident.deviceId },
      data: {
        failed,
        queued,
        attention: failed > 0,
        status: failed > 0 ? 'ITEM_FAILED' : queued > 0 ? 'OFFLINE' : 'UP_TO_DATE',
        statusLabel: failed > 0 ? 'ITEM FAILED' : queued > 0 ? 'OFFLINE' : 'UP TO DATE',
      },
    });
    await this.addAttempt(incident.id, 'NOW', `ITEM DISCARDED · ${reason} · ${actor}`, 'danger');
    return this.syncIncident(code);
  }

  private async noteForceSync(id: string) {
    await this.prisma.deviceHistoryEvent.create({
      data: {
        deviceId: id,
        whenLabel: 'NOW',
        title: 'FORCE SYNC REQUESTED',
        detail: 'ITEMS WILL UPLOAD WHEN THE DEVICE RECONNECTS',
        status: 'QUEUED',
        sortOrder: 0,
      },
    });
  }

  private async addAttempt(incidentId: string, timeLabel: string, message: string, tone: string) {
    const count = await this.prisma.syncIncidentAttempt.count({ where: { incidentId } });
    await this.prisma.syncIncidentAttempt.create({
      data: { incidentId, timeLabel, message, tone, sortOrder: count + 1 },
    });
  }

  private async applyForceSync(id: string) {
    const device = await this.prisma.fieldDevice.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Device not found');
    await this.prisma.fieldDeviceQueueItem.deleteMany({ where: { deviceId: id, status: 'QUEUED' } });
    const failed = await this.prisma.fieldDeviceQueueItem.count({ where: { deviceId: id, status: 'FAILED' } });
    await this.prisma.fieldDevice.update({
      where: { id },
      data: {
        queued: 0,
        failed,
        status: failed ? 'ITEM_FAILED' : 'UP_TO_DATE',
        statusLabel: failed ? 'ITEM FAILED' : 'UP TO DATE',
        lastSyncLabel: failed ? device.lastSyncLabel : 'JUST NOW',
        lastSyncDetail: failed ? device.lastSyncDetail : null,
        attention: failed > 0,
      },
    });
  }

  private async deviceSummary() {
    const rows = await this.prisma.fieldDevice.findMany();
    const offline = rows.find((row) => row.status === 'OFFLINE');
    return {
      devices: rows.length,
      upToDate: rows.filter((row) => row.status === 'UP_TO_DATE').length,
      queued: rows.reduce((total, row) => total + row.queued, 0),
      failed: rows.reduce((total, row) => total + row.failed, 0),
      offline: rows.filter((row) => row.status === 'OFFLINE').length,
      attention: rows.filter((row) => row.status === 'OFFLINE' || row.status === 'ITEM_FAILED').length,
      offlineName: offline ? `${offline.technician} · ${offline.truck}` : '',
      latestVersion: newestVersion(rows.map((row) => row.appVersion)),
    };
  }

  /** Who can sign in now, by name only, for the pickers on the safety screens. The full list of logins is for admins. */
  async staffNames() {
    const users = await this.prisma.user.findMany({
      where: { status: { in: ['ACTIVE', 'LOCKED'] } },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    const items = users
      .map(({ id, firstName, lastName, email }) => ({
        id,
        name: [firstName, lastName].filter(Boolean).join(' ').toUpperCase() || actorLabel(null, null, email),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { data: { items } };
  }

  async accessAudit(q?: string, type?: string, result?: string, severity?: string, actor?: string, range?: string, chip?: string, page = 1, pageSize = 8, sort = 'RECENT') {
    await this.ensure();
    const size = Math.min(100, Math.max(1, pageSize || 8));
    const now = Date.now();
    const dayAgo = new Date(now - 86_400_000);
    const weekAgo = new Date(now - 7 * 86_400_000);
    const where: Prisma.AccessAuditEventWhereInput = {};
    if (q?.trim()) {
      const contains = q.trim();
      where.OR = [
        { actor: { contains, mode: 'insensitive' } },
        { action: { contains, mode: 'insensitive' } },
        { target: { contains, mode: 'insensitive' } },
      ];
    }
    if (type && type !== 'ALL') where.type = type;
    if (result && result !== 'ALL') where.result = result;
    if (severity && severity !== 'ALL') where.severity = severity;
    if (actor && actor !== 'ALL') where.actor = actor;
    if (range === 'TODAY') where.occurredAt = { gte: dayAgo };
    if (range === 'WEEK') where.occurredAt = { gte: weekAgo };
    // Chips are the types writeAudit and restricted-data reveal/edit produce; nothing writes SYSTEM, LOGIN or FAILED.
    if (chip === 'PERMISSION' || chip === 'USER' || chip === 'AUTH' || chip === 'DATA') where.type = chip;
    const orderBy =
      sort === 'NEWEST' ? { occurredAt: 'desc' as const }
      : sort === 'ACTOR' ? { actor: 'asc' as const }
      : sort === 'ACTION' ? { action: 'asc' as const }
      : { sortOrder: 'asc' as const };
    const rows = await this.prisma.accessAuditEvent.findMany({ where, orderBy });
    const all = await this.prisma.accessAuditEvent.findMany();
    const inWeek = (date: Date) => date >= weekAgo;
    const inToday = (date: Date) => date >= dayAgo;
    const current = Math.max(1, page);
    const start = (current - 1) * size;
    const actors = [...new Set(all.map((row) => row.actor))].sort();
    return {
      data: {
        items: rows.slice(start, start + size).map((row) => this.presentAudit(row)),
        summary: {
          today: all.filter((row) => inToday(row.occurredAt) && row.action !== 'LOGIN').length,
          week: all.filter((row) => inWeek(row.occurredAt)).length,
          permChanges: all.filter((row) => inWeek(row.occurredAt) && row.type === 'PERMISSION').length,
          logins: all.filter((row) => inToday(row.occurredAt) && row.action === 'LOGIN' && row.result === 'SUCCESS').length,
          failed: all.filter((row) => inWeek(row.occurredAt) && row.result === 'FAILED').length,
          permission: all.filter((row) => row.type === 'PERMISSION').length,
          user: all.filter((row) => row.type === 'USER').length,
          auth: all.filter((row) => row.type === 'AUTH').length,
          data: all.filter((row) => row.type === 'DATA').length,
        },
        actors,
        page: current,
        pageSize: size,
        total: rows.length,
      },
    };
  }

  private presentAudit(row: { drawer: string; sortOrder: number; type: string; detail: string; method: string; timeLabel: string; ip: string }) {
    let extra: Record<string, string> = {};
    try {
      extra = row.drawer ? JSON.parse(row.drawer) as Record<string, string> : {};
    } catch {
      extra = {};
    }
    return {
      ...row,
      drawer: {
        eventCode: extra.eventCode ?? `AUD-${20000 + row.sortOrder}`,
        kind: extra.kind ?? `${row.type} CHANGE`,
        actorRole: extra.actorRole ?? '',
        targetMeta: extra.targetMeta ?? '',
        before: extra.before ?? row.detail,
        after: extra.after ?? '',
        location: extra.location ?? '',
        session: extra.session ?? row.method,
        timestampFull: extra.timestampFull ?? row.timeLabel,
        ip: row.ip,
      },
    };
  }

  async onCallRules() {
    await this.ensure();
    const row = await this.prisma.onCallRules.findUnique({ where: { id: 'default' } });
    return { data: row };
  }

  async saveOnCallRules(dto: OnCallRulesDto) {
    await this.ensure();
    const row = await this.prisma.onCallRules.update({ where: { id: 'default' }, data: dto });
    return { data: row };
  }

  async formLibrary(category?: string) {
    await this.ensure();
    const items = await this.prisma.formTemplate.findMany({
      where: category && category !== 'ALL' ? { category } : undefined,
      orderBy: { sortOrder: 'asc' },
    });
    for (const profile of FORM_TEMPLATE_PROFILES) {
      if (items.some((row) => row.name.toUpperCase() === profile.name)) continue;
      if (category && category !== 'ALL' && category !== profile.category) continue;
      items.push({
        id: profile.id,
        name: profile.name,
        category: profile.category,
        submissions: 0,
        sortOrder: 100 + items.length,
      });
    }
    const activeTemplates = items.length;
    const seededCounts = await handoffTemplateCounts(this.prisma);
    return {
      data: {
        items: items.map((row) => {
          const profile = formTemplateById(row.name);
          return {
            ...row,
            // Only handoff counts are real; the stored column held sample numbers. Unknown is null ("—").
            submissions: profile ? (seededCounts.get(profile.id) ?? null) : null,
            templateId: profile?.id ?? null,
          };
        }),
        // Nothing records missing-field, import-failure or review counts yet: null, shown as "not tracked".
        summary: { activeTemplates, submissions: [...seededCounts.values()].reduce((sum, n) => sum + n, 0), missingRequired: null, failedImports: null, pendingReview: null },
      },
    };
  }

  async formTemplate(id: string) {
    await this.ensure();
    const profile = formTemplateById(id);
    const stored = profile
      ? await this.prisma.formTemplate.findFirst({ where: { name: { equals: profile.name, mode: 'insensitive' } } })
      : await this.prisma.formTemplate.findFirst({ where: { name: { equals: decodeURIComponent(id).replace(/-/g, ' '), mode: 'insensitive' } } });
    if (!profile && !stored) throw new NotFoundException('Form template not found');
    const name = profile?.name ?? stored!.name;
    const title = profile?.title ?? stored!.name;
    const tokens = profile?.tokens ?? [name];
    const names = [...new Set([name, title])];
    const [submissions, rules, mobile] = await Promise.all([
      this.prisma.formSubmission.findMany({
        where: { OR: names.map((formType) => ({ formType: { equals: formType, mode: 'insensitive' } })) },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.settingsFormRule.findMany({ where: { active: { not: 'ARCHIVED' } }, orderBy: { sortOrder: 'asc' } }),
      this.prisma.safetyFormSubmission.findMany({
        where: { OR: tokens.map((token) => ({ form: { OR: [{ title: { contains: token, mode: 'insensitive' } }, { code: { contains: token, mode: 'insensitive' } }] } })) },
        include: { form: { select: { title: true, code: true } } },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);
    const seeded = profile ? await handoffFilingsFor(this.prisma, profile.id) : null;
    const filed = seeded?.filings ?? [];
    const filings = [
      ...filed,
      ...mobile
        .filter((row) => !filed.some((item) => item.formNumber === row.code))
        .map((row) => ({
          id: row.id,
          submittedLabel: (row.submittedAt ?? row.createdAt).toISOString().slice(0, 10),
          formNumber: row.code,
          workOrder: row.workOrderCode || '—',
          customer: row.customerName || '—',
          submittedBy: row.submittedByName || '—',
          review: row.status,
          source: 'MOBILE',
        })),
    ];
    return {
      data: {
        id: profile?.id ?? stored!.id,
        name,
        title,
        category: profile?.category ?? stored!.category,
        // No template versioning, status, source, approval or billing flags are recorded yet.
        version: null,
        source: null,
        status: null,
        ownerModule: profile?.ownerModule ?? stored!.category,
        jobTypes: profile?.jobTypes ?? stored!.category,
        mobileEnabled: profile?.mobileEnabled ?? 'YES',
        payrollBlocking: profile?.payrollBlocking ?? 'NO',
        approvalRequired: null,
        billingImpact: null,
        submissionsThisCycle: seeded?.count ?? null,
        filingsNote: seeded?.count
          ? `${seeded.count.toLocaleString('en-US')} ON FILE FROM THE HANDOFF · SHOWING THE ${seeded.filings.length} MOST RECENT`
          : null,
        autoUpdates: profile?.autoUpdates ?? stored!.category,
        flow: profile?.flow ?? stored!.category,
        whereUsed: `ATTACHED AUTOMATICALLY THROUGH REQUIRED FORM RULES AND SHOWN ON THE TECHNICIAN'S WORK ORDER. SUBMISSIONS FLOW INTO ${profile?.flow ?? stored!.category}.`,
        rules: profile?.showAllRules ? rules : rules.filter((rule) => ruleMatchesTemplate(rule.forms, tokens)),
        // No version history is recorded; earlier versions lived in GoCanvas.
        versions: [],
        permissions: TEMPLATE_PERMISSIONS,
        filings,
        submissions,
        mobile: mobile.map((row) => ({
          id: row.id,
          code: row.code,
          formType: row.form.title,
          customer: row.customerName || '—',
          submittedBy: row.submittedByName || '—',
          submittedLabel: (row.submittedAt ?? row.createdAt).toISOString().slice(0, 10),
          review: row.status,
          source: 'MOBILE',
        })),
      },
    };
  }

  /** Mobile submissions plus the recent handoff filings of every form, newest first. */
  async formSubmissions(q?: string, review?: string) {
    const [filings, mobile] = await Promise.all([
      recentHandoffFilings(this.prisma),
      this.prisma.safetyFormSubmission.findMany({ include: { form: { select: { title: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    const all = [
      ...mobile.map((row) => ({
        id: row.id,
        day: (row.submittedAt ?? row.createdAt).getTime(),
        submittedLabel: (row.submittedAt ?? row.createdAt).toISOString().slice(0, 10),
        formType: row.form.title.toUpperCase(),
        formNumber: row.code,
        customer: row.customerName || '—',
        submittedBy: row.submittedByName || '—',
        review: row.status,
        source: 'MOBILE',
        linked: row.workOrderCode || '—',
        // Mobile filings don't count their attachments, so none is claimed.
        attachments: null as number | null,
      })),
      ...filings.map(({ templateId, filing }) => ({
        id: filing.id,
        day: Date.parse(filing.submittedLabel) || 0,
        submittedLabel: filing.submittedLabel,
        formType: formTemplateById(templateId)?.title ?? filing.source,
        formNumber: filing.formNumber,
        customer: filing.customer,
        submittedBy: filing.submittedBy,
        review: filing.review,
        source: 'HANDOFF',
        linked: filing.workOrder,
        // Imported filings' photos sit on the work order / record, not counted per form here: unknown, not 0.
        attachments: null as number | null,
      })),
    ]
      .sort((a, b) => b.day - a.day)
      .map(({ day: _day, ...row }, index) => ({ ...row, weather: '—', sortOrder: index }));
    const needle = q?.trim().toLowerCase();
    const items = all.filter(
      (row) =>
        (!review || review === 'ALL' || row.review === review) &&
        (!needle || [row.formType, row.formNumber, row.customer, row.submittedBy].some((part) => part.toLowerCase().includes(needle))),
    );
    return { data: { items, rejected: all.filter((row) => row.review === 'REJECTED').length } };
  }

  /** A filed submission by its form number (or mobile id). Never a sample: unknown numbers get an empty "not on file" page. */
  // Phone numbers in the form's answers show their last 4; `reveal` shows them to admins only, and logs it.
  async formDocument(id: string, user: AuthUser, reveal = false) {
    const admin = await isAdmin(this.prisma, user.id);
    let hasPhones = false;
    const answers = (source: unknown) => {
      const full = scalarFields(source);
      const masked = full.map((f) => ({ ...f, value: maskAnswer(f.label, f.value) }));
      if (masked.every((f, i) => f.value === full[i].value)) return full;
      hasPhones = true;
      return reveal && admin ? full : masked;
    };
    const { data } = await this.filedDocument(id, answers);
    if (hasPhones && reveal && admin) await auditPhones(this.prisma, user, `FORM ${data.id.toUpperCase()}`);
    return { data: { ...data, canReveal: hasPhones && admin } };
  }

  private async filedDocument(id: string, answers: (source: unknown) => FormField[]) {
    await this.ensure();
    const submission = await this.prisma.formSubmission.findFirst({
      where: { formNumber: { equals: id, mode: 'insensitive' } },
    });
    if (submission) return { data: documentFromSubmission(submission) };
    const mobile = await this.prisma.safetyFormSubmission.findFirst({
      where: { OR: [{ id }, { code: { equals: id, mode: 'insensitive' } }] },
      include: { form: { select: { title: true } } },
    });
    if (mobile) {
      const extra = [
        ...answers(mobile.meta),
        ...answers(mobile.values),
        ...(mobile.workOrderCode ? [{ label: 'WORK ORDER', value: mobile.workOrderCode }] : []),
        ...(mobile.locationLabel ? [{ label: 'LOCATION', value: mobile.locationLabel }] : []),
      ];
      return {
        data: await this.withPhotos(documentFromSubmission(
          {
            formType: mobile.form.title,
            formNumber: mobile.code,
            customer: mobile.customerName || '—',
            submittedBy: mobile.submittedByName || '—',
            submittedLabel: (mobile.submittedAt ?? mobile.createdAt).toISOString().slice(0, 10),
            review: mobile.status,
          },
          extra,
        ), mobile.workOrderCode, mobile.form.title),
      };
    }
    const handoff = await handoffFilingByNumber(this.prisma, decodeURIComponent(id));
    if (handoff) {
      const { filing, payload } = handoff;
      const formType = formTemplateById(handoff.templateId)?.title ?? filing.source;
      return {
        data: await this.withPhotos(documentFromSubmission(
          {
            formType,
            formNumber: filing.formNumber,
            customer: filing.customer,
            submittedBy: filing.submittedBy,
            submittedLabel: filing.submittedLabel,
            review: filing.review,
          },
          [
            ...(filing.workOrder !== '—' ? [{ label: 'WORK ORDER', value: filing.workOrder }] : []),
            { label: 'SOURCE', value: filing.source },
            ...answers(payload),
          ],
        ), filing.workOrder, formType),
      };
    }
    return { data: emptyFormDocument(id) };
  }

  /** Adds the photos the work order holds for this form (signatures left out). No photos, no section. */
  // shortcut: matched by work order + form name (as mobile-forms does), so several filings of one form on a WO share photos; narrow by media ids (safety-forms.service) if that matters.
  private async withPhotos(doc: FormDocument, workOrder: string | null, formTitle: string) {
    if (!workOrder || workOrder === '—') return doc;
    const urls = photosForForm(await linkedWorkOrderPhotos(this.prisma, workOrder), formTitle)
      .filter(notSignature)
      .map((photo) => photo.url);
    if (urls.length) doc.sections.splice(-1, 0, { kind: 'pictures', title: 'PHOTOS', urls });
    return doc;
  }

  async markSubmissionsReviewed() {
    await this.ensure();
    await this.prisma.formSubmission.updateMany({ where: { review: 'PENDING REVIEW' }, data: { review: 'APPROVED' } });
    return this.formSubmissions();
  }

  async formRules(q?: string, windows?: string) {
    await this.ensure();
    const selected = (windows ?? 'ACTIVE,CURRENT,FUTURE').split(',').filter(Boolean);
    const items = await this.prisma.settingsFormRule.findMany({ orderBy: { sortOrder: 'asc' } });
    const filtered = items.filter((row) => !q?.trim() || `${row.name} ${row.appliesTo}`.toLowerCase().includes(q.trim().toLowerCase()));
    const windowed = filtered.filter((row) => selected.includes(row.window));
    return { data: { items: windowed } };
  }

  async archivedCanvases(q?: string, windows?: string) {
    await this.ensure();
    const selected = (windows ?? 'ACTIVE,CURRENT,FUTURE').split(',').filter(Boolean);
    const items = await this.prisma.archivedCanvas.findMany({ where: { restored: false }, orderBy: { sortOrder: 'asc' } });
    const filtered = items.filter((row) => selected.includes(row.window) && (!q?.trim() || row.name.toLowerCase().includes(q.trim().toLowerCase())));
    return { data: { items: filtered } };
  }

  async restoreArchivedCanvas(id: string) {
    await this.ensure();
    const row = await this.prisma.archivedCanvas.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Archived form not found');
    await this.prisma.archivedCanvas.update({ where: { id }, data: { restored: true } });
    const count = await this.prisma.formTemplate.count();
    await this.prisma.formTemplate.create({ data: { name: row.name, category: 'OPERATIONS', submissions: 0, sortOrder: count + 1 } });
    return this.archivedCanvases();
  }

  async formDraft() {
    await this.ensure();
    const row = await this.prisma.formDraft.findUnique({ where: { id: 'current' } });
    return { data: row ? { ...row, sections: JSON.parse(row.sectionsJson) } : null };
  }

  async notificationPreferences() {
    await this.ensure();
    const items = await this.prisma.notificationPreference.findMany({ orderBy: { sortOrder: 'asc' } });
    return { data: { items } };
  }

  async saveNotificationPreference(code: string, dto: NotificationChannelsDto) {
    await this.ensure();
    const existing = await this.prisma.notificationPreference.findUnique({ where: { code } });
    if (!existing) throw new NotFoundException('Notification not found');
    const row = await this.prisma.notificationPreference.update({ where: { code }, data: dto });
    return { data: row };
  }

  async dataIntegrations() {
    await this.ensure();
    const items = await this.prisma.dataIntegration.findMany({ orderBy: { sortOrder: 'asc' } });
    return { data: { items } };
  }

  /**
   * The start-up data steps (scripts/run-data-steps.cjs): each marker with its date, and what the last start that had
   * something to run did (ran, failed, waiting). `counts` is read only for that one row: other rows hold load details.
   */
  async dataSteps() {
    const [markers, lastRun] = await Promise.all([
      this.prisma.handoffLoad.findMany({ where: { id: { not: 'data-steps' } }, select: { id: true, version: true, loadedAt: true }, orderBy: { loadedAt: 'asc' } }),
      this.prisma.handoffLoad.findUnique({ where: { id: 'data-steps' } }),
    ]);
    return {
      data: {
        // The v8 marker's value is its list of 32 parts: too long to show.
        markers: markers.map((row) => ({ ...row, version: row.version.length > 40 ? `${row.version.split(',').length} parts` : row.version })),
        lastRun: lastRun && { at: lastRun.loadedAt, outcome: lastRun.version, ...(lastRun.counts as object) },
      },
    };
  }

  async saveFormDraft(dto: FormDraftDto) {
    await this.ensure();
    const row = await this.prisma.formDraft.upsert({
      where: { id: 'current' },
      update: { title: dto.title, sectionsJson: JSON.stringify(dto.sections) },
      create: { id: 'current', title: dto.title, sectionsJson: JSON.stringify(dto.sections) },
    });
    const name = dto.title.trim().toUpperCase() || 'UNTITLED FORM';
    const existing = await this.prisma.formTemplate.findFirst({ where: { name } });
    if (!existing) {
      const count = await this.prisma.formTemplate.count();
      await this.prisma.formTemplate.create({ data: { name, category: 'OPERATIONS', submissions: 0, sortOrder: count + 1 } });
    }
    const mobileCode = await this.publishBuilderForm(name, dto.sections);
    return { data: { ...row, sections: dto.sections, mobileCode } };
  }

  /** The generated canvas becomes a mobile form the technician can open. */
  private async publishBuilderForm(title: string, sections: FormDraftDto['sections']) {
    const slug = title.replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'FORM';
    const code = `SF-${slug}`;
    const definition = sections.map((section) => {
      const screen = readBuilderConfig(section.config);
      return {
        id: section.id,
        title: section.title,
        required: section.required,
        style: screen.style,
        showFieldsOnPdf: screen.showFieldsOnPdf,
        showFieldsOnWeb: screen.showFieldsOnWeb,
        showScreenName: screen.showScreenName,
        pageBreakAfter: screen.pageBreakAfter,
        conditions: screen.conditions,
        fields: section.fields.map((field) => {
          const settings = readBuilderConfig(field.config);
          return {
            id: field.id,
            type: MOBILE_FIELD_TYPE[field.kind] ?? 'TEXT',
            label: field.label,
            placeholder: field.placeholder,
            required: Boolean(settings.required),
            options: Array.isArray(settings.choices) ? settings.choices : [],
            style: settings.style,
            conditions: settings.conditions,
          };
        }),
      };
    });
    const payload = definition as Prisma.InputJsonValue;
    await this.prisma.safetyForm.upsert({
      where: { code },
      update: { title, status: 'ACTIVE', definition: payload },
      create: { code, title, status: 'ACTIVE', version: 'V1.0', definition: payload },
    });
    return code;
  }

  private async writeAudit(entry: { actor: string; action: string; target: string; detail: string; type: string; result: string; severity: string }) {
    await this.prisma.accessAuditEvent.create({
      data: {
        ...entry,
        occurredAt: new Date(),
        timeLabel: 'NOW',
        // shortcut: the request IP is not passed down yet; show none rather than a made-up one
        ip: '—',
        method: 'WEB',
        sortOrder: 0,
      },
    });
  }
}

/** Highest app version any registered device reports (V3.10.0 beats V3.9.2). */
const cycleDay = (d: Date) =>
  d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).toUpperCase();

/** Settings read-outs for one pay cycle ("—" when there is none). */
export function payCycleReadout(cycle: { code: string; startDate: Date; endDate: Date } | null) {
  if (!cycle) return { currentCycleStart: '—', payCycle: '—' };
  return {
    currentCycleStart: cycleDay(cycle.startDate),
    payCycle: `CYCLE ${cycle.code} · ${cycleDay(cycle.startDate)} – ${cycleDay(cycle.endDate)}`,
  };
}

function newestVersion(versions: string[]) {
  const parts = (value: string) => value.replace(/^V/i, '').split('.').map(Number);
  return versions.filter(Boolean).sort((a, b) => {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
    return 0;
  })[0] ?? '—';
}

const MOBILE_FIELD_TYPE: Record<string, string> = {
  TEXT: 'TEXT',
  NUMBER: 'NUMBER',
  'STATIC TEXT': 'STATIC_TEXT',
  CALCULATOR: 'CALCULATOR',
  RATING: 'RATING',
  DROPDOWNS: 'DROPDOWN',
  DROPDOWN: 'DROPDOWN',
  'SINGLE CHOICE': 'SINGLE_CHOICE',
  CHOICE: 'SINGLE_CHOICE',
  'MULTIPLE CHOICES': 'MULTIPLE_CHOICES',
  PHOTO: 'PHOTO',
  SIGNATURE: 'SIGNATURE',
  DRAWING: 'DRAWING',
  'STATIC IMAGE': 'STATIC_IMAGE',
  DATE: 'DATE',
  TIME: 'TIME',
  GPS: 'GPS',
  CHECKBOX: 'CHECKBOX',
  LINK: 'LINK',
  MIRROR: 'MIRROR',
  BARCODE: 'BARCODE',
};

function readBuilderConfig(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
