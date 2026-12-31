import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { companyKey } from '../common/company-name';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { MapNetSuiteCustomerDto } from './dto/netsuite-customer-mapping.dto';

// NetSuite internal IDs are numeric (the handoff's 290 are 2–5 digits); NS-####### is the older placeholder form.
const NS_ID_RE = /^(?:\d{1,10}|NS-\d{7})$/i;

/** "Unassigned customer" holds work orders with no customer; it is not a company to map to NetSuite. */
export const PLACEHOLDER_CODE = 'UNASSIGNED';

export const HAS_NETSUITE_ID: Prisma.CustomerWhereInput = { netsuiteId: { not: null }, NOT: { netsuiteId: '' } };

/** The NetSuite ID of a customer: set, change, take off, or match by name. The Customers list and page show it. */
@Injectable()
export class NetSuiteCustomerMappingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
  ) {}

  /** Sets or takes off the number, and writes it down in the customer's history. */
  private set(customer: { id: string; netsuiteId: string | null }, netsuiteId: string | null, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.customer.update({
        where: { id: customer.id },
        data: { netsuiteId, netsuiteLastSyncAt: null, netsuiteLastResult: null, netsuiteSyncError: null },
        select: { id: true, netsuiteId: true },
      });
      if (customer.netsuiteId !== netsuiteId)
        await this.events.record(tx, { type: 'CUSTOMER', id: customer.id, action: 'CUSTOMER_CHANGED', old: { netsuiteId: customer.netsuiteId }, new: { netsuiteId }, user });
      return updated;
    });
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

  async mapCustomer(id: string, dto: MapNetSuiteCustomerDto, user: AuthUser) {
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

    return { data: await this.set(existing, netsuiteId, user) };
  }

  async unmap(id: string, user: AuthUser) {
    const existing = await this.prisma.customer.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Customer not found');

    return { data: await this.set(existing, null, user) };
  }

  /** `preview` counts the matches without writing, so the page can confirm the exact number first. */
  async autoMatchByName(preview: boolean, user: AuthUser) {
    const [unmatched, directory, usedIds] = await Promise.all([
      this.prisma.customer.findMany({
        where: {
          archivedAt: null,
          code: { not: PLACEHOLDER_CODE },
          OR: [{ netsuiteId: null }, { netsuiteId: '' }],
        },
        select: {
          id: true,
          netsuiteId: true,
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
      const key = companyKey(entry.name);
      const legalKey = entry.legalName ? companyKey(entry.legalName) : '';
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
        companyKey(c.name),
        c.legalEntityName ? companyKey(c.legalEntityName) : '',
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

      if (!preview) await this.set(c, candidate.netsuiteId, user);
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
