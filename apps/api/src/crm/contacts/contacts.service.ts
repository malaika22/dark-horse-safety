import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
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
import { PrismaService } from '../../prisma/prisma.service';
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

@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
  ) {}

  private where(query: ContactListQueryDto): Prisma.ContactWhereInput {
    const and: Prisma.ContactWhereInput[] = [];
    if (!query.includeArchived) and.push({ archivedAt: null });
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    if (query.assignedRepId === 'unassigned') and.push({ assignedRepId: null });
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
    if (query.lastActivityFrom || query.lastActivityTo) {
      const range: Prisma.DateTimeNullableFilter = {};
      if (query.lastActivityFrom) range.gte = new Date(`${query.lastActivityFrom}T00:00:00`);
      if (query.lastActivityTo) range.lte = new Date(`${query.lastActivityTo}T23:59:59.999`);
      // "Up to <date>" with no start also means never active ("No activity 90 days").
      and.push(
        query.lastActivityFrom
          ? { lastActivityAt: range }
          : { OR: [{ lastActivityAt: range }, { lastActivityAt: null }] },
      );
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
      and.push({
        OR: [
          { fullName: containsCi(q) },
          { email: containsCi(q) },
          { mobile: containsCi(q) },
          { officePhone: containsCi(q) },
          { code: containsCi(q) },
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  async list(query: ContactListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.contact.count({ where }),
      this.prisma.contact.findMany({
        where,
        skip,
        take,
        // The id tie-break keeps pages stable: the handoff load gave most contacts the same createdAt.
        orderBy: [
          orderByFrom(query.sort, query.direction, SORT_MAP, { createdAt: 'desc' }),
          { id: 'asc' },
        ],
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
      where: { contactId: { in: missing }, archivedAt: null },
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
      { archivedAt: null },
      { contactId: id },
    ];
    if (query.type && query.type !== 'ALL') {
      and.push({ type: query.type as never });
    }
    if (query.from || query.to) {
      const activityAt: Prisma.DateTimeFilter = {};
      if (query.from) {
        const from = new Date(`${query.from}T00:00:00`);
        if (!Number.isNaN(from.getTime())) activityAt.gte = from;
      }
      if (query.to) {
        const to = new Date(`${query.to}T23:59:59.999`);
        if (!Number.isNaN(to.getTime())) activityAt.lte = to;
      }
      if (Object.keys(activityAt).length > 0) and.push({ activityAt });
    }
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
    const customerIds = this.linkedCustomerIds(contact);
    if (customerIds.length === 0) {
      return { data: { items: [], total: 0, lifetimeValue: null } };
    }
    const own = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH h AS (
        SELECT payload->>'wo_number' AS wo, payload->>'submission_number' AS sub FROM "HandoffRecord"
        WHERE dataset = 'work_order' AND lower(trim(payload->>'contact_name')) = lower(trim(${contact.fullName})))
      SELECT DISTINCT w.id FROM h JOIN "WorkOrder" w ON w.code = h.wo OR w."submissionNumber" = h.sub
      WHERE w."archivedAt" IS NULL AND w."customerId" IN (${Prisma.join(customerIds)})`;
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
    // Lifetime value: the tickets on these work orders, valued as on the customer page (amount, else submitted value).
    const [value] = await this.prisma.$queryRaw<{ total: Prisma.Decimal | null }[]>`
      SELECT sum(COALESCE(t.amount, t."submittedValue")) AS total FROM "SalesTicket" t
      WHERE t."archivedAt" IS NULL AND t."workOrderId" IN (${Prisma.join(ids)})`;
    return {
      data: { items, total: ids.length, lifetimeValue: value?.total == null ? null : Number(value.total) },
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
        isPrimary: dto.isPrimary ?? false,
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
                  isPrimary: Boolean(l.isPrimary),
                  roleAtCustomer: l.roleAtCustomer?.trim() || null,
                })),
              },
            }
          : {}),
      },
      include: {
        primaryCustomer: { select: { id: true, name: true, code: true } },
        customers: { include: { customer: { select: { id: true, name: true, code: true } } } },
      },
    });
    return { data: contact };
  }

  async update(id: string, dto: UpdateContactDto) {
    await this.ensureExists(id);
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
            isPrimary: Boolean(l.isPrimary),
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
        ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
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
      include: {
        primaryCustomer: { select: { id: true, name: true, code: true } },
        customers: {
          include: { customer: { select: { id: true, name: true, code: true } } },
        },
      },
    });
    return { data: contact };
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
      if (!links.some((l) => l.isPrimary) && links[0]) {
        links[0] = { ...links[0], isPrimary: true };
      }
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
      : this.where(query);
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
