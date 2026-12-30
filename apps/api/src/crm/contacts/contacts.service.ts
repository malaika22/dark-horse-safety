import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { ticketTotals } from '../common/job-billing';
import { REP_ACTIVITY } from '../common/rep-activity';
import { accountOwnerWhere } from '../common/rep.util';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
  userLabel,
} from '../../common/services/export.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { yardDayRangeWhere } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { withShownStatus } from '../work-orders/job-shown';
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

type LinkedContact = {
  id: string;
  isPrimary: boolean;
  primaryCustomerId: string | null;
  customers: { customerId: string }[];
};

/**
 * The customers whose work orders under this contact's name belong to this contact: per customer, the primary contact
 * among same-name contacts wins, else the lowest id. Without this each same-name copy counted all of them.
 */
export function ownedCustomerIds(me: LinkedContact, twins: LinkedContact[], customerIds: string[]) {
  const rank = (c: LinkedContact, cid: string) => [c.isPrimary && c.primaryCustomerId === cid ? 0 : 1, c.id] as const;
  const linkedTo = (c: LinkedContact, cid: string) =>
    c.primaryCustomerId === cid || c.customers.some((l) => l.customerId === cid);
  return customerIds.filter((cid) => {
    const [mine, myId] = rank(me, cid);
    return !twins.some((t) => {
      if (!linkedTo(t, cid)) return false;
      const [theirs, theirId] = rank(t, cid);
      return theirs < mine || (theirs === mine && theirId < myId);
    });
  });
}

