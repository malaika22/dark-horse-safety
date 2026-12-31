import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { assertCanArchive, isClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
} from '../../common/services/export.service';
import { RecordEventsService } from '../../common/services/record-events.service';
import { UploadsService } from '../../common/services/uploads.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { PrismaService } from '../../prisma/prisma.service';
import { billedByJob } from '../common/job-billing';
import { openWorkOrderWhere, REAL_WORK_ORDER } from '../common/open-jobs.util';
import { SalesActivitiesService } from '../sales-activities/sales-activities.service';
import { WorkOrdersService } from '../work-orders/work-orders.service';
import { countForms } from '../../forms/forms.service';
import { siteClockIn } from '../../mobile/site-radius';
import { countChoices } from '../../common/utils/list-choices.util';
import { yardDayEnd, yardDayRangeWhere, yardTodayYmd } from '../../common/utils/yard-time.util';
import {
  CreateLocationDto,
  LocationListQueryDto,
  UpdateLocationDto,
} from './dto/location.dto';

/** GPS is set when the site has coordinates. The stored gpsStatus word goes stale, so nothing reads it. */
const GPS_MISSING: Prisma.LocationWhereInput = { OR: [{ latitude: null }, { longitude: null }] };
const GPS_SET: Prisma.LocationWhereInput = { latitude: { not: null }, longitude: { not: null } };
/** The work orders a site's list counts: also the client's, no test rows. */
const JOBS: Prisma.WorkOrderWhereInput = { AND: [REAL_WORK_ORDER, { archivedAt: null }] };
const NO_STATE = 'none';

const LINKS = {
  customer: { select: { id: true, name: true, code: true, clockInRadius: true } },
  siteContactRef: { select: { id: true, fullName: true, mobile: true, officePhone: true, email: true, archivedAt: true } },
} satisfies Prisma.LocationInclude;

/** What the site's history says about it: names, no ids. */
const facts = (site: Prisma.LocationGetPayload<{ include: typeof LINKS }>) => ({
  name: site.name,
  customer: site.customer.name,
  city: site.city,
  county: site.county,
  state: site.state,
  latitude: site.latitude,
  longitude: site.longitude,
  siteContact: site.siteContactRef?.fullName ?? site.siteContact,
  accessNotes: site.accessNotes,
  clockInRadius: site.geofenceRadius,
  gpsRequired: site.gpsRequired,
  emsNumber: site.emsEmergency,
  fireNumber: site.fireEmergency,
  fireOffice: site.fireNonEmergency,
  policeNumber: site.policeEmergency,
  policeOffice: site.policeNonEmergency,
  ambulance: site.ambulance,
  hospital: site.nearestHospital,
  hospitalPhone: site.hospitalPhone,
  hospitalAddress: site.hospitalAddress,
  hospitalDriveTime: site.hospitalDriveTime,
  musterPoint: site.musterPoint,
  siteType: site.siteType,
  apiNumber: site.apiNumber,
  wellPadNumber: site.wellPadNumber,
  status: site.status,
  photos: Array.isArray(site.sitePhotos) ? site.sitePhotos.length : 0,
  evacuationMap: Boolean(site.evacuationMapUrl),
});

type ClientSiteRow = { location_name?: string | null; customer_name?: string | null; last_job_date?: string | null };

const siteSlug = (value: string) => createHash('sha1').update(value.toLowerCase()).digest('hex').slice(0, 12);

/**
 * The client's last job date (YYYY-MM-DD) per location code, from the locations seed (HandoffRecord "location", in
 * seed order). Codes as the handoff loader made them: LOC-<name key>, or LOC-<name key>|<customer> for a site the
 * people-places step split off another customer's site (`splitCodes`, the ones that exist).
 */
export function clientLastJobByCode(rows: ClientSiteRow[], splitCodes: Set<string>) {
  const out = new Map<string, string>();
  for (const row of rows) {
    const codes = siteCodes(row);
    const day = /^\d{4}-\d{2}-\d{2}/.exec(String(row.last_job_date ?? ''))?.[0];
    if (!codes || !day) continue;
    const code = splitCodes.has(codes.split) ? codes.split : codes.code;
    if (!out.has(code) || out.get(code)! < day) out.set(code, day);
  }
  return out;
}

