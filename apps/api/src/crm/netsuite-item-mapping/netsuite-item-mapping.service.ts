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
  MapNetSuiteItemDto,
  NetSuiteItemMappingQueryDto,
  UpdateNetSuiteItemAutoSyncDto,
} from './dto/netsuite-item-mapping.dto';

type MatchStatus = 'MATCHED' | 'PENDING' | 'UNMATCHED' | 'FAILED';
type SyncStatus = 'SYNCED' | 'PENDING' | 'UNMATCHED' | 'FAILED';

// NetSuite internal IDs are numeric (item_catalog / Items918); NS-ITM-## is the older placeholder form.
const NS_ITEM_RE = /^(?:\d{1,10}|NS-ITM-[A-Z0-9-]+)$/i;

function notFailedResult(): Prisma.NetSuiteItemMappingWhereInput {
  return {
    OR: [{ lastResult: null }, { lastResult: { not: 'FAILED' } }],
  };
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The client's catalog lists many NetSuite items twice: Items_RD with the item code ("200-0001 ADVERSE WEATHER TRAINING")
 * and Items918 without it ("ADVERSE WEATHER TRAINING"). Both rows are client data and rightly share one NetSuite ID.
 */
export function sameItemIgnoringCode(a: string, b: string): boolean {
  const bare = (n: string) => n.trim().toUpperCase().replace(/^[A-Z0-9]+-\d+\s+/, '');
  return bare(a) === bare(b);
}

export const NETSUITE_NOT_CONNECTED =
  'NetSuite connection not set up yet: nothing was sent to NetSuite and no item was changed.';

const SORT_MAP: Record<string, string> = {
  name: 'name',
  code: 'code',
  category: 'category',
  lastSync: 'lastSyncAt',
  updatedAt: 'updatedAt',
  createdAt: 'createdAt',
};

@Injectable()
export class NetSuiteItemMappingService {
  constructor(private readonly prisma: PrismaService) {}

  private matchStatus(row: {
    netsuiteItemId: string | null;
    lastSyncAt: Date | null;
    lastResult: string | null;
  }): MatchStatus {
    if ((row.lastResult ?? '').toUpperCase() === 'FAILED') return 'FAILED';
    if (!row.netsuiteItemId?.trim()) return 'UNMATCHED';
    if (!row.lastSyncAt) return 'PENDING';
    return 'MATCHED';
  }

  private syncStatus(row: {
    netsuiteItemId: string | null;
    lastSyncAt: Date | null;
    lastResult: string | null;
  }): SyncStatus {
    const m = this.matchStatus(row);
    if (m === 'MATCHED') return 'SYNCED';
    if (m === 'FAILED') return 'FAILED';
    if (m === 'PENDING') return 'PENDING';
    return 'UNMATCHED';
  }

  private itemSelect() {
    return {
      id: true,
      code: true,
      name: true,
      category: true,
      netsuiteItemId: true,
      direction: true,
      directionDetail: true,
      health: true,
      autoSync: true,
      lastSyncAt: true,
      lastResult: true,
      syncError: true,
      owner: {
        select: { id: true, firstName: true, lastName: true, role: true },
      },
    } as const;
  }

  private mapRow(
    row: {
      id: string;
      code: string;
      name: string;
      category: string;
      netsuiteItemId: string | null;
      direction: string;
      directionDetail: string | null;
      health: string | null;
      autoSync: boolean;
      lastSyncAt: Date | null;
      lastResult: string | null;
      syncError: string | null;
      owner: {
        id: string;
        firstName: string | null;
        lastName: string | null;
        role: string;
      } | null;
    },
  ) {
    const match = this.matchStatus(row);
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      category: (row.category || 'SERVICE').toUpperCase(),
      netsuiteItemId: row.netsuiteItemId,
      match,
      direction: (row.direction || 'OUTBOUND').toUpperCase(),
      directionDetail: (row.directionDetail || '').toUpperCase() || null,
      health: row.health ? row.health.toUpperCase() : null,
      autoSync: row.autoSync,
      status: this.syncStatus(row),
      lastSyncAt: row.lastSyncAt,
      lastResult: row.lastResult,
      syncError: row.syncError,
      // No owner in the client data: null shows as "—", not an invented ADMIN.
      owner: row.owner
        ? {
            id: row.owner.id,
            name: `${(row.owner.firstName ?? '').charAt(0)}. ${(row.owner.lastName ?? '').trim()}`.toUpperCase().trim(),
          }
        : null,
    };
  }

  private where(query: NetSuiteItemMappingQueryDto): Prisma.NetSuiteItemMappingWhereInput {
    const and: Prisma.NetSuiteItemMappingWhereInput[] = [{ archivedAt: null }];
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { name: containsCi(q) },
          { code: containsCi(q) },
          { netsuiteItemId: containsCi(q) },
          { category: containsCi(q) },
        ],
      });
    }
    if (query.category?.trim()) {
      and.push({ category: query.category.trim().toUpperCase() });
    }
    if (query.health?.trim()) {
      and.push({ health: query.health.trim().toUpperCase() });
    }
    if (query.autoSync === 'true') and.push({ autoSync: true });
    if (query.autoSync === 'false') and.push({ autoSync: false });

    const status = (query.status ?? '').trim().toUpperCase();
    if (status === 'UNMATCHED') {
      and.push({ OR: [{ netsuiteItemId: null }, { netsuiteItemId: '' }] });
      and.push(notFailedResult());
    } else if (status === 'FAILED') {
      and.push({ lastResult: 'FAILED' });
    } else if (status === 'PENDING') {
      and.push({ netsuiteItemId: { not: null }, lastSyncAt: null });
      and.push(notFailedResult());
    } else if (status === 'MATCHED' || status === 'MAPPED' || status === 'SYNCED') {
      and.push({
        netsuiteItemId: { not: null },
        lastSyncAt: { not: null },
      });
      and.push(notFailedResult());
    }

    return { AND: and };
  }

  async kpi() {
    const base = { archivedAt: null } as const;
    const [mapped, pending, unmatched, errors, lastSync] =
      await this.prisma.$transaction([
        this.prisma.netSuiteItemMapping.count({
          where: {
            AND: [
              base,
              { netsuiteItemId: { not: null } },
              { lastSyncAt: { not: null } },
              notFailedResult(),
            ],
          },
        }),
        this.prisma.netSuiteItemMapping.count({
          where: {
            AND: [
              base,
              { netsuiteItemId: { not: null } },
              { lastSyncAt: null },
              notFailedResult(),
            ],
          },
        }),
        this.prisma.netSuiteItemMapping.count({
          where: {
            AND: [
              base,
              { OR: [{ netsuiteItemId: null }, { netsuiteItemId: '' }] },
              notFailedResult(),
            ],
          },
        }),
        this.prisma.netSuiteItemMapping.count({
          where: { ...base, lastResult: 'FAILED' },
        }),
        this.prisma.netSuiteItemMapping.findFirst({
          where: { ...base, lastSyncAt: { not: null } },
          orderBy: { lastSyncAt: 'desc' },
          select: { lastSyncAt: true },
        }),
      ]);

    return {
      data: {
        mapped,
        pending,
        unmatched,
        errors,
        lastSyncAt: lastSync?.lastSyncAt ?? null,
      },
    };
  }

  async list(query: NetSuiteItemMappingQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.netSuiteItemMapping.count({ where }),
      this.prisma.netSuiteItemMapping.findMany({
        where,
        skip,
        take,
        orderBy: orderByFrom(query.sort, query.direction, SORT_MAP, {
          name: 'asc',
        }),
        select: this.itemSelect(),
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

  async mapItem(id: string, dto: MapNetSuiteItemDto) {
    const existing = await this.prisma.netSuiteItemMapping.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Item not found');

    const netsuiteItemId = dto.netsuiteItemId.trim().toUpperCase();
    if (!NS_ITEM_RE.test(netsuiteItemId)) {
      throw new BadRequestException('NetSuite Item ID must be the numeric NetSuite internal ID');
    }

    const clash = (
      await this.prisma.netSuiteItemMapping.findMany({
        where: {
          archivedAt: null,
          netsuiteItemId: { equals: netsuiteItemId, mode: 'insensitive' },
          NOT: { id },
        },
        select: { code: true, name: true },
      })
    ).find((other) => !sameItemIgnoringCode(other.name, existing.name));
    if (clash) {
      throw new BadRequestException(
        `NetSuite Item already mapped to ${clash.code}`,
      );
    }

    // The NetSuite directory holds the client's Items918 export; a mapping must not overwrite its names.
    const updated = await this.prisma.netSuiteItemMapping.update({
      where: { id },
      data: {
        netsuiteItemId,
        lastSyncAt: null,
        lastResult: null,
        syncError: null,
      },
      select: this.itemSelect(),
    });
    return { data: this.mapRow(updated) };
  }

  async setAutoSync(id: string, dto: UpdateNetSuiteItemAutoSyncDto) {
    const existing = await this.prisma.netSuiteItemMapping.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Item not found');

    const updated = await this.prisma.netSuiteItemMapping.update({
      where: { id },
      data: { autoSync: Boolean(dto.autoSync) },
      select: this.itemSelect(),
    });
    return { data: this.mapRow(updated) };
  }

  async unmap(id: string) {
    const existing = await this.prisma.netSuiteItemMapping.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Item not found');

    const updated = await this.prisma.netSuiteItemMapping.update({
      where: { id },
      data: {
        netsuiteItemId: null,
        lastSyncAt: null,
        lastResult: null,
        syncError: null,
        health: null,
        directionDetail: null,
      },
      select: this.itemSelect(),
    });
    return { data: this.mapRow(updated) };
  }

  /** No NetSuite connection: an item ID made up here would not exist in NetSuite. Create it there, then map it. */
  async createInNetSuite(id: string) {
    const existing = await this.prisma.netSuiteItemMapping.findFirst({
      where: { id, archivedAt: null },
      select: { netsuiteItemId: true },
    });
    if (!existing) throw new NotFoundException('Item not found');
    if (existing.netsuiteItemId?.trim()) {
      throw new BadRequestException('Item is already mapped to NetSuite');
    }
    throw new BadRequestException(
      'NetSuite is not connected: create the item in NetSuite, then map its internal ID here',
    );
  }

  /**
   * There is no NetSuite API integration: the old "sync" only checked a local list, stamped SYNCED and rewrote pricing
   * rules. Changes nothing and says so.
   */
  async syncNow(_ids?: string[]) {
    return {
      data: { connected: false, attempted: 0, synced: 0, failed: 0, lastSyncAt: null, message: NETSUITE_NOT_CONNECTED },
    };
  }

  /** `preview` counts the matches without writing, so the page can confirm the exact number first. */
  async autoMatchByName(preview = false) {
    const [unmatched, directory, used] = await Promise.all([
      this.prisma.netSuiteItemMapping.findMany({
        where: {
          archivedAt: null,
          OR: [{ netsuiteItemId: null }, { netsuiteItemId: '' }],
        },
        select: { id: true, name: true, category: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.$queryRaw<
        { netsuiteItemId: string; name: string; category: string }[]
      >`SELECT "netsuiteItemId", "name", "category" FROM "NetSuiteItemDirectory"`,
      this.prisma.netSuiteItemMapping.findMany({
        where: { archivedAt: null, netsuiteItemId: { not: null } },
        select: { netsuiteItemId: true },
      }),
    ]);

    const taken = new Set(
      used
        .map((r) => (r.netsuiteItemId ?? '').trim().toUpperCase())
        .filter(Boolean),
    );

    const byName = new Map<string, { netsuiteItemId: string }[]>();
    for (const entry of directory) {
      const key = normalizeName(entry.name);
      if (!key) continue;
      const list = byName.get(key) ?? [];
      list.push({ netsuiteItemId: entry.netsuiteItemId.toUpperCase() });
      byName.set(key, list);
    }

    let matched = 0;
    for (const item of unmatched) {
      const options = (byName.get(normalizeName(item.name)) ?? []).filter(
        (o) => !taken.has(o.netsuiteItemId),
      );
      if (options.length !== 1) continue;
      const pick = options[0]!;
      if (!preview) await this.prisma.netSuiteItemMapping.update({
        where: { id: item.id },
        data: {
          netsuiteItemId: pick.netsuiteItemId,
          lastSyncAt: null,
          lastResult: null,
          syncError: null,
        },
      });
      taken.add(pick.netsuiteItemId);
      matched += 1;
    }

    return {
      data: { preview, matched, remaining: unmatched.length - matched },
    };
  }
}
