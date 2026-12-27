import { Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { containsCi } from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';

const opt = (value: string, label: string) => ({ value, label });
/** Free-text fields: value matches what we store / filter by. */
const labelOpt = (label: string) => opt(label, label);

const FORM_ACRONYMS = new Set(['JSA', 'LOTO', 'PTW', 'H2S', 'BBS', 'EOD']);
/** "CONFINED_SPACE_PERMIT" / "Job Safety Analysis (GoCanvas)" → "Confined Space Permit" / "Job Safety Analysis". */
export function formTemplateLabel(formName: string) {
  return formName
    .replace(/\s*\(GoCanvas\)\s*$/i, '')
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => (FORM_ACRONYMS.has(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

@Injectable()
export class LookupsService {
  constructor(private readonly prisma: PrismaService) {}

  all() {
    return {
      data: {
        statuses: [
          opt('ACTIVE', 'Active'),
          opt('INACTIVE', 'Inactive'),
          opt('DRAFT', 'Draft'),
          opt('ARCHIVED', 'Archived'),
          opt('NEEDS_REVIEW', 'Needs Review'),
          opt('EXPIRED', 'Expired'),
          opt('PENDING', 'Pending'),
          opt('COMPLETE', 'Complete'),
          opt('IN_PROGRESS', 'In progress'),
          opt('ON_HOLD', 'On hold'),
          opt('SUBMITTED', 'Submitted'),
          opt('WON', 'Won'),
          opt('LOST', 'Lost'),
          opt('SENT', 'Sent'),
          opt('OPEN', 'Open'),
        ],
        customerStatuses: [
          opt('ACTIVE', 'Active'),
          opt('INACTIVE', 'Inactive'),
          opt('NEEDS_REVIEW', 'Needs Review'),
        ],
        locationStatuses: [
          opt('ACTIVE', 'Active'),
          opt('INACTIVE', 'Inactive'),
          opt('NEEDS_REVIEW', 'Needs Review'),
        ],
        pricingStatuses: [
          opt('ACTIVE', 'Active'),
          opt('EXPIRED', 'Expired'),
          opt('PENDING', 'Pending approval'),
          opt('DRAFT', 'Draft'),
        ],
        requirementStatuses: [
          opt('ACTIVE', 'Active'),
          opt('NEEDS_REVIEW', 'Needs Review'),
          opt('EXPIRED', 'Expired'),
          opt('PENDING', 'Pending'),
          opt('COMPLETE', 'Complete'),
        ],
        formRuleStatuses: [
          opt('ACTIVE', 'Active'),
          opt('INACTIVE', 'Inactive'),
          opt('DRAFT', 'Draft'),
        ],
        routeRuleStatuses: [
          opt('ACTIVE', 'Active'),
          opt('INACTIVE', 'Inactive'),
        ],
        // PENDING also matches IN_PROGRESS: the table shows both as "Missing".
        eodStatuses: [
          // Submitted = on time; LATE and EXCEPTIONS (missing or late) are worked out from the times.
          opt('SUBMITTED', 'Submitted'),
          opt('LATE', 'Late'),
          opt('PENDING', 'Missing'),
          opt('EXCEPTIONS', 'Missing or Late'),
          opt('NEEDS_REVIEW', 'Needs Review'),
          opt('COMPLETE', 'Complete'),
        ],
        msaStatuses: [
          opt('current', 'Current'),
          opt('expiring', 'Expiring'),
          opt('expired', 'Expired'),
          opt('none', 'No MSA'),
        ],
        industries: [
          labelOpt('Oil & Gas'),
          labelOpt('Construction'),
          labelOpt('Utilities'),
        ],
        customerTypes: [
          labelOpt('Operator'),
          labelOpt('Contractor'),
          labelOpt('Vendor'),
          labelOpt('Partner'),
        ],
        leadSources: [
          labelOpt('Referral'),
          labelOpt('Inbound'),
          labelOpt('Field'),
          labelOpt('Trade Show'),
          labelOpt('Other'),
        ],
        requiredForms: [
          labelOpt('JSA'),
          labelOpt('Permit To Work'),
          labelOpt('Equipment Inspection'),
          labelOpt('Job Safety Analysis'),
        ],
        paymentTerms: [
          labelOpt('Net 15'),
          labelOpt('Net 30'),
          labelOpt('Net 60'),
        ],
        pricingTiers: [
          labelOpt('Standard'),
          labelOpt('Preferred'),
          labelOpt('Enterprise'),
          labelOpt('Custom'),
        ],
        // Same "X County" form as the site data, so the merged list has no "Midland" + "Midland County" pairs.
        counties: [
          labelOpt('Midland County'),
          labelOpt('Ector County'),
          labelOpt('Reeves County'),
          labelOpt('Winkler County'),
          labelOpt('Andrews County'),
          labelOpt('Loving County'),
        ],
        states: [
          opt('TX', 'TX'),
          opt('NM', 'NM'),
          opt('OK', 'OK'),
        ],
        siteTypes: [
          labelOpt('Well'),
          labelOpt('Pad'),
          labelOpt('Facility'),
        ],
        serviceItems: [
          labelOpt('H2S Monitoring'),
          labelOpt('Site Safety Technician'),
          labelOpt('Wireline Logging'),
          labelOpt('Pump Down'),
          labelOpt('Perforating'),
          labelOpt('Slickline'),
          labelOpt('Standby'),
          labelOpt('Equipment Day Rate'),
        ],
        rateTypes: [
          labelOpt('Per Hour'),
          labelOpt('Per Day'),
          labelOpt('Per Job'),
          labelOpt('Per Unit'),
        ],
        units: [
          labelOpt('Hour'),
          labelOpt('Day'),
          labelOpt('Job'),
          labelOpt('Unit'),
          labelOpt('Run'),
        ],
        netsuiteItems: [] as { value: string; label: string }[],
        pricingAppliesTo: [
          opt('ALL_SITES', 'All Sites'),
          opt('SPECIFIC_WELLS', 'Specific Wells'),
        ],
        payCycles: [] as { value: string; label: string }[],
        timezones: [
          opt('CT', 'Central (CT)'),
          opt('ET', 'Eastern (ET)'),
          opt('MT', 'Mountain (MT)'),
          opt('PT', 'Pacific (PT)'),
        ],
        requirementTypes: [
          labelOpt('Certification'),
          labelOpt('Training'),
          labelOpt('Document'),
          labelOpt('Equipment'),
        ],
        requirementSources: [
          opt('CUSTOMER_IMPOSED', 'Customer-Imposed'),
          opt('REGULATORY', 'Regulatory (OSHA)'),
          opt('INTERNAL_POLICY', 'Internal Policy'),
        ],
        // Documents only; allLive() adds the client's training courses (most-used first).
        requirementCatalog: [
          opt('MSA', 'MSA'),
          opt('COI', 'COI'),
          opt('W-9', 'W-9'),
          opt('SITE ORIENTATION', 'Site Orientation'),
        ],
        evidenceTypes: [
          opt('CERTIFICATE_UPLOAD', 'Certificate Upload'),
          opt('CARD_PHOTO', 'Card Photo'),
          opt('THIRD_PARTY_VERIFICATION', 'Third-Party Verification'),
          opt('ATTESTATION', 'Attestation'),
        ],
        verificationMethods: [
          opt('SELF_CERTIFIED', 'Self-certified'),
          opt('SUPERVISOR_VERIFIED', 'Supervisor verified'),
          opt('SAFETY_COORDINATOR_VERIFIED', 'Safety Coordinator verified'),
          opt('THIRD_PARTY_VERIFIED', 'Third-party verified'),
        ],
        technicianScope: [
          opt('ALL_TECHNICIANS', 'All Technicians'),
          opt('SPECIFIC_ROLES', 'Specific Roles'),
          opt('NAMED_INDIVIDUALS', 'Named Individuals'),
          opt('SPECIFIC_JOB_TYPES', 'Technicians on Specific Job Types'),
        ],
        technicianRoles: [
          labelOpt('Site Safety Technician'),
          labelOpt('Confined Space Attendant'),
          labelOpt('H2S Monitor'),
          labelOpt('Operations'),
          labelOpt('Safety'),
          labelOpt('Admin'),
          labelOpt('Customer'),
        ],
        overrideRoles: [
          labelOpt('Operations'),
          labelOpt('Safety'),
          labelOpt('Admin'),
          labelOpt('Customer'),
        ],
        validityPeriods: [
          opt('ONE_TIME', 'One-time'),
          opt('ANNUALLY', 'Annually'),
          opt('EVERY_2_YEARS', 'Every 2 Years'),
          opt('EVERY_3_YEARS', 'Every 3 Years'),
          opt('EVERY_5_YEARS', 'Every 5 Years'),
          opt('ON_CERTIFICATE_EXPIRY', 'On Certificate Expiry'),
          opt('NEVER', 'Never'),
        ],
        rolloutModes: [
          opt('NEW_ONLY', 'Apply to new assignments only (grandfather existing)'),
          opt('IMMEDIATE', 'Apply immediately to everyone'),
        ],
        enforcementLevels: [
          opt('HARD_GATE', 'Hard Gate'),
          opt('SOFT_GATE', 'Warning'),
          opt('ADVISORY', 'Informational'),
        ],
        appliesTo: [
          labelOpt('All'),
          labelOpt('Field'),
          labelOpt('Office'),
          labelOpt('Contractors'),
        ],
        reviewCycles: [
          labelOpt('Monthly'),
          labelOpt('Quarterly'),
          labelOpt('Annually'),
        ],
        formTriggers: [
          opt('ON_DISPATCH', 'On Dispatch'),
          opt('ON_START', 'On Start'),
          opt('PER_SHIFT', 'Per Shift'),
        ],
        formDueOptions: [
          opt('BEFORE_CLOCK_IN', 'Before Clock-In'),
          opt('BEFORE_DISPATCH', 'Before Dispatch'),
          opt('BEFORE_CLOSEOUT', 'Before Closeout'),
          opt('BEFORE_JOB_START', 'Before Job Start'),
        ],
        formVersions: [
          labelOpt('V1'),
          labelOpt('V2'),
          labelOpt('V3'),
        ],
        formScopes: [
          opt('ALL_JOBS', 'All Jobs'),
          opt('WELL_SITES', 'Well Sites'),
          opt('FLEET_JOBS', 'Fleet Jobs'),
          opt('H2S_SITES', 'H2S Sites'),
        ],
        formVersionModes: [
          opt('ALWAYS_LATEST', 'Always use the latest'),
          opt('PINNED', 'Pin to version'),
        ],
        formOverrideRoles: [
          labelOpt('Operations'),
          labelOpt('Safety'),
          labelOpt('Admin'),
          labelOpt('Supervisor'),
        ],
        activitySubjects: [
          opt('quote', 'Quote'),
          opt('call', 'Call'),
          opt('follow-up', 'Follow-up'),
        ],
        eodMissingFields: [
          opt('ACTIVITY_OUTCOMES', 'Activity Outcomes'),
          opt('NEXT_STEPS', 'Next Steps'),
          opt('PIPELINE_FIGURES', 'Pipeline Figures'),
          opt('OTHER', 'Other → Free Text'),
        ],
        eodDuePresets: [
          opt('tomorrow-9', 'Tomorrow · 9:00 AM'),
          opt('tomorrow-17', 'Tomorrow · 5:00 PM'),
          opt('in-2-days', 'In 2 Days · 9:00 AM'),
          opt('end-of-week', 'End Of Week · 5:00 PM'),
        ],
        autoFlagNoShow: [
          opt('AFTER 15MINS', 'After 15 mins'),
          opt('AFTER 30MINS', 'After 30 mins'),
          opt('AFTER 60MINS', 'After 60 mins'),
        ],
        routeOriginTypes: [
          opt('YARD', 'Yard'),
          opt('HOME', 'Home'),
          opt('PREVIOUS_JOB', 'Previous Job'),
        ],
        gpsUnavailableBehaviors: [
          opt('BLOCK_CLOCK_IN', 'Block Clock-In'),
          opt('PROCEED_WITH_FLAG', 'Proceed With Flag'),
        ],
        // Filled in allLive() from the client's own forms (submitted safety forms) and work-order job types.
        formTemplates: [] as { value: string; label: string }[],
        jobTypes: [] as { value: string; label: string }[],
        contactRoles: [
          labelOpt('Operations Manager'),
          labelOpt('Safety Lead'),
          labelOpt('Field Supervisor'),
          labelOpt('AP Contact'),
          labelOpt('Company Man'),
          labelOpt('Procurement'),
          labelOpt('HSE Manager'),
          labelOpt('Dispatcher'),
        ],
        preferredContactMethods: [
          labelOpt('Email'),
          labelOpt('Phone'),
          labelOpt('SMS'),
          labelOpt('In Person'),
        ],
        salesActivityTypes: [
          opt('CALL', 'Call'),
          opt('VISIT', 'Visit'),
          opt('MEETING', 'Meeting'),
          opt('EMAIL', 'Email'),
          opt('OTHER', 'Other'),
        ],
        // The client's sales calls carry a potential score (0–5), not a call result: the outcome holds that score.
        activityOutcomes: ['0', '1', '2', '3', '4', '5'].map((n) => opt(n, `Potential ${n}/5`)),
        followUpStatuses: [
          opt('NONE', 'No Follow-up'),
          opt('OPEN', 'Open'),
          opt('OVERDUE', 'Overdue'),
          opt('DONE', 'Done'),
        ],
        activityDurations: [
          labelOpt('15 min'),
          labelOpt('30 min'),
          labelOpt('45 min'),
          labelOpt('1 hr'),
          labelOpt('1.5 hr'),
          labelOpt('2 hr+'),
        ],
        quoteStatuses: [
          opt('DRAFT', 'Draft'),
          opt('SENT', 'Sent'),
          opt('WON', 'Won'),
          opt('LOST', 'Lost'),
          opt('EXPIRED', 'Expired'),
          opt('CONVERTED', 'Converted'),
        ],
        expenseStatuses: [
          opt('DRAFT', 'Draft'),
          opt('PENDING', 'Pending'),
          opt('APPROVED', 'Approved'),
          opt('UNMATCHED', 'Unmatched'),
          opt('MISSING_RECEIPT', 'Missing Receipt'),
          opt('NEEDS_REVIEW', 'Needs Review'),
        ],
        expenseCategories: [
          labelOpt('Fuel'),
          labelOpt('Lodging'),
          labelOpt('Supplies'),
          labelOpt('Meals'),
          labelOpt('Entertainment'),
          labelOpt('Travel'),
          labelOpt('Equipment'),
          labelOpt('Other'),
        ],
        // Static non-card methods only — live cards merged in allLive()
        expensePaymentMethods: [
          labelOpt('Cash'),
          labelOpt('Personal Card'),
        ],
      },
    };
  }

  /** Biweekly pay cycles fallback when PayCycle table is empty. */
  private buildPayCycles(count = 24) {
    const start = new Date(2026, 8, 7); // Sep 7, 2026
    const out: { value: string; label: string }[] = [];
    for (let i = 0; i < count; i++) {
      const from = new Date(start);
      from.setDate(start.getDate() + i * 14);
      const to = new Date(from);
      to.setDate(from.getDate() + 13);
      const cycle = 18 + i;
      const fmt = (d: Date) =>
        d.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
      const iso = from.toISOString().slice(0, 10);
      out.push({
        value: iso,
        label: `Cycle ${cycle} · ${fmt(from)} – ${fmt(to)}`,
      });
    }
    return out;
  }

  async loadPayCycles() {
    // The 48 most recent cycles, oldest first (not the 48 oldest from 2019).
    const rows = (
      await this.prisma.payCycle.findMany({
        orderBy: { startDate: 'desc' },
        take: 48,
      })
    ).reverse();
    if (!rows.length) return this.buildPayCycles(24);
    return rows.map((r) => ({
      value: r.startDate.toISOString().slice(0, 10),
      label: r.label,
    }));
  }

  /** Merge static catalogs with distinct values already stored in DB. */
  async allLive() {
    const base = this.all().data;
    const [
      countiesDb,
      siteTypesDb,
      serviceItemsDb,
      rateTypesDb,
      unitsDb,
      netsuiteDb,
      netsuiteDirDb,
      netsuiteItemMapDb,
      itemRateMapDb,
      industriesDb,
      contactRolesDb,
      formTemplatesDb,
      jobTypesDb,
      formNamesDb,
      woJobTypesDb,
      coursesDb,
      requiredFormsDb,
      payCycles,
      paymentCardsDb,
      expenseMethodsDb,
    ] = await Promise.all([
      this.prisma.location.findMany({
        where: { archivedAt: null, county: { not: null } },
        select: { county: true },
        distinct: ['county'],
        orderBy: { county: 'asc' },
        take: 200,
      }),
      this.prisma.location.findMany({
        where: { archivedAt: null, siteType: { not: null } },
        select: { siteType: true },
        distinct: ['siteType'],
        take: 100,
      }),
      this.prisma.pricingRule.findMany({
        where: { archivedAt: null },
        select: { serviceItem: true },
        distinct: ['serviceItem'],
        take: 200,
      }),
      this.prisma.pricingRule.findMany({
        where: { archivedAt: null, rateType: { not: null } },
        select: { rateType: true },
        distinct: ['rateType'],
        take: 50,
      }),
      this.prisma.pricingRule.findMany({
        where: { archivedAt: null, unit: { not: null } },
        select: { unit: true },
        distinct: ['unit'],
        take: 50,
      }),
      this.prisma.pricingRule.findMany({
        where: { archivedAt: null, netsuiteItem: { not: null } },
        select: { netsuiteItem: true },
        distinct: ['netsuiteItem'],
        take: 100,
      }),
      this.prisma.$queryRaw<{ netsuiteItemId: string; name: string }[]>`
        SELECT "netsuiteItemId", name FROM "NetSuiteItemDirectory"
        ORDER BY "netsuiteItemId" ASC
        LIMIT 200
      `.catch(() => [] as { netsuiteItemId: string; name: string }[]),
      this.prisma.netSuiteItemMapping
        .findMany({
          where: { archivedAt: null, netsuiteItemId: { not: null } },
          select: { netsuiteItemId: true, name: true },
          take: 200,
        })
        .catch(() => [] as { netsuiteItemId: string | null; name: string }[]),
      this.prisma.itemRateMapping
        .findMany({
          where: { archivedAt: null },
          select: { netsuiteItemId: true, name: true },
          take: 200,
        })
        .catch(() => [] as { netsuiteItemId: string | null; name: string }[]),
      this.prisma.customer.findMany({
        where: { archivedAt: null, industry: { not: null } },
        select: { industry: true },
        distinct: ['industry'],
        take: 100,
      }),
      this.prisma.contact.findMany({
        where: { archivedAt: null, roleTitle: { not: null } },
        select: { roleTitle: true },
        distinct: ['roleTitle'],
        take: 100,
      }),
      this.prisma.formRule.findMany({
        where: { archivedAt: null },
        select: { formTemplate: true },
        distinct: ['formTemplate'],
        take: 200,
      }),
      this.prisma.formRule.findMany({
        where: { archivedAt: null, jobType: { not: null } },
        select: { jobType: true },
        distinct: ['jobType'],
        take: 100,
      }),
      this.prisma.safetyFormSubmission.groupBy({
        by: ['formName'],
        where: { formName: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { formName: 'desc' } },
        take: 100,
      }),
      // Work orders store combined job types ("MAINTENANCE; HOT WORK"); offer each one once.
      this.prisma.$queryRaw<{ jobType: string }[]>`
        SELECT DISTINCT trim(t) AS "jobType"
        FROM "WorkOrder", unnest(string_to_array("jobType", ';')) AS t
        WHERE "jobType" IS NOT NULL AND "archivedAt" IS NULL AND trim(t) <> ''
        ORDER BY 1
        LIMIT 200
      `,
      this.prisma.trainingCourse.findMany({
        select: { name: true },
        orderBy: [{ records: { _count: 'desc' } }, { name: 'asc' }],
        take: 300,
      }),
      this.prisma.customer.findMany({
        where: {
          archivedAt: null,
          NOT: { defaultRequiredForms: null },
        },
        select: { defaultRequiredForms: true },
        take: 200,
      }),
      this.loadPayCycles(),
      this.prisma.paymentCard.findMany({
        where: { archivedAt: null, active: true },
        select: { label: true, isCompanyCard: true },
        orderBy: { label: 'asc' },
        take: 100,
      }),
      this.prisma.expense.findMany({
        where: { archivedAt: null, paymentMethod: { not: null } },
        select: { paymentMethod: true },
        distinct: ['paymentMethod'],
        take: 100,
      }),
    ]);

    const merge = (
      existing: { value: string; label: string }[],
      extras: (string | null | undefined)[],
    ) => {
      const map = new Map(existing.map((o) => [o.value.toLowerCase(), o]));
      for (const raw of extras) {
        const v = raw?.trim();
        if (!v) continue;
        const key = v.toLowerCase();
        if (!map.has(key)) map.set(key, labelOpt(v));
      }
      return [...map.values()];
    };

    const requiredFormExtras = requiredFormsDb.flatMap((r) =>
      String(r.defaultRequiredForms ?? '')
        .split(/[,|;]/)
        .map((s) => s.trim())
        .filter(Boolean),
    );

    return {
      data: {
        ...base,
        payCycles,
        counties: merge(
          base.counties,
          countiesDb.map((r) => r.county),
        ),
        siteTypes: merge(
          base.siteTypes,
          siteTypesDb.map((r) => r.siteType),
        ),
        // Real items only: priced services and the NetSuite item catalog. Mapping rows with no NetSuite id are
        // free-text invoice lines ("1/19/23 MILEAGE"), and the static list is made up.
        serviceItems: merge(
          [],
          [
            ...serviceItemsDb.map((r) => r.serviceItem),
            ...netsuiteDirDb.map((r) => r.name),
            ...[...netsuiteItemMapDb, ...itemRateMapDb].filter((r) => r.netsuiteItemId).map((r) => r.name),
          ],
        ),
        rateTypes: merge(
          base.rateTypes,
          rateTypesDb.map((r) => r.rateType),
        ),
        units: merge(
          base.units,
          unitsDb.map((r) => r.unit),
        ),
        netsuiteItems: merge(
          [],
          [
            ...netsuiteDb.map((r) => r.netsuiteItem),
            ...netsuiteDirDb.map((r) => r.netsuiteItemId),
            ...netsuiteItemMapDb.map((r) => r.netsuiteItemId),
            ...itemRateMapDb.map((r) => r.netsuiteItemId),
          ],
        ).map((o) => {
          // "404 · ROUND TRIP MILEAGE": the id alone means nothing to a user; the name comes from the NetSuite item directory.
          const name =
            netsuiteDirDb.find((r) => r.netsuiteItemId === o.value)?.name ??
            [...netsuiteItemMapDb, ...itemRateMapDb].find((r) => r.netsuiteItemId === o.value)?.name;
          return name ? { value: o.value, label: `${o.value} · ${name}` } : o;
        }),
        industries: merge(
          base.industries,
          industriesDb.map((r) => r.industry),
        ),
        contactRoles: merge(
          base.contactRoles,
          contactRolesDb.map((r) => r.roleTitle),
        ),
        formTemplates: merge(
          formNamesDb.map((r) => labelOpt(formTemplateLabel(r.formName ?? ''))),
          formTemplatesDb.map((r) => r.formTemplate),
        ),
        jobTypes: merge(
          woJobTypesDb.map((r) => labelOpt(r.jobType)),
          jobTypesDb.map((r) => r.jobType),
        ),
        requirementCatalog: merge(
          coursesDb.map((r) => labelOpt(r.name)),
          base.requirementCatalog.map((o) => o.value),
        ),
        requiredForms: merge(base.requiredForms, requiredFormExtras),
        // Filters list only values rows actually hold; the catalogs above stay for form pickers.
        countiesInUse: merge(
          [],
          countiesDb.map((r) => r.county),
        ),
        serviceItemsInUse: merge(
          [],
          serviceItemsDb.map((r) => r.serviceItem),
        ),
        rateTypesInUse: merge(
          [],
          rateTypesDb.map((r) => r.rateType),
        ),
        contactRolesInUse: merge(
          [],
          contactRolesDb.map((r) => r.roleTitle),
        ),
        expensePaymentMethods: merge(
          base.expensePaymentMethods,
          [
            ...paymentCardsDb.map((c) => c.label),
            ...expenseMethodsDb.map((r) => r.paymentMethod),
          ],
        ),
      },
    };
  }

  async customers(q?: string) {
    const where = q?.trim()
      ? {
          archivedAt: null,
          OR: [
            { name: containsCi(q.trim()) },
            { code: containsCi(q.trim()) },
            { netsuiteId: containsCi(q.trim()) },
          ],
        }
      : { archivedAt: null };
    const items = await this.prisma.customer.findMany({
      where,
      select: { id: true, name: true, code: true, netsuiteId: true },
      orderBy: { name: 'asc' },
      // shortcut: pickers load the whole list into a select; move them to search-as-you-type past a few thousand customers
      take: 5000,
    });
    // `code` is the Customer ID the list shows (NetSuite id, else our code), so pickers name customers the same way.
    return { data: items.map(({ netsuiteId, ...c }) => ({ ...c, code: netsuiteId?.trim() || c.code })) };
  }

  async locations(q?: string, customerId?: string) {
    const and: Record<string, unknown>[] = [{ archivedAt: null }];
    if (customerId) and.push({ customerId });
    if (q?.trim()) {
      and.push({
        OR: [
          { name: containsCi(q.trim()) },
          { code: containsCi(q.trim()) },
          { wellPadNumber: containsCi(q.trim()) },
        ],
      });
    }
    const items = await this.prisma.location.findMany({
      where: { AND: and },
      select: {
        id: true,
        name: true,
        code: true,
        customerId: true,
        county: true,
        state: true,
        siteType: true,
        latitude: true,
        longitude: true,
        geofenceRadius: true,
      },
      orderBy: { name: 'asc' },
      // a customer's own sites all go in its picker (Permian Resources has 800+); unfiltered search stays short
      take: customerId ? 2000 : 50,
    });
    return { data: items };
  }

  /** Rep names on rows with no user (handoff v8.7 reps have no login); rep filters accept a name. */
  async repNames() {
    const rows = await this.prisma.$queryRaw<{ name: string }[]>`
      SELECT min(trim(n)) AS name FROM (
        SELECT "repName" n FROM "SalesActivity" WHERE "repId" IS NULL AND "archivedAt" IS NULL
        UNION ALL SELECT "repName" FROM "EodReport" WHERE "repId" IS NULL
        UNION ALL SELECT "repName" FROM "Expense" WHERE "repId" IS NULL AND "archivedAt" IS NULL
        UNION ALL SELECT "ownerName" FROM "Quote" WHERE "ownerId" IS NULL AND "archivedAt" IS NULL
        UNION ALL SELECT "accountOwnerName" FROM "Customer" WHERE "assignedRepId" IS NULL AND "archivedAt" IS NULL) x
      WHERE trim(n) <> '' GROUP BY upper(trim(n)) ORDER BY 1`;
    return { data: rows.map((r) => r.name) };
  }

  async reps() {
    const items = await this.prisma.user.findMany({
      where: {
        role: { in: [UserRole.ADMIN, UserRole.SUPERVISOR] },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return { data: items };
  }
}