/** A seed row's site code (load-handoff.cjs locKey) and the code it gets if split off (v8-steps/people-places.cjs). */
export function siteCodes(row: ClientSiteRow) {
  const compact = String(row.location_name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!compact) return null;
  const key = /^rig\d+$/.test(compact) ? `${compact}|${String(row.customer_name ?? '').toLowerCase()}` : compact;
  return { code: `LOC-${siteSlug(key)}`, split: `LOC-${siteSlug(`${key}|${String(row.customer_name ?? '').trim().toLowerCase()}`)}` };
}

const SORT_MAP: Record<string, string> = {
  name: 'name',
  code: 'code',
  createdAt: 'createdAt',
  status: 'status',
};

@Injectable()
export class LocationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly uploads: UploadsService,
    private readonly events: RecordEventsService,
    private readonly workOrders: WorkOrdersService,
    private readonly sales: SalesActivitiesService,
  ) {}

  /** Persist any base64 payloads to disk; DB keeps URL metadata only. */
  private async persistSitePhotos(
    locationId: string,
    raw: unknown,
  ): Promise<Prisma.InputJsonValue> {
    if (!Array.isArray(raw)) return [];
    const out: Array<Record<string, unknown>> = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const p = item as Record<string, unknown>;
      let url = typeof p.url === 'string' ? p.url : undefined;
      let storagePath =
        typeof p.storagePath === 'string' ? p.storagePath : undefined;
      const contentBase64 =
        typeof p.contentBase64 === 'string' ? p.contentBase64 : undefined;

      if (contentBase64 && (!url || contentBase64.startsWith('data:'))) {
        const saved = await this.uploads.saveBase64({
          folder: `locations/${locationId}/photos`,
          fileName: String(p.name || p.label || 'photo.jpg'),
          contentBase64,
        });
        url = saved.url;
        storagePath = saved.storagePath;
      }

      if (!url) continue;
      out.push({
        id: String(p.id ?? randomUUID()),
        label: String(p.label ?? 'Landmark').trim() || 'Landmark',
        name: typeof p.name === 'string' ? p.name : undefined,
        url,
        storagePath,
      });
    }
    return out as Prisma.InputJsonValue;
  }

  private async persistEvacuationMap(
    locationId: string,
    value?: string | null,
  ): Promise<string | null | undefined> {
    if (value === undefined) return undefined;
    if (value === null || !value.trim()) return null;
    const trimmed = value.trim();
    if (trimmed.startsWith('/uploads/') || /^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    if (trimmed.startsWith('data:') || trimmed.length > 400) {
      const saved = await this.uploads.saveBase64({
        folder: `locations/${locationId}`,
        fileName: 'evacuation-map.jpg',
        contentBase64: trimmed,
      });
      return saved.url;
    }
    return trimmed;
  }

  private where(query: LocationListQueryDto): Prisma.LocationWhereInput {
    const and: Prisma.LocationWhereInput[] = [];
    if (!query.includeArchived) and.push({ archivedAt: null });
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.county) and.push({ county: { equals: query.county, mode: 'insensitive' } });
    if (query.state) and.push(query.state === NO_STATE ? { OR: [{ state: null }, { state: '' }] } : { state: { equals: query.state, mode: 'insensitive' } });
    if (query.workOrders) and.push({ workOrders: query.workOrders === 'any' ? { some: JOBS } : { none: JOBS } });
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    if (query.gpsRequired !== undefined)
      and.push({ gpsRequired: query.gpsRequired });
    if (query.gps) and.push(query.gps === 'missing' ? GPS_MISSING : GPS_SET);
    if (query.hasOpenJobs === 'yes') and.push({ workOrders: { some: openWorkOrderWhere() } });
    if (query.lastVisitedFrom || query.lastVisitedTo) {
      // Last visit = latest past job day of a real work order (see lastVisits), on yard days: one in range, none after.
      const today = yardTodayYmd();
      const to = query.lastVisitedTo && query.lastVisitedTo.slice(0, 10) < today ? query.lastVisitedTo.slice(0, 10) : today;
      const from = query.lastVisitedFrom?.slice(0, 10) ?? '1900-01-01';
      const visit = (a: string, b: string): Prisma.WorkOrderWhereInput => ({
        AND: [REAL_WORK_ORDER, { archivedAt: null }, yardDayRangeWhere('serviceDate', a, b)],
      });
      and.push({ workOrders: { some: visit(from, to) } });
      if (to < today) {
        const dayAfter = new Date(Date.parse(`${to}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
        and.push({ workOrders: { none: visit(dayAfter, today) } });
      }
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { name: containsCi(q) },
          { code: containsCi(q) },
          { wellPadNumber: containsCi(q) },
          { apiNumber: containsCi(q) },
          { county: containsCi(q) },
          { city: containsCi(q) },
          { customer: { name: containsCi(q) } },
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  private listOrderBy(
    sort?: string,
    direction?: 'asc' | 'desc',
  ): Prisma.LocationOrderByWithRelationInput[] {
    const dir = direction === 'asc' ? 'asc' : 'desc';
    if (sort === 'customer') return [{ customer: { name: dir } }, { name: dir }, { id: 'asc' }];
    if (sort === 'county') return [{ county: { sort: dir, nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }];
    return orderByFrom(sort, direction, SORT_MAP, {
      createdAt: 'desc',
    }) as Prisma.LocationOrderByWithRelationInput[];
  }

  /** One page of ids by last visit, the day the list shows: of a work order, else the client's own last job date. Never visited comes last. */
  private async idsByLastVisit(where: Prisma.LocationWhereInput, direction: 'asc' | 'desc' | undefined, skip: number, take: number) {
    // shortcut: reads every matching site (3,937 today) to sort; store the date on Location if that gets slow.
    const [sites, clientJobs] = await Promise.all([
      this.prisma.location.findMany({ where, select: { id: true, code: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
      this.clientLastJobs(),
    ]);
    const visits = await this.lastVisits(sites.map((site) => site.id));
    const day = ({ id, code }: (typeof sites)[number]) => visits.get(id)?.toISOString().slice(0, 10) ?? clientJobs.get(code) ?? '';
    const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return sites
      .map((site) => ({ id: site.id, day: day(site) }))
      .sort((a, b) => (!a.day || !b.day ? Number(!a.day) - Number(!b.day) : direction === 'asc' ? order(a.day, b.day) : order(b.day, a.day)))
      .slice(skip, skip + take)
      .map((site) => site.id);
  }

  async list(query: LocationListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const byVisit = query.sort === 'lastVisited' ? await this.idsByLastVisit(where, query.direction, skip, take) : null;
    const [total, found] = await this.prisma.$transaction([
      this.prisma.location.count({ where }),
      this.prisma.location.findMany({
        where: byVisit ? { id: { in: byVisit } } : where,
        ...(byVisit ? {} : { skip, take }),
        orderBy: this.listOrderBy(query.sort, query.direction),
        include: { customer: LINKS.customer, _count: { select: { workOrders: { where: JOBS } } } },
      }),
    ]);
    const items = byVisit ? byVisit.flatMap((id) => found.filter((site) => site.id === id)) : found;
    const [visits, clientJobs] = await Promise.all([this.lastVisits(items.map((loc) => loc.id)), this.clientLastJobs()]);
    return {
      data: paginate(
        items.map(({ _count, ...loc }) => ({
          ...loc,
          jobs: _count.workOrders,
          imported: isClientRecord('SITE', loc),
          lastVisitedAt: visits.get(loc.id) ?? null,
          clientLastJobDate: clientJobs.get(loc.code) ?? null,
        })),
        total,
        page,
        pageSize,
      ),
    };
  }

  private clientJobs?: Promise<Map<string, string>>;

  /**
   * The client's last job dates (seed last_job_date, from JSAs / permits as well as work orders), read once per process:
   * the seed rows don't change after the startup load. 639 sites have them but no work order.
   */
  private clientLastJobs() {
    this.clientJobs ??= (async () => {
      const records = await this.prisma.handoffRecord.findMany({ where: { dataset: 'location' }, select: { recordKey: true, payload: true } });
      const rows = records.sort((a, b) => Number(a.recordKey) - Number(b.recordKey)).map((r) => r.payload as ClientSiteRow);
      // Which rows' sites were split off another customer's site: their split codes that exist.
      const candidates = new Set(rows.map((row) => siteCodes(row)?.split).filter((c): c is string => Boolean(c)));
      const existing = await this.prisma.location.findMany({ where: { code: { in: [...candidates] } }, select: { code: true } });
      return clientLastJobByCode(rows, new Set(existing.map((l) => l.code)));
    })().catch((err) => {
      this.clientJobs = undefined;
      throw err;
    });
    return this.clientJobs;
  }

  /** Latest past job date per location, from every work order (open or closed). */
  private async lastVisits(ids: string[]) {
    if (!ids.length) return new Map<string, Date>();
    const rows = await this.prisma.workOrder.groupBy({
      by: ['locationId'],
      // Real work orders only (no test rows or sales fragments), as on the site's Work orders tab.
      where: { AND: [REAL_WORK_ORDER, { locationId: { in: ids }, archivedAt: null, serviceDate: { lte: yardDayEnd(yardTodayYmd()) } }] },
      _max: { serviceDate: true },
    });
    return new Map(rows.filter((row) => row.locationId && row._max.serviceDate).map((row) => [row.locationId as string, row._max.serviceDate as Date]));
  }

  /** The figures and the filter choices of the list. Every number is the number of sites that choice gives. */
  async filters(query: LocationListQueryDto) {
    const { customerId, state, county, gps, workOrders, ...rest } = query;
    const [sites, worked] = await Promise.all([
      this.prisma.location.findMany({
        where: this.where(rest),
        select: { id: true, state: true, county: true, latitude: true, longitude: true, customer: { select: { id: true, name: true } } },
      }),
      this.prisma.workOrder.groupBy({ by: ['locationId'], where: { AND: [JOBS, { locationId: { not: null } }] } }),
    ]);
    const withJobs = new Set(worked.map((row) => row.locationId));
    const one = (value: string | null | undefined, label = value ?? '') => (value ? [{ value, label }] : []);
    return {
      data: countChoices(sites, { customerId, state, county, gps, workOrders }, {
        customerId: (site) => one(site.customer.id, site.customer.name),
        state: (site) => one(site.state || NO_STATE),
        county: (site) => one(site.county),
        gps: (site) => one(site.latitude == null || site.longitude == null ? 'missing' : 'set'),
        workOrders: (site) => one(withJobs.has(site.id) ? 'any' : 'none'),
      }, ['gps', 'workOrders']),
    };
  }

  /** Pins for the list's search and filters (every page), so the map and the list show the same sites. */
  async mapPins(query: LocationListQueryDto = {}) {
    const pins = await this.prisma.location.findMany({
      where: this.where(query),
      select: {
        id: true,
        name: true,
        latitude: true,
        longitude: true,
        status: true,
        customer: { select: { id: true, name: true } },
        _count: { select: { workOrders: { where: JOBS } } },
      },
      take: 5000,
    });
    return { data: pins.map(({ _count, ...pin }) => ({ ...pin, jobs: _count.workOrders })) };
  }

  /** The record itself: the edit form. */
  async getById(id: string) {
    return { data: await this.find(this.prisma, id) };
  }

  private async find(db: Pick<PrismaService, 'location'> | Prisma.TransactionClient, id: string) {
    const site = await db.location.findUnique({ where: { id }, include: LINKS });
    if (!site) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Location not found' });
    return site;
  }

  /** The site page's header and Overview, and how much each of its other tabs holds. */
  async overview(id: string) {
    const site = await this.find(this.prisma, id);
    const here: Prisma.WorkOrderWhereInput = { AND: [JOBS, { locationId: id }] };
    const live = { customerId: site.customerId, archivedAt: null };
    const flagsFrom = new Date(Date.now() - 30 * 864e5);
    const [
      latest, own, openJobs, nextJob, visits, clientJobs, forms, quotes, customerQuotes, activities, rules, clockIn, gpsFlags, history, neighbors,
    ] = await Promise.all([
      this.workOrders.list({ locationId: id, pageSize: 5, sort: 'serviceDate', direction: 'desc' }),
      this.prisma.workOrder.findMany({ where: here, select: { id: true } }),
      this.prisma.workOrder.count({ where: openWorkOrderWhere({ locationId: id }) }),
      this.prisma.workOrder.findFirst({
        where: openWorkOrderWhere({ locationId: id, serviceDate: { gt: yardDayEnd(yardTodayYmd()) } }),
        orderBy: [{ serviceDate: 'asc' }, { id: 'asc' }],
        select: { id: true, code: true, serviceDate: true },
      }),
      this.lastVisits([id]),
      this.clientLastJobs(),
      countForms(this.prisma, { locationId: id }),
      // The same rows as the Quotes tab's list.
      this.prisma.quote.count({ where: { archivedAt: null, workOrders: { some: { locationId: id, archivedAt: null } } } }),
      this.prisma.quote.count({ where: live }),
      this.sales.list({ locationId: id, pageSize: 3, sort: 'activityAt', direction: 'desc' }),
      this.prisma.routeRule.count({ where: { ...live, OR: [{ locationId: id }, { locationId: null }] } }),
      siteClockIn(this.prisma, site),
      this.prisma.gpsFlag.findMany({ where: { locationId: id, flaggedAt: { gte: flagsFrom } }, orderBy: { flaggedAt: 'desc' }, select: { id: true, flaggedAt: true, flagType: true } }),
      this.prisma.recordEvent.count({ where: { recordType: 'LOCATION', recordId: id } }),
      this.neighbors(id, site.customer.name, site.name),
    ]);
    const billed = [...(await billedByJob(this.prisma, own.map((job) => job.id))).values()];
    return {
      data: {
        ...site,
        imported: isClientRecord('SITE', site),
        counts: { jobs: latest.data.total, openJobs, forms, quotes, customerQuotes, activities: activities.data.total, rules, history },
        billed: { total: Math.round(billed.reduce((sum, amount) => sum + amount, 0) * 100) / 100, jobs: billed.length },
        lastVisitedAt: visits.get(id) ?? null,
        clientLastJobDate: clientJobs.get(site.code) ?? null,
        nextJob,
        latestJobs: latest.data.items,
        latestActivities: activities.data.items,
        clockIn,
        /** Of the last 30 days. */
        gpsFlags,
        neighbors,
      },
    };
  }

  /**
   * Previous / next live site in the list's default order (customer name, site name, id) and this one's place, for
   * the detail pager.
   */
  private async neighbors(id: string, customerName: string, name: string) {
    const live = { archivedAt: null };
    const before: Prisma.LocationWhereInput = {
      ...live,
      OR: [
        { customer: { name: { lt: customerName } } },
        { customer: { name: customerName }, name: { lt: name } },
        { customer: { name: customerName }, name, id: { lt: id } },
      ],
    };
    const after: Prisma.LocationWhereInput = {
      ...live,
      OR: [
        { customer: { name: { gt: customerName } } },
        { customer: { name: customerName }, name: { gt: name } },
        { customer: { name: customerName }, name, id: { gt: id } },
      ],
    };
    const [prev, next, position, total] = await Promise.all([
      this.prisma.location.findFirst({
        where: before,
        orderBy: [{ customer: { name: 'desc' } }, { name: 'desc' }, { id: 'desc' }],
        select: { id: true },
      }),
      this.prisma.location.findFirst({
        where: after,
        orderBy: [{ customer: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }),
      this.prisma.location.count({ where: before }),
      this.prisma.location.count({ where: live }),
    ]);
    return { prevId: prev?.id ?? null, nextId: next?.id ?? null, position: position + 1, total };
  }

  async create(dto: CreateLocationDto, user: AuthUser) {
    const code = await this.codes.next('location');
    const id = randomUUID();
    const sitePhotos =
      dto.sitePhotos !== undefined
        ? await this.persistSitePhotos(id, dto.sitePhotos)
        : undefined;
    const evacuationMapUrl =
      dto.evacuationMapUrl !== undefined
        ? await this.persistEvacuationMap(id, dto.evacuationMapUrl)
        : undefined;

    const site = await this.prisma.$transaction(async (tx) => {
      await tx.location.create({
        data: {
          id,
          code,
          name: dto.name,
          wellPadNumber: dto.wellPadNumber,
          apiNumber: dto.apiNumber,
          county: dto.county,
          state: dto.state,
          latitude: dto.latitude,
          longitude: dto.longitude,
          siteType: dto.siteType,
          status:
            parseCrmRecordStatus(dto.status) ?? CrmRecordStatus.ACTIVE,
          accessNotes: dto.accessNotes,
          siteContact: dto.siteContact,
          siteContactId: dto.siteContactId,
          geofenceRadius: dto.geofenceRadius,
          geofenceOverride: dto.geofenceOverride ?? false,
          gpsRequired: dto.gpsRequired ?? false,
          nearestHospital: dto.nearestHospital,
          hospitalPhone: dto.hospitalPhone,
          hospitalAddress: dto.hospitalAddress,
          hospitalDriveTime: dto.hospitalDriveTime,
          fireEmergency: dto.fireEmergency,
          fireNonEmergency: dto.fireNonEmergency,
          policeEmergency: dto.policeEmergency,
          policeNonEmergency: dto.policeNonEmergency,
          ambulance: dto.ambulance,
          emsEmergency: dto.emsEmergency,
          musterPoint: dto.musterPoint,
          city: dto.city,
          customerId: dto.customerId,
          sitePhotos,
          evacuationMapUrl,
        },
      });
      await this.events.record(tx, { type: 'LOCATION', id, action: 'SITE_ADDED', user });
      return this.find(tx, id);
    });
    return { data: site };
  }

  async update(id: string, dto: UpdateLocationDto, user: AuthUser) {
    await this.find(this.prisma, id);

    const sitePhotos =
      dto.sitePhotos !== undefined
        ? await this.persistSitePhotos(id, dto.sitePhotos)
        : undefined;
    const evacuationMapUrl =
      dto.evacuationMapUrl !== undefined
        ? await this.persistEvacuationMap(id, dto.evacuationMapUrl)
        : undefined;

    return this.change(id, 'SITE_CHANGED', user, async (tx, site) => {
      await tx.location.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.wellPadNumber !== undefined
            ? { wellPadNumber: dto.wellPadNumber }
            : {}),
          ...(dto.apiNumber !== undefined ? { apiNumber: dto.apiNumber } : {}),
          ...(dto.county !== undefined ? { county: dto.county } : {}),
          ...(dto.state !== undefined ? { state: dto.state } : {}),
          ...(dto.latitude !== undefined ? { latitude: dto.latitude } : {}),
          ...(dto.longitude !== undefined ? { longitude: dto.longitude } : {}),
          ...(dto.siteType !== undefined ? { siteType: dto.siteType } : {}),
          ...(dto.status !== undefined
            ? {
                status:
                  parseCrmRecordStatus(dto.status) ?? CrmRecordStatus.ACTIVE,
              }
            : {}),
          ...(dto.accessNotes !== undefined
            ? { accessNotes: dto.accessNotes }
            : {}),
          ...(dto.siteContact !== undefined
            ? { siteContact: dto.siteContact }
            : {}),
          ...(dto.siteContactId !== undefined
            ? { siteContactId: dto.siteContactId }
            : {}),
          ...(dto.geofenceRadius !== undefined
            ? { geofenceRadius: dto.geofenceRadius }
            : {}),
          ...(dto.geofenceOverride !== undefined
            ? { geofenceOverride: dto.geofenceOverride }
            : {}),
          ...(dto.gpsRequired !== undefined
            ? { gpsRequired: dto.gpsRequired }
            : {}),
          ...(dto.nearestHospital !== undefined
            ? { nearestHospital: dto.nearestHospital }
            : {}),
          ...(dto.hospitalPhone !== undefined
            ? { hospitalPhone: dto.hospitalPhone }
            : {}),
          ...(dto.hospitalAddress !== undefined
            ? { hospitalAddress: dto.hospitalAddress }
            : {}),
          ...(dto.hospitalDriveTime !== undefined
            ? { hospitalDriveTime: dto.hospitalDriveTime }
            : {}),
          ...(dto.fireEmergency !== undefined
            ? { fireEmergency: dto.fireEmergency }
            : {}),
          ...(dto.fireNonEmergency !== undefined
            ? { fireNonEmergency: dto.fireNonEmergency }
            : {}),
          ...(dto.policeEmergency !== undefined
            ? { policeEmergency: dto.policeEmergency }
            : {}),
          ...(dto.policeNonEmergency !== undefined
            ? { policeNonEmergency: dto.policeNonEmergency }
            : {}),
          ...(dto.ambulance !== undefined ? { ambulance: dto.ambulance } : {}),
          ...(dto.emsEmergency !== undefined ? { emsEmergency: dto.emsEmergency } : {}),
          ...(dto.musterPoint !== undefined
            ? { musterPoint: dto.musterPoint }
            : {}),
          ...(sitePhotos !== undefined ? { sitePhotos } : {}),
          ...(evacuationMapUrl !== undefined ? { evacuationMapUrl } : {}),
          ...(dto.city !== undefined ? { city: dto.city } : {}),
          ...(dto.customerId !== undefined
            ? { customerId: dto.customerId }
            : {}),
        },
      });
    });
  }

  /** Makes a change to one site and writes it down, both or neither. */
  private async change(id: string, action: string, user: AuthUser, write: (tx: Prisma.TransactionClient, before: Prisma.LocationGetPayload<{ include: typeof LINKS }>) => Promise<unknown>) {
    const data = await this.prisma.$transaction(async (tx) => {
      const before = await this.find(tx, id);
      await write(tx, before);
      const after = await this.find(tx, id);
      if (after.status === CrmRecordStatus.ARCHIVED && before.status !== after.status) assertCanArchive('SITE', [before]);
      const [old, now] = [facts(before), facts(after)];
      if (JSON.stringify(old) !== JSON.stringify(now)) await this.events.record(tx, { type: 'LOCATION', id, action, old, new: now, user });
      return after;
    });
    return { data };
  }

  archive(id: string, user: AuthUser) {
    return this.change(id, 'SITE_ARCHIVED', user, (tx) =>
      tx.location.update({ where: { id }, data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED } }),
    );
  }

  async bulkArchive(ids: string[], user: AuthUser) {
    const found = await this.prisma.location.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } });
    assertCanArchive('SITE', found);
    for (const { id } of found) await this.archive(id, user);
    return { data: { updated: found.length } };
  }

  async exportCsv(
    query: LocationListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.LocationWhereInput = ids?.length
      ? { id: { in: ids } }
      : this.where(query);
    const rows = await this.prisma.location.findMany({
      where,
      orderBy: { name: 'asc' },
      take: 5000,
      include: {
        customer: LINKS.customer,
        // Location.openJobs is a stale column; count the work orders like the list does.
        _count: { select: { workOrders: { where: JOBS } } },
      },
    });
    type Row = (typeof rows)[number];
    const columns = [
      { key: 'code', header: 'Code', value: (r: Row) => r.code },
      { key: 'name', header: 'Name', value: (r: Row) => r.name },
      {
        key: 'customer',
        header: 'Customer',
        value: (r: Row) => r.customer?.name,
      },
      {
        key: 'wellPad',
        header: 'Well/Pad',
        value: (r: Row) => r.wellPadNumber,
      },
      { key: 'apiNumber', header: 'API #', value: (r: Row) => r.apiNumber },
      { key: 'county', header: 'County', value: (r: Row) => r.county },
      { key: 'state', header: 'State', value: (r: Row) => r.state },
      { key: 'city', header: 'City', value: (r: Row) => r.city },
      { key: 'siteType', header: 'Site Type', value: (r: Row) => r.siteType },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      { key: 'lat', header: 'Lat', value: (r: Row) => r.latitude },
      { key: 'lng', header: 'Lng', value: (r: Row) => r.longitude },
      {
        key: 'gpsRequired',
        header: 'GPS Required',
        value: (r: Row) => (r.gpsRequired ? 'Yes' : 'No'),
      },
      {
        key: 'geofence',
        header: 'Geofence',
        value: (r: Row) => r.geofenceRadius,
      },
      { key: 'jobs', header: 'Work Orders', value: (r: Row) => r._count.workOrders },
      {
        key: 'gpsStatus',
        header: 'GPS Status',
        value: (r: Row) => (r.latitude == null || r.longitude == null ? 'Missing' : 'Set'),
      },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Locations',
      'locations',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }
}
