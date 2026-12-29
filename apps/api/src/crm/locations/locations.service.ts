import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
} from '../../common/services/export.service';
import { UploadsService } from '../../common/services/uploads.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { PrismaService } from '../../prisma/prisma.service';
import { openWorkOrderWhere, REAL_WORK_ORDER } from '../common/open-jobs.util';
import { withShownStatus } from '../work-orders/job-shown';
import { yardDayEnd, yardDayRangeWhere, yardTodayYmd } from '../../common/utils/yard-time.util';
import {
  CreateLocationDto,
  LocationListQueryDto,
  UpdateLocationDto,
} from './dto/location.dto';

/** Same rule as the GPS Set / GPS Missing badge (crm-mappers mapLocationCard) and the Missing GPS KPI. */
const GPS_STATUS_MISSING: Prisma.LocationWhereInput[] = ['Missing', 'Offline', 'Not set', 'Unset'].map(
  (word) => ({ gpsStatus: { contains: word, mode: 'insensitive' } }),
);
const GPS_MISSING: Prisma.LocationWhereInput = {
  OR: [{ latitude: null }, { longitude: null }, ...GPS_STATUS_MISSING],
};
// Spelled out rather than NOT GPS_MISSING, which would drop rows whose gpsStatus is null.
const GPS_SET: Prisma.LocationWhereInput = {
  latitude: { not: null },
  longitude: { not: null },
  OR: [{ gpsStatus: null }, { NOT: { OR: GPS_STATUS_MISSING } }],
};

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
  county: 'county',
};

