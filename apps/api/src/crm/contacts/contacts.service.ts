import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { contactJobIds, contactQuoteIds } from '../common/contact-matches';
import { billedByJob } from '../common/job-billing';
import { openWorkOrderWhere, REAL_WORK_ORDER } from '../common/open-jobs.util';
import { REP_ACTIVITY } from '../common/rep-activity';
import { accountOwnerWhere } from '../common/rep.util';
import { assertCanArchive, isClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
  userLabel,
} from '../../common/services/export.service';
import { RecordEventsService } from '../../common/services/record-events.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { countChoices } from '../../common/utils/list-choices.util';
import { yardDayRangeWhere, yardTodayYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { SalesActivitiesService } from '../sales-activities/sales-activities.service';
import { WorkOrdersService } from '../work-orders/work-orders.service';
import {
  ContactListQueryDto,
  CreateContactDto,
  UpdateContactDto,
} from './dto/contact.dto';

const SORT_MAP: Record<string, string> = {
  fullName: 'fullName',
  code: 'code',
  createdAt: 'createdAt',
  status: 'status',
  lastActivity: 'lastActivityAt',
};

const PEOPLE = {
  assignedRep: { select: { id: true, firstName: true, lastName: true, email: true } },
  primaryCustomer: { select: { id: true, name: true, code: true } },
  customers: { include: { customer: { select: { id: true, name: true, code: true } } } },
} satisfies Prisma.ContactInclude;

const dayAfter = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
const NO_EMAIL: Prisma.ContactWhereInput = { OR: [{ email: null }, { email: '' }] };
const NO_PHONE: Prisma.ContactWhereInput = {
  AND: [
    { OR: [{ mobile: null }, { mobile: '' }] },
    { OR: [{ officePhone: null }, { officePhone: '' }] },
  ],
};

/** What the contact's history says about it: names, no ids. */
const facts = (contact: Prisma.ContactGetPayload<{ include: typeof PEOPLE }>) => ({
  name: contact.fullName,
  role: contact.roleTitle,
  email: contact.email,
  mobilePhone: contact.mobile,
  officePhone: contact.officePhone,
  preferredMethod: contact.preferredMethod,
  area: contact.locationLabel,
  mainCustomer: contact.primaryCustomer?.name ?? null,
  customers: contact.customers.map((link) => [link.customer.name, link.roleAtCustomer].filter(Boolean).join(': ')).sort().join(', ') || null,
  mainContact: contact.isPrimary,
  owner: userLabel(contact.assignedRep) || null,
  status: contact.status,
  doNotContact: contact.doNotContact,
  timeZone: contact.timeZone,
  linkedIn: contact.linkedIn,
  howWeMet: contact.howWeMet,
  photo: Boolean(contact.photoUrl),
  notes: contact.notes,
});

@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly events: RecordEventsService,
    private readonly workOrders: WorkOrdersService,
    private readonly sales: SalesActivitiesService,
  ) {}

  private async where(query: ContactListQueryDto): Promise<Prisma.ContactWhereInput> {
    const and: Prisma.ContactWhereInput[] = [];
    if (!query.includeArchived) and.push({ archivedAt: null });
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    // Unassigned: no rep on the contact and none (user or name-only owner) on its customer.
    if (query.assignedRepId === 'unassigned')
      and.push({
        assignedRepId: null,
        OR: [
          { primaryCustomerId: null },
          { primaryCustomer: { assignedRepId: null, OR: [{ accountOwnerName: null }, { accountOwnerName: '' }] } },
        ],
      });
    // A user id, or a name-only rep (handoff v8.7): contacts of the accounts that rep owns.
    else if (query.assignedRepId)
      and.push({ OR: [{ assignedRepId: query.assignedRepId }, { assignedRepId: null, primaryCustomer: accountOwnerWhere(query.assignedRepId) }] });
    if (query.roleTitle)
      and.push({ roleTitle: { equals: query.roleTitle, mode: 'insensitive' } });
    if (query.isPrimary) and.push({ isPrimary: query.isPrimary === 'true' });
    if (query.hasEmail) and.push(query.hasEmail === 'true' ? { NOT: NO_EMAIL } : NO_EMAIL);
    if (query.hasPhone) and.push(query.hasPhone === 'true' ? { NOT: NO_PHONE } : NO_PHONE);
    // Last activity = the newest linked activity (nothing stamps Contact.lastActivityAt), on yard days.
    // "Up to <date>" with no start also means never active ("No activity 90 days").
    const from = query.lastActivityFrom?.slice(0, 10);
    const to = query.lastActivityTo?.slice(0, 10);
    const NO_END = '2999-12-31';
    if (from) and.push({ activities: { some: { ...REP_ACTIVITY, ...yardDayRangeWhere('activityAt', from, to ?? NO_END) } } });
    if (to) {
      and.push({ activities: { none: { ...REP_ACTIVITY, ...yardDayRangeWhere('activityAt', dayAfter(to), NO_END) } } });
    }
    if (query.customerId) {
      and.push({
        OR: [
          { primaryCustomerId: query.customerId },
          { customers: { some: { customerId: query.customerId } } },
        ],
      });
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      // Phones are stored as typed ("4325630205", "(432) 563-0205") but shown formatted: match on digits only.
      const digits = /^[\d\s().+-]+$/.test(q) ? q.replace(/\D/g, '') : '';
      const phoneIds =
        digits.length >= 3
          ? await this.prisma.$queryRaw<{ id: string }[]>`
              SELECT id FROM "Contact"
              WHERE regexp_replace(coalesce(mobile, ''), '[^0-9]', '', 'g') LIKE ${`%${digits}%`}
                 OR regexp_replace(coalesce("officePhone", ''), '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
          : [];
      and.push({
        OR: [
          { fullName: containsCi(q) },
          { email: containsCi(q) },
          { mobile: containsCi(q) },
          { officePhone: containsCi(q) },
          { code: containsCi(q) },
          { primaryCustomer: { name: containsCi(q) } },
          { customers: { some: { customer: { name: containsCi(q) } } } },
          ...(phoneIds.length ? [{ id: { in: phoneIds.map((c) => c.id) } }] : []),
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  async list(query: ContactListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = await this.where(query);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.contact.count({ where }),
      this.prisma.contact.findMany({
        where,
        skip,
        take,
        // The id tie-break keeps pages stable: the handoff load gave most contacts the same createdAt.
        orderBy:
          query.sort === 'customer'
            ? [{ primaryCustomer: { name: query.direction === 'desc' ? 'desc' : 'asc' } }, { fullName: 'asc' }, { id: 'asc' }]
            : orderByFrom(query.sort, query.direction, SORT_MAP, { createdAt: 'desc' }),
        include: PEOPLE,
      }),
    ]);
    const rows = (await this.withLastActivity(items)).map((contact) => ({ ...contact, imported: isClientRecord('CONTACT', contact) }));
    return { data: paginate(rows, total, page, pageSize) };
  }

  /** Nothing stamps lastActivityAt; fall back to each contact's newest linked activity, in one query for all the rows. */
  private async withLastActivity<T extends { id: string; lastActivityAt: Date | null }>(rows: T[]) {
    const missing = rows.filter((r) => !r.lastActivityAt).map((r) => r.id);
    if (!missing.length) return rows;
    const newest = await this.prisma.salesActivity.groupBy({
      by: ['contactId'],
      where: { contactId: { in: missing }, ...REP_ACTIVITY },
      _max: { activityAt: true },
    });
    const byContact = new Map(newest.map((n) => [n.contactId, n._max.activityAt]));
    return rows.map((r) => (r.lastActivityAt ? r : { ...r, lastActivityAt: byContact.get(r.id) ?? null }));
  }

  /** The figures and the filter choices of the list. Every number is the number of contacts that choice gives. */
  async filters(query: ContactListQueryDto) {
    const { customerId, assignedRepId, isPrimary, hasPhone, hasEmail, ...rest } = query;
    const contacts = await this.prisma.contact.findMany({
      where: await this.where(rest),
      select: {
        isPrimary: true, mobile: true, officePhone: true, email: true, assignedRepId: true,
        assignedRep: PEOPLE.assignedRep,
        primaryCustomer: { select: { id: true, name: true, accountOwnerName: true, assignedRep: PEOPLE.assignedRep } },
        customers: { select: { customer: { select: { id: true, name: true } } } },
      },
    });
    return {
      data: countChoices(contacts, { customerId, assignedRepId, isPrimary, hasPhone, hasEmail }, {
        customerId: (contact) =>
          [contact.primaryCustomer, ...contact.customers.map((link) => link.customer)].flatMap((customer) => (customer ? [{ value: customer.id, label: customer.name }] : [])),
        // As the list filters it: the contact's own rep, else the owner of its customer, a user or only a name.
        assignedRepId: ({ assignedRep, primaryCustomer }) => {
          const user = assignedRep ?? primaryCustomer?.assignedRep;
          const name = primaryCustomer?.accountOwnerName?.trim();
          return [user ? { value: user.id, label: userLabel(user) || user.id } : name ? { value: name, label: name } : { value: 'unassigned', label: 'unassigned' }];
        },
        isPrimary: (contact) => [{ value: String(contact.isPrimary), label: String(contact.isPrimary) }],
        hasPhone: ({ mobile, officePhone }) => [{ value: String(Boolean(mobile || officePhone)), label: '' }],
        hasEmail: ({ email }) => [{ value: String(Boolean(email)), label: '' }],
      }, ['isPrimary', 'hasPhone']),
    };
  }

  /** The record itself: the edit form and the pickers on other forms. */
  async getById(id: string) {
    return { data: await this.find(this.prisma, id) };
  }

  private async find(db: Pick<PrismaService, 'contact'> | Prisma.TransactionClient, id: string) {
    const contact = await db.contact.findUnique({ where: { id }, include: PEOPLE });
    if (!contact) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contact not found' });
    return contact;
  }

  /** The contact page's header and Overview, and how much each of its other tabs holds. */
  async overview(id: string) {
    const contact = await this.find(this.prisma, id);
    const [jobIds, quoteIds] = await Promise.all([contactJobIds(this.prisma, id), contactQuoteIds(this.prisma, id)]);
    // The same rows as the Work orders tab's list.
    const jobs: Prisma.WorkOrderWhereInput = { AND: [{ id: { in: jobIds }, archivedAt: null }, REAL_WORK_ORDER] };
    const select = { id: true, code: true, serviceDate: true };
    const today = yardTodayYmd();
    const [latest, own, lastJob, nextJob, quotes, activities, nextFollowUp, history, neighbors] = await Promise.all([
      this.workOrders.list({ contactId: id, pageSize: 5, sort: 'serviceDate', direction: 'desc' }),
      this.prisma.workOrder.findMany({ where: jobs, select: { id: true } }),
      this.prisma.workOrder.findFirst({ where: { AND: [jobs, yardDayRangeWhere('serviceDate', '1900-01-01', today)] }, orderBy: [{ serviceDate: 'desc' }, { id: 'asc' }], select }),
      this.prisma.workOrder.findFirst({ where: { AND: [jobs, openWorkOrderWhere(), yardDayRangeWhere('serviceDate', dayAfter(today), '2999-12-31')] }, orderBy: [{ serviceDate: 'asc' }, { id: 'asc' }], select }),
      this.prisma.quote.aggregate({ where: { archivedAt: null, id: { in: quoteIds } }, _count: { _all: true }, _sum: { amount: true } }),
      this.sales.list({ contactId: id, pageSize: 3, sort: 'activityAt', direction: 'desc' }),
      this.prisma.salesActivity.findFirst({
        where: { contactId: id, ...REP_ACTIVITY, followUpAt: { not: null }, status: { not: CrmRecordStatus.COMPLETE } },
        orderBy: { followUpAt: 'asc' },
        select: { id: true, type: true, subject: true, followUpAt: true },
      }),
      this.prisma.recordEvent.count({ where: { recordType: 'CONTACT', recordId: id } }),
      this.neighbors(id, contact.fullName),
    ]);
    const billed = [...(await billedByJob(this.prisma, own.map((job) => job.id))).values()];
    return {
      data: {
        ...contact,
        // Nothing stamps it on the contact: the newest linked activity.
        lastActivityAt: contact.lastActivityAt ?? activities.data.items[0]?.activityAt ?? null,
        imported: isClientRecord('CONTACT', contact),
        counts: { jobs: latest.data.total, quotes: quotes._count._all, activities: activities.data.total, history },
        billed: { total: Math.round(billed.reduce((sum, amount) => sum + amount, 0) * 100) / 100, jobs: billed.length },
        quoted: Number(quotes._sum.amount) || 0,
        lastJob,
        nextJob,
        latestJobs: latest.data.items,
        latestActivities: activities.data.items,
        nextFollowUp,
        neighbors,
      },
    };
  }

  /** Previous / next live contact by name (the list's A-Z order) and this one's place, for the detail pager. */
  private async neighbors(id: string, fullName: string) {
    const live = { archivedAt: null };
    const before: Prisma.ContactWhereInput = { ...live, OR: [{ fullName: { lt: fullName } }, { fullName, id: { lt: id } }] };
    const after: Prisma.ContactWhereInput = { ...live, OR: [{ fullName: { gt: fullName } }, { fullName, id: { gt: id } }] };
    const [prev, next, position, total] = await Promise.all([
      this.prisma.contact.findFirst({ where: before, orderBy: [{ fullName: 'desc' }, { id: 'desc' }], select: { id: true } }),
      this.prisma.contact.findFirst({ where: after, orderBy: [{ fullName: 'asc' }, { id: 'asc' }], select: { id: true } }),
      this.prisma.contact.count({ where: before }),
      this.prisma.contact.count({ where: live }),
    ]);
    return { prevId: prev?.id ?? null, nextId: next?.id ?? null, position: position + 1, total };
  }

  async create(dto: CreateContactDto, user: AuthUser) {
    const code = await this.codes.next('contact');
    const links = this.resolveCustomerLinks(dto);
    const primaryCustomerId =
      dto.primaryCustomerId ??
      links.find((l) => l.isPrimary)?.customerId ??
      links[0]?.customerId;

    const contact = await this.prisma.$transaction(async (tx) => {
      const { id } = await tx.contact.create({
        data: {
          code,
          fullName: dto.fullName,
          roleTitle: dto.roleTitle,
          email: dto.email,
          mobile: dto.mobile,
          officePhone: dto.officePhone,
          preferredMethod: dto.preferredMethod,
          notes: dto.notes,
          linkedFromScan: dto.linkedFromScan,
          photoUrl: dto.photoUrl,
          linkedIn: dto.linkedIn,
          timeZone: dto.timeZone,
          doNotContact: dto.doNotContact ?? false,
          howWeMet: dto.howWeMet,
          primaryCustomerId,
          assignedRepId: dto.assignedRepId,
          locationLabel: dto.locationLabel,
          status:
            parseCrmRecordStatus(dto.status) ?? CrmRecordStatus.ACTIVE,
          ...(links.length
            ? {
                customers: {
                  create: links.map((l) => ({
                    customerId: l.customerId,
                    roleAtCustomer: l.roleAtCustomer?.trim() || null,
                  })),
                },
              }
            : {}),
        },
      });
      await this.syncPrimary(tx, id, primaryCustomerId ?? null, dto.isPrimary ?? false);
      await this.events.record(tx, { type: 'CONTACT', id, action: 'CONTACT_ADDED', user });
      return this.find(tx, id);
    });
    return { data: contact };
  }

  /**
   * Contact.isPrimary = "the primary contact of its main customer", and that customer's link carries the same flag
   * (other links false). A customer keeps one primary contact: making this one primary demotes the old one.
   */
  private async syncPrimary(tx: Prisma.TransactionClient, id: string, customerId: string | null, isPrimary: boolean) {
    await tx.contactCustomer.updateMany({ where: { contactId: id }, data: { isPrimary: false } });
    if (isPrimary && customerId) {
      await tx.contactCustomer.updateMany({ where: { customerId }, data: { isPrimary: false } });
      await tx.contact.updateMany({ where: { primaryCustomerId: customerId, isPrimary: true, id: { not: id } }, data: { isPrimary: false } });
      await tx.contactCustomer.upsert({
        where: { contactId_customerId: { contactId: id, customerId } },
        create: { contactId: id, customerId, isPrimary: true },
        update: { isPrimary: true },
      });
    }
    await tx.contact.update({ where: { id }, data: { isPrimary: isPrimary && Boolean(customerId) } });
  }

  /** Makes a change to one contact and writes it down, both or neither. */
  private async change(id: string, action: string, user: AuthUser, write: (tx: Prisma.TransactionClient, before: Prisma.ContactGetPayload<{ include: typeof PEOPLE }>) => Promise<unknown>) {
    const data = await this.prisma.$transaction(async (tx) => {
      const before = await this.find(tx, id);
      await write(tx, before);
      const after = await this.find(tx, id);
      if (after.status === CrmRecordStatus.ARCHIVED && before.status !== after.status) assertCanArchive('CONTACT', [before]);
      const [old, now] = [facts(before), facts(after)];
      if (JSON.stringify(old) !== JSON.stringify(now)) await this.events.record(tx, { type: 'CONTACT', id, action, old, new: now, user });
      return after;
    });
    return { data };
  }

  async update(id: string, dto: UpdateContactDto, user: AuthUser) {
    const links =
      dto.customerLinks !== undefined || dto.customerIds !== undefined
        ? this.resolveCustomerLinks(dto)
        : null;
    const primaryCustomerId =
      dto.primaryCustomerId !== undefined
        ? dto.primaryCustomerId
        : links
          ? (links.find((l) => l.isPrimary)?.customerId ??
            links[0]?.customerId ??
            null)
          : undefined;

    return this.change(id, 'CONTACT_CHANGED', user, async (tx, existing) => {
      if (links) {
        await tx.contactCustomer.deleteMany({ where: { contactId: id } });
        if (links.length) {
          await tx.contactCustomer.createMany({
            data: links.map((l) => ({
              contactId: id,
              customerId: l.customerId,
              roleAtCustomer: l.roleAtCustomer?.trim() || null,
            })),
          });
        }
      }

      const contact = await tx.contact.update({
        where: { id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(dto.roleTitle !== undefined ? { roleTitle: dto.roleTitle } : {}),
          ...(dto.email !== undefined ? { email: dto.email } : {}),
          ...(dto.mobile !== undefined ? { mobile: dto.mobile } : {}),
          ...(dto.officePhone !== undefined
            ? { officePhone: dto.officePhone }
            : {}),
          ...(dto.preferredMethod !== undefined
            ? { preferredMethod: dto.preferredMethod }
            : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.linkedFromScan !== undefined
            ? { linkedFromScan: dto.linkedFromScan }
            : {}),
          ...(dto.photoUrl !== undefined ? { photoUrl: dto.photoUrl } : {}),
          ...(dto.linkedIn !== undefined ? { linkedIn: dto.linkedIn } : {}),
          ...(dto.timeZone !== undefined ? { timeZone: dto.timeZone } : {}),
          ...(dto.doNotContact !== undefined
            ? { doNotContact: dto.doNotContact }
            : {}),
          ...(dto.howWeMet !== undefined ? { howWeMet: dto.howWeMet } : {}),
          ...(primaryCustomerId !== undefined
            ? { primaryCustomerId }
            : {}),
          ...(dto.assignedRepId !== undefined
            ? { assignedRepId: dto.assignedRepId }
            : {}),
          ...(dto.locationLabel !== undefined
            ? { locationLabel: dto.locationLabel }
            : {}),
          ...(dto.status !== undefined
            ? {
                status:
                  parseCrmRecordStatus(dto.status) ?? CrmRecordStatus.ACTIVE,
              }
            : {}),
        },
      });
      // An edit keeps the primary flag unless it says otherwise; a new main customer does not inherit it.
      const keepsCustomer = (contact.primaryCustomerId ?? null) === (existing.primaryCustomerId ?? null);
      await this.syncPrimary(tx, id, contact.primaryCustomerId, dto.isPrimary ?? (existing.isPrimary && keepsCustomer));
    });
  }

  private resolveCustomerLinks(dto: {
    customerLinks?: {
      customerId: string;
      roleAtCustomer?: string;
      isPrimary?: boolean;
    }[];
    customerIds?: string[];
    primaryCustomerId?: string;
  }) {
    if (dto.customerLinks?.length) {
      const seen = new Set<string>();
      const links = dto.customerLinks.filter((l) => {
        if (!l.customerId || seen.has(l.customerId)) return false;
        seen.add(l.customerId);
        return true;
      });
      return links;
    }
    const ids = [
      ...(dto.primaryCustomerId ? [dto.primaryCustomerId] : []),
      ...(dto.customerIds ?? []),
    ];
    const seen = new Set<string>();
    return ids
      .filter((id) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map((customerId) => ({
        customerId,
        isPrimary: customerId === (dto.primaryCustomerId ?? ids[0]),
        roleAtCustomer: undefined as string | undefined,
      }));
  }

  archive(id: string, user: AuthUser) {
    return this.change(id, 'CONTACT_ARCHIVED', user, (tx) =>
      tx.contact.update({ where: { id }, data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED } }),
    );
  }

  async bulkArchive(ids: string[], user: AuthUser) {
    const found = await this.prisma.contact.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } });
    assertCanArchive('CONTACT', found);
    for (const { id } of found) await this.archive(id, user);
    return { data: { updated: found.length } };
  }

  setPrimary(id: string, customerId: string, user: AuthUser) {
    return this.change(id, 'CONTACT_CHANGED', user, async (tx) => {
      await tx.contact.update({ where: { id }, data: { primaryCustomerId: customerId } });
      await this.syncPrimary(tx, id, customerId, true);
    });
  }

  /** Takes the contact off one customer; the person stays in Contacts and with every other customer. */
  unlink(id: string, customerId: string, user: AuthUser) {
    return this.change(id, 'CONTACT_CHANGED', user, async (tx, contact) => {
      await tx.contactCustomer.deleteMany({ where: { contactId: id, customerId } });
      if (contact.primaryCustomerId !== customerId) return;
      const next = contact.customers.find((link) => link.customerId !== customerId);
      await tx.contact.update({ where: { id }, data: { primaryCustomerId: next?.customerId ?? null, isPrimary: false } });
    });
  }

  async exportCsv(
    query: ContactListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.ContactWhereInput = ids?.length
      ? { id: { in: ids } }
      : await this.where(query);
    const found = await this.prisma.contact.findMany({
      where,
      orderBy: { fullName: 'asc' },
      take: 5000,
      include: {
        primaryCustomer: { select: { id: true, name: true, code: true } },
        assignedRep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    const rows = await this.withLastActivity(found);
    type Row = (typeof rows)[number];
    const columns = [
      { key: 'code', header: 'Code', value: (r: Row) => r.code },
      { key: 'name', header: 'Name', value: (r: Row) => r.fullName },
      { key: 'role', header: 'Role', value: (r: Row) => r.roleTitle },
      { key: 'email', header: 'Email', value: (r: Row) => r.email },
      { key: 'mobile', header: 'Mobile', value: (r: Row) => r.mobile },
      {
        key: 'officePhone',
        header: 'Office Phone',
        value: (r: Row) => r.officePhone,
      },
      {
        key: 'customer',
        header: 'Customer',
        value: (r: Row) => r.primaryCustomer?.name,
      },
      {
        key: 'location',
        header: 'Location',
        value: (r: Row) => r.locationLabel,
      },
      {
        key: 'primary',
        header: 'Primary',
        value: (r: Row) => (r.isPrimary ? 'Yes' : 'No'),
      },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      {
        key: 'assignedRep',
        header: 'Assigned Rep',
        value: (r: Row) => userLabel(r.assignedRep),
      },
      {
        key: 'lastActivity',
        header: 'Last Activity',
        value: (r: Row) => isoDate(r.lastActivityAt),
      },
      {
        key: 'preferredMethod',
        header: 'Preferred Method',
        value: (r: Row) => r.preferredMethod,
      },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Contacts',
      'contacts',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }
}
