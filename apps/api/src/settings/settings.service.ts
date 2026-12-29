import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { type AuthUser } from '../common/decorators/current-user.decorator';
import { isAdmin } from '../auth/guards/admin.guard';
import { maskAnswer } from '../common/utils/mask-phones';
import { auditPhones } from '../hr/payroll-review/cycle-checks';
import { actorLabel } from '../safety/records/safety-input';
import { PrismaService } from '../prisma/prisma.service';
import { ACCESS_ROLE_DEFS } from './access.defaults';
import { linkedWorkOrderPhotos, notSignature, photosForForm } from '../common/r2-media';
import {
  DATA_INTEGRATIONS,
  FORM_DRAFT,
  FORM_LIBRARY_STAT,
  FORM_TEMPLATES,
  NETSUITE_SUMMARY,
  NOTIFICATION_PREFERENCES,
  ON_CALL_RULES,
  SAMPLE_ARCHIVED_CANVASES,
  STALE_NETSUITE_SUMMARY,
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
  AccessRoleDto,
  AccessTeamDto,
  AccessUserDto,
  AddTeamMemberDto,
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
    await this.syncAccessUsers();
    if ((await this.prisma.accessRole.count()) === 0) {
      const updatedAt = new Date();
      await this.prisma.accessRole.createMany({ data: ACCESS_ROLE_DEFS.map((role) => ({ ...role, updatedAt })) });
    }
    const blankTeams = await this.prisma.accessTeam.findMany({ where: { profile: '' } });
    for (const team of blankTeams) {
      const profile = JSON.stringify({
        subtitle: `${team.kind === 'FIELD' ? 'FIELD CREW' : 'HQ TEAM'} · ${team.region} · ${team.access} ACCESS`,
        ownerRole: 'SUPERVISOR',
        accessNote: team.access === 'CUSTOM' ? 'CUSTOM ACCESS' : 'STANDARD · ROLE DEFAULTS',
        members: [{ name: team.lead, role: 'LEAD', note: '', status: 'ACTIVE' }],
        moduleAccess: team.modules,
        dashboards: team.dashboards,
        mobile: team.kind === 'FIELD' ? 'ENABLED FOR ALL MEMBERS' : '',
        custom: [],
      });
      await this.prisma.accessTeam.update({ where: { id: team.id }, data: { profile } });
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
    // Earlier builds seeded RIG INSPECTION twice (OPERATIONS and PURCHASING); keep the OPERATIONS one.
    await this.prisma.formTemplate.deleteMany({ where: { name: 'RIG INSPECTION', category: 'PURCHASING' } });
    // No demo form rules are seeded any more: the 8 that were (CHEVRON GPS PACKET, …) were never client rules.
    // Archived GoCanvas forms come only from the handoff import; drop the made-up ones earlier builds seeded.
    await this.prisma.archivedCanvas.deleteMany({ where: sampleArchivedWhere() });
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
    // Earlier builds stored NetSuite as a working export and a made-up "2 REVIEW" count; fix only those stale values.
    await this.prisma.dataIntegration.updateMany({
      where: { code: 'INT-02', summary: STALE_NETSUITE_SUMMARY },
      data: { badge: 'NOT CONNECTED', summary: NETSUITE_SUMMARY },
    });
    await this.prisma.businessRule.updateMany({ where: { code: 'BR-BLOCKING', statusLabel: '2 REVIEW' }, data: { statusLabel: 'REVIEW' } });
  }

  /** The pay cycle covering today, else the latest one. Null when no cycles exist. */
  private async currentPayCycle() {
    const today = new Date(new Date().toISOString().slice(0, 10));
    const current = await this.prisma.payCycle.findFirst({ where: { startDate: { lte: today }, endDate: { gte: today } }, orderBy: { startDate: 'desc' } });
    return current ?? this.prisma.payCycle.findFirst({ orderBy: { startDate: 'desc' } });
  }

  /** One access row per real login account. Rows already there keep what was edited in the app. */
  private async syncAccessUsers() {
    const [users, rows] = await Promise.all([
      this.prisma.user.findMany({ select: { id: true, email: true, phone: true, firstName: true, lastName: true, role: true, status: true } }),
      this.prisma.accessUser.findMany({ select: { email: true } }),
    ]);
    const known = new Set(rows.map((row) => row.email.toLowerCase()));
    const missing = users.filter((user) => user.email && !known.has(user.email.toLowerCase()));
    if (!missing.length) return;
    await this.prisma.accessUser.createMany({
      skipDuplicates: true,
      data: missing.map((user, index) => ({
        code: `AU-${user.id.slice(0, 8).toUpperCase()}`,
        name: [user.firstName, user.lastName].filter(Boolean).join(' ').toUpperCase() || user.email!.toUpperCase(),
        email: user.email!,
        phone: user.phone ?? '—',
        role: user.role,
        team: '—',
        region: '—',
        lastLoginLabel: '—',
        lastLoginDetail: '—',
        mobileLabel: user.role === 'TECHNICIAN' ? 'ENABLED' : '—',
        mobileDetail: '—',
        mobileEnabled: user.role === 'TECHNICIAN',
        mfa: 'OFF',
        adminAccess: user.role === 'ADMIN',
        inviteStatus: user.status === 'INVITED' ? 'PENDING' : 'ACCEPTED',
        status: user.status === 'INVITED' ? 'INVITED' : user.status === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED',
        modules: '',
        sortOrder: 100 + index,
      })),
    });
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
    if (user.role !== 'ADMIN' && user.role !== 'SUPERVISOR') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Admin or supervisor role required' });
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

  async accessUsers(q?: string, role?: string, team?: string, status?: string, mfa?: string, mobile?: string, page = 1, sort = 'RECENT', pageSize = 8) {
    await this.ensure();
    const size = Math.min(100, Math.max(1, pageSize || 8));
    const where: Prisma.AccessUserWhereInput = {};
    if (q?.trim()) {
      const contains = q.trim();
      where.OR = [
        { name: { contains, mode: 'insensitive' } },
        { email: { contains, mode: 'insensitive' } },
        { role: { contains, mode: 'insensitive' } },
      ];
    }
    if (role && role !== 'ALL') where.role = role;
    if (team && team !== 'ALL') where.team = team;
    if (status && status !== 'ALL') where.status = status;
    if (mfa && mfa !== 'ALL') where.mfa = mfa;
    if (mobile === 'ENABLED') where.mobileEnabled = true;
    if (mobile === 'DISABLED') where.mobileEnabled = false;
    const rows = await this.prisma.accessUser.findMany({ where });
    rows.sort((a, b) => {
      if (sort === 'NAME') return a.name.localeCompare(b.name);
      if (sort === 'ROLE') return a.role.localeCompare(b.role);
      if (sort === 'LAST_LOGIN') return a.loginAge - b.loginAge;
      if (sort === 'STATUS') return a.status.localeCompare(b.status);
      return a.sortOrder - b.sortOrder;
    });
    const all = await this.prisma.accessUser.findMany();
    const current = Math.max(1, page);
    const start = (current - 1) * size;
    const teams = await this.prisma.accessTeam.findMany({ orderBy: { name: 'asc' } });
    return {
      data: {
        items: rows.slice(start, start + size),
        summary: {
          total: all.length,
          active: all.filter((row) => row.status === 'ACTIVE').length,
          online: all.filter((row) => row.online && row.status === 'ACTIVE').length,
          invited: all.filter((row) => row.status === 'INVITED').length,
          suspended: all.filter((row) => row.status === 'SUSPENDED').length,
          admins: all.filter((row) => row.adminAccess).length,
          invitedName: all.find((row) => row.status === 'INVITED')?.name ?? '',
          suspendedName: all.find((row) => row.status === 'SUSPENDED')?.name ?? '',
          adminName: all.find((row) => row.adminAccess)?.name ?? '',
        },
        teams: teams.map((row) => row.name),
        roles: [...new Set(all.map((row) => row.role))].sort(),
        page: current,
        pageSize: size,
        total: rows.length,
      },
    };
  }

  async accessUser(id: string) {
    await this.ensure();
    const row = await this.prisma.accessUser.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('User not found');
    return { data: { ...row, modules: row.modules.split(',').filter(Boolean) } };
  }

  async createAccessUser(dto: AccessUserDto, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.accessUser.findUnique({ where: { email } });
    if (existing) throw new BadRequestException({ code: 'EMAIL_IN_USE', message: 'A user with this email already exists' });
    const count = await this.prisma.accessUser.count();
    const row = await this.prisma.accessUser.create({
      data: {
        code: `AU-${Date.now().toString(36).toUpperCase()}`,
        name: dto.name.trim().toUpperCase(),
        email,
        phone: dto.phone,
        role: dto.role,
        team: dto.team,
        region: dto.region,
        lastLoginLabel: '—',
        lastLoginDetail: 'INVITE NOT EMAILED',
        loginAge: 1,
        mobileLabel: dto.mobileEnabled ? 'ENABLED' : '—',
        mobileDetail: dto.mobileEnabled ? 'INVITE PENDING' : 'NOT SET UP',
        mobileEnabled: dto.mobileEnabled,
        mfa: 'PENDING',
        adminAccess: dto.role === 'ADMIN' || dto.adminAccess,
        inviteStatus: 'PENDING',
        status: 'INVITED',
        online: false,
        modules: dto.modules.join(','),
        sortOrder: count + 1,
      },
    });
    await this.prisma.accessTeam.updateMany({ where: { name: dto.team }, data: { members: { increment: 1 } } });
    await this.writeAudit({
      actor,
      action: 'USER INVITED',
      target: row.name,
      detail: `${row.role} · NOT EMAILED (NO INVITE EMAIL SET UP)`,
      type: 'USER',
      result: 'SUCCESS',
      severity: 'INFO',
    });
    return { data: row };
  }

  async updateAccessUser(id: string, dto: AccessUserDto) {
    await this.ensure();
    const existing = await this.prisma.accessUser.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('User not found');
    if (existing.team !== dto.team) {
      await this.prisma.accessTeam.updateMany({ where: { name: existing.team }, data: { members: { decrement: 1 } } });
      await this.prisma.accessTeam.updateMany({ where: { name: dto.team }, data: { members: { increment: 1 } } });
    }
    const row = await this.prisma.accessUser.update({
      where: { id },
      data: {
        name: dto.name.trim().toUpperCase(),
        email: dto.email.trim().toLowerCase(),
        phone: dto.phone,
        role: dto.role,
        team: dto.team,
        region: dto.region,
        mobileEnabled: dto.mobileEnabled,
        mobileLabel: dto.mobileEnabled ? 'ENABLED' : 'DISABLED',
        adminAccess: dto.role === 'ADMIN' || dto.adminAccess,
        modules: dto.modules.join(','),
      },
    });
    return { data: row };
  }

  async deactivateAccessUser(id: string, reason: string | undefined, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    const row = await this.prisma.accessUser.update({
      where: { id },
      data: { status: 'SUSPENDED', online: false, mobileLabel: 'DISABLED', mobileDetail: 'SIGNED OUT', lastLoginDetail: 'SUSPENDED' },
    });
    await this.writeAudit({
      actor,
      action: 'USER DEACTIVATED',
      target: row.name,
      detail: `SUSPENDED · REASON: ${reason?.trim() || 'NOT PROVIDED'}`,
      type: 'USER',
      result: 'SUCCESS',
      severity: 'WARN',
    });
    return { data: row };
  }

  async reactivateAccessUser(id: string, reason: string | undefined, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    if (!reason?.trim()) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'A reactivation reason is required' });
    }
    const row = await this.prisma.accessUser.update({
      where: { id },
      data: { status: 'ACTIVE', inviteStatus: 'ACCEPTED', mobileLabel: 'ENABLED', mobileDetail: 'WEB', online: true },
    });
    await this.writeAudit({
      actor,
      action: 'USER REACTIVATED',
      target: row.name,
      detail: `ACTIVE · REASON: ${reason.trim()}`,
      type: 'USER',
      result: 'SUCCESS',
      severity: 'INFO',
    });
    return { data: row };
  }

  async deleteAccessUser(id: string) {
    await this.ensure();
    const existing = await this.prisma.accessUser.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('User not found');
    if (existing.status === 'ACTIVE') {
      throw new BadRequestException({ code: 'USER_ACTIVE', message: 'Deactivate the user before deleting' });
    }
    await this.prisma.accessUser.delete({ where: { id } });
    await this.prisma.accessTeam.updateMany({ where: { name: existing.team, members: { gt: 0 } }, data: { members: { decrement: 1 } } });
    return { data: { id } };
  }

  async resetAccessPassword(id: string, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    const existing = await this.prisma.accessUser.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('User not found');
    await this.writeAudit({
      actor,
      action: 'PASSWORD RESET REQUESTED',
      target: existing.name,
      detail: 'NO LINK CREATED OR EMAILED (NO RESET EMAIL SET UP)',
      type: 'AUTH',
      result: 'SUCCESS',
      severity: 'INFO',
    });
    return { data: { message: `Reset logged · nothing was emailed to ${existing.email}`, email: existing.email } };
  }

  async resendAccessInvite(id: string) {
    await this.ensure();
    const row = await this.prisma.accessUser.update({
      where: { id },
      data: { status: 'INVITED', inviteStatus: 'PENDING', lastLoginDetail: 'INVITE NOT EMAILED' },
    });
    return { data: { message: `Invite set to pending · nothing was emailed to ${row.email}`, email: row.email } };
  }

  async cancelAccessInvite(id: string) {
    return this.deleteAccessUser(id);
  }

  async accessTeams(q?: string, region?: string, access?: string, owner?: string, kind?: string, sort = 'RECENT') {
    await this.ensure();
    const where: Prisma.AccessTeamWhereInput = {};
    if (q?.trim()) {
      const contains = q.trim();
      where.OR = [
        { name: { contains, mode: 'insensitive' } },
        { lead: { contains, mode: 'insensitive' } },
        { region: { contains, mode: 'insensitive' } },
      ];
    }
    if (region && region !== 'ALL') where.region = region;
    if (access && access !== 'ALL') where.access = access;
    if (owner && owner !== 'ALL') where.owner = owner;
    if (kind === 'FIELD') {
      where.kind = 'FIELD';
      where.name = { startsWith: 'CREW' };
    }
    if (kind === 'HQ') where.kind = 'HQ';
    if (kind === 'CUSTOM') where.access = 'CUSTOM';
    const rows = await this.prisma.accessTeam.findMany({ where });
    rows.sort((a, b) => {
      if (sort === 'NAME') return a.name.localeCompare(b.name);
      if (sort === 'MEMBERS') return b.members - a.members;
      if (sort === 'REGION') return a.region.localeCompare(b.region);
      if (sort === 'OWNER') return a.owner.localeCompare(b.owner);
      return a.sortOrder - b.sortOrder;
    });
    const all = await this.prisma.accessTeam.findMany();
    const users = await this.prisma.accessUser.count();
    return {
      data: {
        items: rows,
        summary: {
          teams: all.length,
          members: users,
          regions: new Set(all.map((row) => row.region)).size,
          regionNames: [...new Set(all.map((row) => row.region))].join(' · '),
          custom: all.filter((row) => row.access === 'CUSTOM').length,
          customNames: all.filter((row) => row.access === 'CUSTOM').map((row) => row.name).join(' · '),
          unassigned: 0,
          field: all.filter((row) => row.kind === 'FIELD' && row.name.startsWith('CREW')).length,
          hq: all.filter((row) => row.kind === 'HQ').length,
        },
        owners: (await this.prisma.accessUser.findMany({ where: { status: 'ACTIVE' }, select: { name: true }, orderBy: { name: 'asc' } })).map((row) => row.name),
        regions: [...new Set(all.map((row) => row.region))].sort(),
      },
    };
  }

  async createAccessTeam(dto: AccessTeamDto) {
    await this.ensure();
    const count = await this.prisma.accessTeam.count();
    const row = await this.prisma.accessTeam.create({
      data: {
        code: `TM-${String(count + 1).padStart(2, '0')}`,
        name: dto.name.trim().toUpperCase(),
        lead: dto.lead.trim().toUpperCase(),
        members: 0,
        region: dto.region,
        modules: dto.modules,
        dashboards: dto.dashboards,
        owner: dto.owner,
        access: dto.access,
        kind: dto.kind,
        status: 'ACTIVE',
        sortOrder: count + 1,
        profile: JSON.stringify({
          subtitle: `${dto.kind === 'FIELD' ? 'FIELD CREW' : 'HQ TEAM'} · ${dto.region} · ${dto.access} ACCESS`,
          ownerRole: 'SUPERVISOR',
          accessNote: dto.access,
          members: [{ name: dto.lead.trim().toUpperCase(), role: 'LEAD', note: '', status: 'ACTIVE' }],
          moduleAccess: dto.modules,
          dashboards: dto.dashboards,
          mobile: dto.kind === 'FIELD' ? 'ENABLED FOR ALL MEMBERS' : '',
          custom: [],
        }),
      },
    });
    return { data: row };
  }

  async accessRoles() {
    await this.ensure();
    const roles = await this.prisma.accessRole.findMany({ orderBy: { sortOrder: 'asc' } });
    const users = await this.prisma.accessUser.groupBy({ by: ['role'], _count: { _all: true } });
    const counts = new Map(users.map((row) => [row.role, row._count._all]));
    return { data: { items: roles.map((role) => ({ ...role, users: counts.get(role.code) ?? counts.get(role.name) ?? 0 })) } };
  }

  async saveAccessRole(code: string, dto: AccessRoleDto, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    const existing = await this.prisma.accessRole.findUnique({ where: { code } });
    if (!existing) throw new NotFoundException('Role not found');
    const row = await this.prisma.accessRole.update({ where: { code }, data: dto });
    await this.writeAudit({
      actor,
      action: 'PERMISSION EDIT',
      target: row.name,
      detail: row.modules,
      type: 'PERMISSION',
      result: 'SUCCESS',
      severity: 'INFO',
    });
    return this.accessRoles();
  }

  async createAccessRole(dto: AccessRoleDto, user: AuthUser) {
    const actor = await this.actorName(user);
    await this.ensure();
    const count = await this.prisma.accessRole.count();
    const code = dto.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') || `ROLE-${count + 1}`;
    const row = await this.prisma.accessRole.create({
      data: { ...dto, name: dto.name.trim().toUpperCase(), code, kind: 'CUSTOM', sortOrder: count + 1 },
    });
    await this.writeAudit({
      actor,
      action: 'ROLE CREATED',
      target: row.name,
      detail: row.modules,
      type: 'PERMISSION',
      result: 'SUCCESS',
      severity: 'INFO',
    });
    return this.accessRoles();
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

  async updateAccessTeam(id: string, dto: AccessTeamDto) {
    await this.ensure();
    const existing = await this.prisma.accessTeam.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Team not found');
    const row = await this.prisma.accessTeam.update({
      where: { id },
      data: {
        name: dto.name.trim().toUpperCase(),
        lead: dto.lead.trim().toUpperCase(),
        region: dto.region,
        modules: dto.modules,
        dashboards: dto.dashboards,
        owner: dto.owner,
        access: dto.access,
        kind: dto.kind,
      },
    });
    return { data: row };
  }

  async addTeamMember(id: string, dto: AddTeamMemberDto) {
    await this.ensure();
    const team = await this.prisma.accessTeam.findUnique({ where: { id } });
    if (!team) throw new NotFoundException('Team not found');
    const profile = JSON.parse(team.profile || '{}') as { members?: { name: string; role: string; note: string; status: string }[] };
    const members = [...(profile.members ?? []), { name: dto.name.trim().toUpperCase(), role: dto.role.trim().toUpperCase(), note: dto.note?.trim().toUpperCase() ?? '', status: 'ACTIVE' }];
    const row = await this.prisma.accessTeam.update({
      where: { id },
      data: { profile: JSON.stringify({ ...profile, members }), members: members.length },
    });
    return { data: row };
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

/** Archived rows still holding a seeded sample's exact name, version and count. Real imports use version GOCANVAS. */
export function sampleArchivedWhere(): Prisma.ArchivedCanvasWhereInput {
  return { OR: SAMPLE_ARCHIVED_CANVASES.map(({ name, version, subs }) => ({ name, version, subs })) };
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