@Injectable()
export class LocationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly uploads: UploadsService,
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
    if (query.county) and.push({ county: containsCi(query.county) });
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
    return orderByFrom(sort, direction, SORT_MAP, {
      createdAt: 'desc',
    }) as Prisma.LocationOrderByWithRelationInput[];
  }

  async list(query: LocationListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.location.count({ where }),
      this.prisma.location.findMany({
        where,
        skip,
        take,
        orderBy: this.listOrderBy(query.sort, query.direction),
        include: {
          customer: {
          select: { id: true, name: true, code: true, clockInRadius: true },
        },
          workOrders: {
            where: openWorkOrderWhere(),
            take: 1,
            orderBy: [{ serviceDate: 'desc' }, { createdAt: 'desc' }],
            select: { serviceDate: true, createdAt: true },
          },
          routeRules: {
            where: { archivedAt: null },
            take: 1,
            orderBy: { createdAt: 'desc' },
            select: { id: true, code: true, routeLabel: true },
          },
          _count: {
            select: {
              workOrders: { where: openWorkOrderWhere() },
            },
          },
        },
      }),
    ]);
    const [visits, clientJobs] = await Promise.all([this.lastVisits(items.map((loc) => loc.id)), this.clientLastJobs()]);
    const withOpenJobs = items.map(({ _count, ...loc }) => ({
      ...loc,
      openJobs: _count.workOrders,
      lastVisitedAt: visits.get(loc.id) ?? null,
      clientLastJobDate: clientJobs.get(loc.code) ?? null,
    }));
    return { data: paginate(withOpenJobs, total, page, pageSize) };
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

  async kpi() {
    const base = { archivedAt: null as null };
    const [total, active, inactive, missingGps, inactiveSample] =
      await Promise.all([
        this.prisma.location.count({ where: base }),
        this.prisma.location.count({
          where: { ...base, status: CrmRecordStatus.ACTIVE },
        }),
        this.prisma.location.count({
          where: { ...base, status: CrmRecordStatus.INACTIVE },
        }),
        this.prisma.location.count({
          where: {
            ...base,
            ...GPS_MISSING,
          },
        }),
        this.prisma.location.findFirst({
          where: { ...base, status: CrmRecordStatus.INACTIVE },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true, siteType: true, accessNotes: true },
        }),
      ]);

    let inactiveDetail: string | undefined;
    if (inactiveSample) {
      const since = inactiveSample.updatedAt.toLocaleString('en-US', {
        month: 'short',
        year: 'numeric',
      });
      const reason =
        inactiveSample.siteType?.trim() ||
        inactiveSample.accessNotes?.trim()?.split(/[\n.]/)[0]?.trim() ||
        'Inactive';
      inactiveDetail = `Inactive since ${since} · ${reason}`;
    }

    return {
      data: {
        total,
        active,
        inactive,
        missingGps,
        ...(inactiveDetail ? { inactiveDetail } : {}),
      },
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
        customerId: true,
        gpsRequired: true,
        gpsStatus: true,
        geofenceRadius: true,
        customer: { select: { id: true, name: true } },
        _count: {
          select: {
            workOrders: { where: openWorkOrderWhere() },
          },
        },
      },
      take: 5000,
    });
    return {
      data: pins.map(({ _count, ...pin }) => ({
        ...pin,
        openJobs: _count.workOrders,
      })),
    };
  }

  async getById(id: string) {
    const location = await this.prisma.location.findUnique({
      where: { id },
      include: {
        customer: {
          select: { id: true, name: true, code: true, clockInRadius: true },
        },
        routeRules: {
          where: { archivedAt: null },
          take: 20,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            code: true,
            routeLabel: true,
            geofenceRadius: true,
            gpsRequired: true,
            clockInWindow: true,
            routeFrom: true,
            expectedTravelTime: true,
            status: true,
            locationId: true,
            customerId: true,
          },
        },
        workOrders: {
          where: openWorkOrderWhere(),
          take: 5,
          orderBy: [{ serviceDate: 'desc' }, { createdAt: 'desc' }],
          select: {
            id: true,
            code: true,
            serviceDate: true,
            createdAt: true,
            status: true,
          },
        },
        _count: {
          select: {
            workOrders: { where: openWorkOrderWhere() },
          },
        },
      },
    });
    if (!location) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Location not found',
      });
    }
    const { _count, ...rest } = location;
    const [workOrders, visits, neighbors, clientJobs] = await Promise.all([
      // Each open job with the status its own page shows.
      withShownStatus(this.prisma, location.workOrders),
      this.lastVisits([location.id]),
      this.neighbors(location.id, location.customer.name, location.name),
      this.clientLastJobs(),
    ]);
    return {
      data: {
        ...rest,
        workOrders,
        openJobs: _count.workOrders,
        lastVisitedAt: visits.get(location.id) ?? null,
        clientLastJobDate: clientJobs.get(location.code) ?? null,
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

  async create(dto: CreateLocationDto) {
    const code = await this.codes.next('location');
    const location = await this.prisma.location.create({
      data: {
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
      },
    });

    const sitePhotos =
      dto.sitePhotos !== undefined
        ? await this.persistSitePhotos(location.id, dto.sitePhotos)
        : undefined;
    const evacuationMapUrl =
      dto.evacuationMapUrl !== undefined
        ? await this.persistEvacuationMap(location.id, dto.evacuationMapUrl)
        : undefined;

    if (sitePhotos !== undefined || evacuationMapUrl !== undefined) {
      const updated = await this.prisma.location.update({
        where: { id: location.id },
        data: {
          ...(sitePhotos !== undefined ? { sitePhotos } : {}),
          ...(evacuationMapUrl !== undefined ? { evacuationMapUrl } : {}),
        },
      });
      return { data: updated };
    }

    return { data: location };
  }

  async update(id: string, dto: UpdateLocationDto) {
    await this.ensureExists(id);

    const sitePhotos =
      dto.sitePhotos !== undefined
        ? await this.persistSitePhotos(id, dto.sitePhotos)
        : undefined;
    const evacuationMapUrl =
      dto.evacuationMapUrl !== undefined
        ? await this.persistEvacuationMap(id, dto.evacuationMapUrl)
        : undefined;

    const location = await this.prisma.location.update({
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
    return { data: location };
  }

  async archive(id: string) {
    await this.ensureExists(id);
    const location = await this.prisma.location.update({
      where: { id },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: location };
  }

  async bulkArchive(ids: string[]) {
    const result = await this.prisma.location.updateMany({
      where: { id: { in: ids } },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: { updated: result.count } };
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
        customer: {
          select: { id: true, name: true, code: true, clockInRadius: true },
        },
        // Location.openJobs is a stale column; count the open work orders like the list does.
        _count: { select: { workOrders: { where: openWorkOrderWhere() } } },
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
      { key: 'openJobs', header: 'Open Jobs', value: (r: Row) => r._count.workOrders },
      {
        key: 'gpsStatus',
        header: 'GPS Status',
        value: (r: Row) => r.gpsStatus,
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

  private async ensureExists(id: string) {
    const found = await this.prisma.location.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Location not found',
      });
    }
  }
}
