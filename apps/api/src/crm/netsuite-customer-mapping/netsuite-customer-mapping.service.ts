import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  MapNetSuiteCustomerDto,
  NetSuiteCustomerMappingQueryDto,
  UpdateNetSuiteAutoExportDto,
} from './dto/netsuite-customer-mapping.dto';

type MappingStatus = 'MAPPED' | 'PENDING' | 'UNMATCHED' | 'FAILED';

// NetSuite internal IDs are numeric (the handoff's 290 are 2–5 digits); NS-####### is the older placeholder form.
const NS_ID_RE = /^(?:\d{1,10}|NS-\d{7})$/i;

/** Prisma `NOT: { field: 'FAILED' }` excludes NULL in SQL — keep null/other non-failed. */
function notFailedResult(): Prisma.CustomerWhereInput {
  return {
    OR: [{ netsuiteLastResult: null }, { netsuiteLastResult: { not: 'FAILED' } }],
  };
}

/** "Unassigned customer" holds work orders with no customer; it is not a company to map to NetSuite. */
const PLACEHOLDER_CODE = 'UNASSIGNED';

export const NETSUITE_NOT_CONNECTED =
  'NetSuite connection not set up yet: nothing was sent to NetSuite and no customer was changed.';

const SORT_MAP: Record<string, string> = {
  name: 'name',
  code: 'code',
  customerType: 'customerType',
  lastSync: 'netsuiteLastSyncAt',
  updatedAt: 'updatedAt',
  createdAt: 'createdAt',
};

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(
      /\b(llc|inc|incorporated|ltd|limited|co|company|corp|corporation|lp|llp|plc|partners|holdings|services)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

@Injectable()
export class NetSuiteCustomerMappingService {
  constructor(private readonly prisma: PrismaService) {}

  private mappingStatus(row: {
    netsuiteId: string | null;
    netsuiteLastSyncAt: Date | null;
    netsuiteLastResult: string | null;
  }): MappingStatus {
    if ((row.netsuiteLastResult ?? '').toUpperCase() === 'FAILED') {
      return 'FAILED';
    }
    if (!row.netsuiteId?.trim()) return 'UNMATCHED';
    if (!row.netsuiteLastSyncAt) return 'PENDING';
    return 'MAPPED';
  }

  private shortOwner(
    first?: string | null,
    last?: string | null,
  ): string | null {
    const f = (first ?? '').trim();
    const l = (last ?? '').trim();
    if (f && l) return `${f.charAt(0)}. ${l}`.toUpperCase();
    return (l || f || null)?.toUpperCase() ?? null;
  }

  private customerSelect() {
    return {
      id: true,
      code: true,
      name: true,
      customerType: true,
      netsuiteId: true,
      netsuiteLastSyncAt: true,
      netsuiteLastResult: true,
      netsuiteSyncError: true,
      netsuiteAutoExport: true,
      accountOwnerName: true,
      assignedRep: {
        select: { id: true, firstName: true, lastName: true },
      },
    } as const;
  }

  private where(query: NetSuiteCustomerMappingQueryDto): Prisma.CustomerWhereInput {
    const and: Prisma.CustomerWhereInput[] = [{ archivedAt: null, code: { not: PLACEHOLDER_CODE } }];
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { name: containsCi(q) },
          { code: containsCi(q) },
          { netsuiteId: containsCi(q) },
        ],
      });
    }
    if (query.customerType?.trim()) {
      and.push({ customerType: query.customerType.trim() });
    }
    if (query.lastResult?.trim()) {
      and.push({
        netsuiteLastResult: query.lastResult.trim().toUpperCase(),
      });
    }
    if (query.autoExport === 'true') {
      and.push({ netsuiteAutoExport: true });
    } else if (query.autoExport === 'false') {
      and.push({ netsuiteAutoExport: false });
    }

    const status = (query.status ?? '').trim().toUpperCase();
    // The customer's own review status (98 handoff customers), not a NetSuite state.
    if (status === 'NEEDS_REVIEW') and.push({ status: 'NEEDS_REVIEW' });
    if (status === 'UNMATCHED') {
      and.push({
        OR: [{ netsuiteId: null }, { netsuiteId: '' }],
      });
      and.push(notFailedResult());
    } else if (status === 'FAILED') {
      and.push({ netsuiteLastResult: 'FAILED' });
    } else if (status === 'PENDING') {
      and.push({
        netsuiteId: { not: null },
        netsuiteLastSyncAt: null,
      });
      and.push(notFailedResult());
    } else if (status === 'MAPPED') {
      and.push({
        netsuiteId: { not: null },
        netsuiteLastSyncAt: { not: null },
      });
      and.push(notFailedResult());
    }

    return { AND: and };
  }

  private mapRow(row: {
    id: string;
    code: string;
    name: string;
    customerType: string | null;
    netsuiteId: string | null;
    netsuiteLastSyncAt: Date | null;
    netsuiteLastResult: string | null;
    netsuiteSyncError: string | null;
    netsuiteAutoExport: boolean;
    accountOwnerName: string | null;
    assignedRep: {
      id: string;
      firstName: string | null;
      lastName: string | null;
    } | null;
  }) {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      // The handoff has no customer type for app customers: null shows as "—", not an invented CUSTOMER.
      customerType: row.customerType ? row.customerType.toUpperCase() : null,
      netsuiteId: row.netsuiteId,
      status: this.mappingStatus(row),
      lastSyncAt: row.netsuiteLastSyncAt,
      lastResult: row.netsuiteLastResult,
      syncError: row.netsuiteSyncError,
      autoExport: row.netsuiteAutoExport,
      owner: row.assignedRep
        ? {
            id: row.assignedRep.id,
            name: this.shortOwner(
              row.assignedRep.firstName,
              row.assignedRep.lastName,
            ),
          }
        : // Handoff v8.7 account owners are names with no login.
          row.accountOwnerName
          ? { id: row.accountOwnerName, name: row.accountOwnerName.toUpperCase() }
          : null,
    };
  }

  private async assertNetSuiteIdAvailable(netsuiteId: string, excludeId?: string) {
    const clash = await this.prisma.customer.findFirst({
      where: {
        archivedAt: null,
        netsuiteId: { equals: netsuiteId, mode: 'insensitive' },
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
      },
      select: { id: true, code: true },
    });
    if (clash) {
      throw new BadRequestException(
        `NetSuite ID already mapped to ${clash.code}`,
      );
    }
  }

  async kpi() {
    const base = { archivedAt: null, code: { not: PLACEHOLDER_CODE } } as const;
    const [mapped, pending, unmatched, errors, lastSync] =
      await this.prisma.$transaction([
        this.prisma.customer.count({
          where: {
            AND: [
              base,
              { netsuiteId: { not: null } },
              { netsuiteLastSyncAt: { not: null } },
              notFailedResult(),
            ],
          },
        }),
        this.prisma.customer.count({
          where: {
            AND: [
              base,
              { netsuiteId: { not: null } },
              { netsuiteLastSyncAt: null },
              notFailedResult(),
            ],
          },
        }),
        this.prisma.customer.count({
          where: {
            AND: [
              base,
              { OR: [{ netsuiteId: null }, { netsuiteId: '' }] },
              notFailedResult(),
            ],
          },
        }),
        this.prisma.customer.count({
          where: { ...base, netsuiteLastResult: 'FAILED' },
        }),
        this.prisma.customer.findFirst({
          where: { ...base, netsuiteLastSyncAt: { not: null } },
          orderBy: { netsuiteLastSyncAt: 'desc' },
          select: { netsuiteLastSyncAt: true },
        }),
      ]);

    return {
      data: {
        mapped,
        pending,
        unmatched,
        errors,
        lastSyncAt: lastSync?.netsuiteLastSyncAt ?? null,
      },
    };
  }

  async list(query: NetSuiteCustomerMappingQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    if (query.sort === 'code') {
      return this.listByCode(where, query.direction, page, pageSize, skip, take);
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        skip,
        take,
        orderBy: orderByFrom(query.sort, query.direction, SORT_MAP, {
          name: 'asc',
        }),
        select: this.customerSelect(),
      }),
    ]);

    return {
      data: paginate(
        rows.map((r) => this.mapRow(r)),
        total,
        page,
        pageSize,
      ),
    };
  }

  /**
   * Customer codes are numbers stored as text: SQL text order puts 10054 before 219. Sorts the filtered ids by code
   * numerically, then loads only the page's rows.
   */
  // shortcut: sorts the filtered id + code pairs in memory (about 755 customers); move to SQL if customers reach tens of thousands.
  private async listByCode(
    where: Prisma.CustomerWhereInput,
    direction: 'asc' | 'desc' | undefined,
    page: number,
    pageSize: number,
    skip: number,
    take: number,
  ) {
    const keys = await this.prisma.customer.findMany({ where, select: { id: true, code: true } });
    const collator = new Intl.Collator('en', { numeric: true });
    keys.sort((a, b) => collator.compare(a.code, b.code) || a.id.localeCompare(b.id));
    if (direction !== 'asc') keys.reverse();
    const ids = keys.slice(skip, skip + take).map((k) => k.id);
    const rows = await this.prisma.customer.findMany({ where: { id: { in: ids } }, select: this.customerSelect() });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [this.mapRow(row)] : [];
    });
    return { data: paginate(items, keys.length, page, pageSize) };
  }

  async mapCustomer(id: string, dto: MapNetSuiteCustomerDto) {
    const existing = await this.prisma.customer.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Customer not found');

    const netsuiteId = dto.netsuiteId.trim().toUpperCase();
    if (!NS_ID_RE.test(netsuiteId)) {
      throw new BadRequestException('NetSuite ID must be the numeric NetSuite internal ID');
    }
    // The NetSuite directory holds the client's NetSuite export; a mapping must not overwrite its names.
    await this.assertNetSuiteIdAvailable(netsuiteId, id);

    const updated = await this.prisma.customer.update({
      where: { id },
      data: {
        netsuiteId,
        netsuiteLastSyncAt: null,
        netsuiteLastResult: null,
        netsuiteSyncError: null,
      },
      select: this.customerSelect(),
    });
    return { data: this.mapRow(updated) };
  }

  async setAutoExport(id: string, dto: UpdateNetSuiteAutoExportDto) {
    const existing = await this.prisma.customer.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Customer not found');

    const updated = await this.prisma.customer.update({
      where: { id },
      data: { netsuiteAutoExport: Boolean(dto.autoExport) },
      select: this.customerSelect(),
    });
    return { data: this.mapRow(updated) };
  }

  /**
   * There is no NetSuite connection to create a customer in, and an ID made up here would not exist in NetSuite:
   * create the customer in NetSuite, then map its internal ID.
   */
  async createInNetSuite(id: string) {
    const existing = await this.prisma.customer.findFirst({
      where: { id, archivedAt: null },
      select: { netsuiteId: true },
    });
    if (!existing) throw new NotFoundException('Customer not found');
    if (existing.netsuiteId?.trim()) {
      throw new BadRequestException('Customer is already mapped to NetSuite');
    }
    throw new BadRequestException(
      'NetSuite is not connected: create the customer in NetSuite, then map its internal ID here',
    );
  }

  async unmap(id: string) {
    const existing = await this.prisma.customer.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Customer not found');

    const updated = await this.prisma.customer.update({
      where: { id },
      data: {
        netsuiteId: null,
        netsuiteLastSyncAt: null,
        netsuiteLastResult: null,
        netsuiteSyncError: null,
      },
      select: this.customerSelect(),
    });
    return { data: this.mapRow(updated) };
  }

  /**
   * There is no NetSuite API integration: the old "sync" only checked a local list and stamped SUCCESS/FAILED.
   * Changes nothing and says so (also called by the CRM dashboard's Sync button).
   */
  async syncNow(_ids?: string[]) {
    return {
      data: { connected: false, attempted: 0, synced: 0, failed: 0, lastSyncAt: null, message: NETSUITE_NOT_CONNECTED },
    };
  }

  /** `preview` counts the matches without writing, so the page can confirm the exact number first. */
  async autoMatchByName(preview = false) {
    const [unmatched, directory, usedIds] = await Promise.all([
      this.prisma.customer.findMany({
        where: {
          archivedAt: null,
          code: { not: PLACEHOLDER_CODE },
          OR: [{ netsuiteId: null }, { netsuiteId: '' }],
        },
        select: {
          id: true,
          name: true,
          legalEntityName: true,
          customerType: true,
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.$queryRaw<
        { netsuiteId: string; name: string; legalName: string | null }[]
      >`SELECT "netsuiteId", "name", "legalName" FROM "NetSuiteCustomerDirectory"`,
      this.prisma.customer.findMany({
        where: {
          archivedAt: null,
          netsuiteId: { not: null },
        },
        select: { netsuiteId: true },
      }),
    ]);

    const taken = new Set(
      usedIds
        .map((r) => (r.netsuiteId ?? '').trim().toUpperCase())
        .filter(Boolean),
    );

    const byName = new Map<string, { netsuiteId: string; name: string }[]>();
    for (const entry of directory) {
      const key = normalizeName(entry.name);
      const legalKey = entry.legalName ? normalizeName(entry.legalName) : '';
      const item = {
        netsuiteId: entry.netsuiteId.toUpperCase(),
        name: entry.name,
      };
      if (key) {
        const list = byName.get(key) ?? [];
        list.push(item);
        byName.set(key, list);
      }
      if (legalKey && legalKey !== key) {
        const list = byName.get(legalKey) ?? [];
        list.push(item);
        byName.set(legalKey, list);
      }
    }

    let matched = 0;
    for (const c of unmatched) {
      const keys = [
        normalizeName(c.name),
        c.legalEntityName ? normalizeName(c.legalEntityName) : '',
      ].filter(Boolean);

      let candidate: { netsuiteId: string; name: string } | undefined;
      for (const key of keys) {
        const options = (byName.get(key) ?? []).filter(
          (o) => !taken.has(o.netsuiteId),
        );
        if (options.length === 1) {
          candidate = options[0];
          break;
        }
      }
      if (!candidate) continue;

      if (!preview) await this.prisma.customer.update({
        where: { id: c.id },
        data: {
          netsuiteId: candidate.netsuiteId,
          netsuiteLastSyncAt: null,
          netsuiteLastResult: null,
          netsuiteSyncError: null,
        },
      });
      taken.add(candidate.netsuiteId);
      matched += 1;
    }

    return {
      data: {
        preview,
        matched,
        remaining: unmatched.length - matched,
      },
    };
  }
}
