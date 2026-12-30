import { Prisma } from '@prisma/client';
import { truckNames } from '../../crm/work-orders/job-trucks';
import type { PrismaService } from '../../prisma/prisma.service';
import { customerIdsByName, employeeIdsByName } from './record-links';

/** The pages of what a record names. For records that have names and numbers only: one that fits no record, or two, has no page. */
export type RecordPages = {
  job: string | null;
  customer: string | null;
  /** The customer of the job, when the name on the record finds no customer by itself. */
  jobCustomer: { name: string; href: string } | null;
  /** A site of that customer; another customer's site with the same name is not it. */
  site: string | null;
  /** By the number as given: a truck's page, or the asset's. */
  assets: Record<string, string>;
  /** By the name as given. */
  people: Record<string, string>;
};

/** An old truck number is not in the truck list any more and opens its asset page, as on the job's page. */
async function assetPages(prisma: PrismaService, codes: string[]) {
  if (!codes.length) return {};
  const [{ names, isOld }, listed] = await Promise.all([
    truckNames(prisma),
    prisma.$queryRaw<Array<{ code: string }>>`SELECT DISTINCT "assetCode" AS code FROM "FleetAssetProfile" WHERE "assetCode" IN (${Prisma.join(codes)})`,
  ]);
  const known = new Set(listed.map((row) => row.code));
  return Object.fromEntries(
    codes.flatMap((code) => {
      const page = names.has(code) && !isOld(code) ? 'trucks' : known.has(code) ? 'assets' : null;
      return page ? [[code, `/fleet/${page}/${encodeURIComponent(code)}`]] : [];
    }),
  );
}

export async function recordPages(
  prisma: PrismaService,
  named: { job?: string | null; customer?: string | null; site?: string | null; assets?: Array<string | null | undefined>; people?: Array<string | null | undefined> },
): Promise<RecordPages> {
  const people = (named.people ?? []).filter((name): name is string => Boolean(name?.trim()));
  const [job, customers, employees, assets] = await Promise.all([
    named.job && named.job !== '—'
      ? prisma.workOrder.findFirst({ where: { code: named.job, archivedAt: null }, select: { id: true, customer: { select: { id: true, name: true } } } })
      : null,
    customerIdsByName(prisma, [named.customer]),
    employeeIdsByName(prisma, people),
    assetPages(prisma, (named.assets ?? []).filter((code): code is string => Boolean(code && code !== '—'))),
  ]);
  const customer = customers.get((named.customer ?? '').trim().toLowerCase());
  const sites = customer && named.site?.trim()
    ? await prisma.location.findMany({ where: { archivedAt: null, customerId: customer, name: { equals: named.site.trim(), mode: 'insensitive' } }, select: { id: true }, take: 2 })
    : [];
  return {
    job: job ? `/operations/work-orders/${job.id}` : null,
    customer: customer ? `/crm/accounts/${customer}` : null,
    jobCustomer: !customer && job?.customer ? { name: job.customer.name, href: `/crm/accounts/${job.customer.id}` } : null,
    site: sites.length === 1 ? `/crm/locations/${sites[0].id}` : null,
    assets,
    people: Object.fromEntries(
      people.flatMap((name) => {
        const id = employees.get(name.trim().toLowerCase());
        return id ? [[name, `/hr/employees/${id}`]] : [];
      }),
    ),
  };
}