@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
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
    const noEmail: Prisma.ContactWhereInput = { OR: [{ email: null }, { email: '' }] };
    if (query.hasEmail) and.push(query.hasEmail === 'true' ? { NOT: noEmail } : noEmail);
    const noPhone: Prisma.ContactWhereInput = {
      AND: [
        { OR: [{ mobile: null }, { mobile: '' }] },
        { OR: [{ officePhone: null }, { officePhone: '' }] },
      ],
    };
    if (query.hasPhone) and.push(query.hasPhone === 'true' ? { NOT: noPhone } : noPhone);
    // Last activity = the newest linked activity (nothing stamps Contact.lastActivityAt), on yard days.
    // "Up to <date>" with no start also means never active ("No activity 90 days").
    const from = query.lastActivityFrom?.slice(0, 10);
    const to = query.lastActivityTo?.slice(0, 10);
    const NO_END = '2999-12-31';
    if (from) and.push({ activities: { some: { ...REP_ACTIVITY, ...yardDayRangeWhere('activityAt', from, to ?? NO_END) } } });
    if (to) {
      const dayAfter = new Date(Date.parse(`${to}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
      and.push({ activities: { none: { ...REP_ACTIVITY, ...yardDayRangeWhere('activityAt', dayAfter, NO_END) } } });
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
        orderBy: orderByFrom(query.sort, query.direction, SORT_MAP, { createdAt: 'desc' }),
        include: {
          assignedRep: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          primaryCustomer: { select: { id: true, name: true, code: true } },
          customers: {
            include: {
              customer: { select: { id: true, name: true, code: true } },
            },
          },
        },
      }),
    ]);
    return { data: paginate(await this.withLastActivity(items), total, page, pageSize) };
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

  async kpi() {
    const [total, primary, missingEmail, missingPhone] = await Promise.all([
      this.prisma.contact.count({ where: { archivedAt: null } }),
      this.prisma.contact.count({
        where: { archivedAt: null, isPrimary: true },
      }),
      this.prisma.contact.count({
        where: {
          archivedAt: null,
          OR: [{ email: null }, { email: '' }],
        },
      }),
      this.prisma.contact.count({
        where: {
          archivedAt: null,
          AND: [
            { OR: [{ mobile: null }, { mobile: '' }] },
            { OR: [{ officePhone: null }, { officePhone: '' }] },
          ],
        },
      }),
    ]);
    return { data: { total, primary, missingEmail, missingPhone } };
  }

  async getById(id: string) {
    const contact = await this.prisma.contact.findUnique({
      where: { id },
      include: {
        assignedRep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        primaryCustomer: { select: { id: true, name: true, code: true } },
        customers: {
          include: {
            customer: { select: { id: true, name: true, code: true } },
          },
        },
        quotes: { take: 20, orderBy: { createdAt: 'desc' } },
        activities: {
          where: REP_ACTIVITY,
          take: 20,
          orderBy: { activityAt: 'desc' },
          include: {
            rep: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
      },
    });
    if (!contact) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Contact not found',
      });
    }
    // Nothing stamps lastActivityAt; the newest activity linked to the contact is the last time they were contacted.
    const lastActivityAt =
      contact.lastActivityAt ?? contact.activities.find((a) => !a.archivedAt)?.activityAt ?? null;
    return { data: { ...contact, lastActivityAt } };
  }

  private async ensureContact(id: string) {
    const contact = await this.prisma.contact.findUnique({
      where: { id },
      select: {
        id: true,
        fullName: true,
        isPrimary: true,
        primaryCustomerId: true,
        customers: { select: { customerId: true } },
      },
    });
    if (!contact) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Contact not found',
      });
    }
    return contact;
  }

  private linkedCustomerIds(contact: {
    primaryCustomerId: string | null;
    customers: { customerId: string }[];
  }) {
    const ids = new Set<string>();
    if (contact.primaryCustomerId) ids.add(contact.primaryCustomerId);
    for (const link of contact.customers) ids.add(link.customerId);
    return [...ids];
  }

  /** Full activity history for a contact (named recipient / linked contact). */
  async listActivities(
    id: string,
    query: { type?: string; from?: string; to?: string; pageSize?: number },
  ) {
    await this.ensureContact(id);
    const and: Prisma.SalesActivityWhereInput[] = [
      REP_ACTIVITY,
      { contactId: id },
    ];
    if (query.type && query.type !== 'ALL') {
      and.push({ type: query.type as never });
    }
    const ymd = /^\d{4}-\d{2}-\d{2}/;
    if ((query.from && ymd.test(query.from)) || (query.to && ymd.test(query.to)))
      and.push(
        yardDayRangeWhere(
          'activityAt',
          ymd.test(query.from ?? '') ? query.from!.slice(0, 10) : '1900-01-01',
          ymd.test(query.to ?? '') ? query.to!.slice(0, 10) : '2999-12-31',
        ),
      );
    const take = Math.min(Math.max(query.pageSize ?? 100, 1), 200);
    const items = await this.prisma.salesActivity.findMany({
      where: { AND: and },
      take,
      orderBy: { activityAt: 'desc' },
      include: {
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        linkedQuote: {
          select: { id: true, quoteNumber: true, amount: true, status: true },
        },
      },
    });
    return { data: { items, total: items.length } };
  }

  /** Quotes where this contact is the named recipient. */
  async listQuotes(id: string) {
    await this.ensureContact(id);
    const items = await this.prisma.quote.findMany({
      where: { archivedAt: null, contactId: id },
      take: 100,
      orderBy: { createdAt: 'desc' },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        contact: { select: { id: true, fullName: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    return { data: { items, total: items.length } };
  }

  /**
   * The contact's own work orders: those of its customers where the client's work order row names it as the contact
   * (contact_name, which the handoff contacts were made from). The list stops at 100; total is the real count.
   */
  async listWorkOrders(id: string) {
    const contact = await this.ensureContact(id);
    const linked = this.linkedCustomerIds(contact);
    // The handoff made several same-name contacts under one customer; that name's work orders go to one of them only.
    const twins = linked.length
      ? await this.prisma.contact.findMany({
          where: {
            id: { not: id },
            archivedAt: null,
            fullName: { equals: contact.fullName.trim(), mode: 'insensitive' },
            OR: [{ primaryCustomerId: { in: linked } }, { customers: { some: { customerId: { in: linked } } } }],
          },
          select: { id: true, isPrimary: true, primaryCustomerId: true, customers: { select: { customerId: true } } },
        })
      : [];
    const customerIds = ownedCustomerIds(contact, twins, linked);
    if (customerIds.length === 0) {
      return { data: { items: [], total: 0, lifetimeValue: null } };
    }
    // The handoff record key is the submission number (unique index), so this reads only the customers' work orders.
    const own = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT w.id FROM "WorkOrder" w
      JOIN "HandoffRecord" h ON h.dataset = 'work_order' AND h."recordKey" = w."submissionNumber"
      WHERE w."archivedAt" IS NULL AND w."customerId" IN (${Prisma.join(customerIds)})
        AND lower(trim(h.payload->>'contact_name')) = lower(trim(${contact.fullName}))`;
    const ids = own.map((w) => w.id);
    if (ids.length === 0) {
      return { data: { items: [], total: 0, lifetimeValue: null } };
    }
    const items = await this.prisma.workOrder.findMany({
      where: { id: { in: ids } },
      take: 100,
      orderBy: [{ serviceDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        customer: { select: { id: true, name: true, code: true } },
        location: { select: { id: true, name: true, code: true } },
      },
    });
    const jobs = await withShownStatus(this.prisma, items);
    // Lifetime value: the tickets on these work orders, each at what it comes to on its own page.
    const tickets = await this.prisma.salesTicket.findMany({ where: { archivedAt: null, workOrderId: { in: ids } }, select: { id: true } });
    const totals = [...(await ticketTotals(this.prisma, tickets.map((ticket) => ticket.id))).values()];
    return {
      data: { items: jobs, total: ids.length, lifetimeValue: totals.length ? Math.round(totals.reduce((sum, total) => sum + total, 0) * 100) / 100 : null },
    };
  }

  /** Previous / next live contact by name (the list's A-Z order) and this one's place, for the detail pager. */
  async neighbors(id: string) {
    const contact = await this.prisma.contact.findUnique({ where: { id }, select: { id: true, fullName: true } });
    if (!contact) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contact not found' });
    }
    const before: Prisma.ContactWhereInput = {
      archivedAt: null,
      OR: [{ fullName: { lt: contact.fullName } }, { fullName: contact.fullName, id: { lt: id } }],
    };
    const after: Prisma.ContactWhereInput = {
      archivedAt: null,
      OR: [{ fullName: { gt: contact.fullName } }, { fullName: contact.fullName, id: { gt: id } }],
    };
    const [prev, next, position, total] = await Promise.all([
      this.prisma.contact.findFirst({ where: before, orderBy: [{ fullName: 'desc' }, { id: 'desc' }], select: { id: true } }),
      this.prisma.contact.findFirst({ where: after, orderBy: [{ fullName: 'asc' }, { id: 'asc' }], select: { id: true } }),
      this.prisma.contact.count({ where: before }),
      this.prisma.contact.count({ where: { archivedAt: null } }),
    ]);
    return { data: { prevId: prev?.id ?? null, nextId: next?.id ?? null, position: position + 1, total } };
  }

  async create(dto: CreateContactDto) {
    const code = await this.codes.next('contact');
    const links = this.resolveCustomerLinks(dto);
    const primaryCustomerId =
      dto.primaryCustomerId ??
      links.find((l) => l.isPrimary)?.customerId ??
      links[0]?.customerId;

    const contact = await this.prisma.contact.create({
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
    await this.syncPrimary(contact.id, primaryCustomerId ?? null, dto.isPrimary ?? false);
    return { data: await this.withCustomers(contact.id) };
  }

  /**
   * Contact.isPrimary = "the primary contact of its main customer", and that customer's link carries the same flag
   * (other links false). A customer keeps one primary contact: making this one primary demotes the old one.
   */
  private async syncPrimary(id: string, customerId: string | null, isPrimary: boolean) {
    const primary = isPrimary && Boolean(customerId);
    await this.prisma.$transaction([
      this.prisma.contactCustomer.updateMany({ where: { contactId: id }, data: { isPrimary: false } }),
      ...(primary
        ? [
            this.prisma.contactCustomer.updateMany({ where: { customerId: customerId! }, data: { isPrimary: false } }),
            this.prisma.contact.updateMany({
              where: { primaryCustomerId: customerId, isPrimary: true, id: { not: id } },
              data: { isPrimary: false },
            }),
            this.prisma.contactCustomer.upsert({
              where: { contactId_customerId: { contactId: id, customerId: customerId! } },
              create: { contactId: id, customerId: customerId!, isPrimary: true },
              update: { isPrimary: true },
            }),
          ]
        : []),
      this.prisma.contact.update({ where: { id }, data: { isPrimary: primary } }),
    ]);
  }

  private withCustomers(id: string) {
    return this.prisma.contact.findUniqueOrThrow({
      where: { id },
      include: {
        primaryCustomer: { select: { id: true, name: true, code: true } },
        customers: { include: { customer: { select: { id: true, name: true, code: true } } } },
      },
    });
  }

  async update(id: string, dto: UpdateContactDto) {
    const existing = await this.prisma.contact.findUnique({
      where: { id },
      select: { isPrimary: true, primaryCustomerId: true },
    });
    if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contact not found' });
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

    if (links) {
      await this.prisma.contactCustomer.deleteMany({ where: { contactId: id } });
      if (links.length) {
        await this.prisma.contactCustomer.createMany({
          data: links.map((l) => ({
            contactId: id,
            customerId: l.customerId,
            roleAtCustomer: l.roleAtCustomer?.trim() || null,
          })),
        });
      }
    }

    const contact = await this.prisma.contact.update({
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
    await this.syncPrimary(id, contact.primaryCustomerId, dto.isPrimary ?? (existing.isPrimary && keepsCustomer));
    return { data: await this.withCustomers(id) };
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

  async archive(id: string) {
    await this.ensureExists(id);
    const contact = await this.prisma.contact.update({
      where: { id },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: contact };
  }

  async bulkArchive(ids: string[]) {
    const result = await this.prisma.contact.updateMany({
      where: { id: { in: ids } },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: { updated: result.count } };
  }

  async setPrimary(id: string, customerId: string) {
    await this.ensureExists(id);
    await this.prisma.$transaction([
      this.prisma.contactCustomer.updateMany({
        where: { customerId },
        data: { isPrimary: false },
      }),
      this.prisma.contactCustomer.upsert({
        where: {
          contactId_customerId: { contactId: id, customerId },
        },
        create: { contactId: id, customerId, isPrimary: true },
        update: { isPrimary: true },
      }),
      // The customer's previous primary contact stops being primary.
      this.prisma.contact.updateMany({
        where: { primaryCustomerId: customerId, isPrimary: true, id: { not: id } },
        data: { isPrimary: false },
      }),
      this.prisma.contact.update({
        where: { id },
        data: { primaryCustomerId: customerId, isPrimary: true },
      }),
    ]);
    return this.getById(id);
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

  private async ensureExists(id: string) {
    const found = await this.prisma.contact.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Contact not found',
      });
    }
  }
}
