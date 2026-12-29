import { Injectable } from '@nestjs/common';
import { Employee } from '@prisma/client';
import { AssetsService } from '../fleet/assets/assets.service';
import { CalibrationService } from '../fleet/calibration/calibration.service';
import { InspectionsService } from '../fleet/inspections/inspections.service';
import { RepairRequestsService } from '../fleet/repair-requests/repair-requests.service';
import { TrucksService } from '../fleet/trucks/trucks.service';
import { UnaccountedService } from '../fleet/unaccounted/unaccounted.service';
import {
  MobileAssetNoteDto,
  MobileCalibrationDto,
  MobileInspectionDto,
  MobileMoveDto,
  MobileRepairDto,
} from './dto/mobile.dto';
import { MobileContext } from './mobile-context.service';

function personName(employee: Employee) {
  return (
    employee.displayName?.trim() || `${employee.firstName} ${employee.lastName}`
  ).trim();
}

function samePlace(left?: string | null, right?: string | null) {
  const a = (left ?? '').trim().toUpperCase();
  const b = (right ?? '').trim().toUpperCase();
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

// shortcut: the mobile app still uses this built-in gas-monitor list for every asset; replace it when the client says which checklist each asset type uses.
const PRE_JOB_CHECKS: Array<{ label: string; tag?: string }> = [
  { label: 'SENSOR RESPONSE' },
  { label: 'ALARM TEST' },
  { label: 'BATTERY LEVEL' },
  { label: 'CALIBRATION CURRENT' },
  { label: 'PHYSICAL CONDITION' },
  { label: 'DISPLAY / SCREEN LEGIBLE', tag: 'PRE-JOB' },
  { label: 'BUMP TEST CURRENT', tag: 'PRE-JOB' },
  { label: 'CARRYING CASE / HOLSTER PRESENT', tag: 'PRE-JOB' },
];

const MONTHLY_CHECKS: Array<{ label: string; tag?: string }> = [
  ...PRE_JOB_CHECKS,
  { label: 'ZERO CALIBRATION CHECK', tag: 'MONTHLY' },
  { label: 'SENSOR CROSS-SENSITIVITY', tag: 'MONTHLY' },
];

const ANNUAL_CHECKS: Array<{ label: string; tag?: string }> = [
  ...MONTHLY_CHECKS,
  { label: 'FULL SENSOR REPLACEMENT CHECK', tag: 'ANNUAL' },
  { label: 'HOUSING INTEGRITY TEST', tag: 'ANNUAL' },
];

const POST_INCIDENT_CHECKS: Array<{ label: string; tag?: string }> = [
  ...ANNUAL_CHECKS,
  { label: 'DATALOG / EVENT LOG DOWNLOADED', tag: 'POST-INCIDENT' },
  { label: 'PEAK EXPOSURE READING REVIEWED', tag: 'POST-INCIDENT' },
];

const MOBILE_CHECKLISTS: Record<
  string,
  Array<{ label: string; tag?: string }>
> = {
  'PRE-JOB': PRE_JOB_CHECKS,
  MONTHLY: MONTHLY_CHECKS,
  ANNUAL: ANNUAL_CHECKS,
  'POST-INCIDENT': POST_INCIDENT_CHECKS,
  'RE-INSPECTION': PRE_JOB_CHECKS,
};

const MOBILE_INSPECTION_TYPES = [
  'MONTHLY',
  'PRE-JOB',
  'ANNUAL',
  'POST-INCIDENT',
  'RE-INSPECTION',
];

@Injectable()
export class MobileFleetService {
  constructor(
    private readonly ctx: MobileContext,
    private readonly assets: AssetsService,
    private readonly inspections: InspectionsService,
    private readonly calibration: CalibrationService,
    private readonly repairs: RepairRequestsService,
    private readonly trucks: TrucksService,
    private readonly unaccounted: UnaccountedService,
  ) {}

  private async mine(userId: string) {
    const { employee } = await this.ctx.actor(userId);
    const overview = await this.trucks.overview();
    const truckName = employee.assignedTruck;
    const card = overview.data.cards.find(
      (item) => item.kind === 'TRUCK' && samePlace(item.name, truckName),
    );
    return { employee, name: personName(employee), truckName, card };
  }

  /** The truck the admin portal has assigned to this employee. */
  async truck(userId: string) {
    const { truckName, card } = await this.mine(userId);
    if (!card) return { data: { assignedTruck: truckName, truck: null } };
    const detail = await this.trucks.detail(card.id);
    return { data: { assignedTruck: truckName, truck: detail.data } };
  }

  /** Assets on the assigned truck, plus anything checked out to this employee. Same rows as Fleet → Assets. */
  async assetsFor(userId: string) {
    const { employee, name, truckName } = await this.mine(userId);
    const listed = await this.assets.list();
    const items = listed.data.items.filter((row) => {
      const onTruck = samePlace(row.parentTruck, truckName);
      const held =
        samePlace(row.holder, name) || samePlace(row.holder, employee.lastName);
      return onTruck || held;
    });
    return { data: { assignedTruck: truckName, items } };
  }

  asset(userId: string, code: string) {
    return this.ctx.actor(userId).then(() => this.assets.detail(code));
  }

  async checkout(userId: string, code: string, clientRequestId?: string) {
    const { name } = await this.mine(userId);
    return this.ctx.idempotent(userId, clientRequestId, () =>
      this.assets.checkout(code, name),
    );
  }

  async checkIn(userId: string, code: string, clientRequestId?: string) {
    await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, clientRequestId, () =>
      this.assets.checkIn(code),
    );
  }

  /** Reports the asset missing through the unaccounted register the admin portal lists. */
  async reportMissing(userId: string, code: string, clientRequestId?: string) {
    const { name, card } = await this.mine(userId);
    return this.ctx.idempotent(userId, clientRequestId, async () => {
      const detail = await this.assets.detail(code);
      const asset = detail.data.asset;
      // Unknown value stays unknown (null), not $0.
      const value =
        asset.replacementValue == null ? null : Number(asset.replacementValue);
      if (card) {
        await this.trucks.markMissing(
          card.id,
          asset.assetCode,
          asset.name,
          value,
          name,
          name,
        );
        return { data: { assetCode: asset.assetCode, status: 'LOCATING' } };
      }
      const reported = await this.unaccounted.report({
        assetLabel: asset.name,
        assetCode: asset.assetCode,
        replacementValue: value,
        lastTruck: asset.home || undefined,
        lastHolder: name,
      });
      return {
        data: {
          assetCode: reported.data.assetCode,
          status: reported.data.status,
        },
      };
    });
  }

  async inspectionsFor(userId: string) {
    const { name, truckName } = await this.mine(userId);
    const listed = await this.inspections.list(
      {
        page: 1,
        pageSize: 200,
        parentTruck: truckName || undefined,
      },
      { truckNow: true },
    );
    const last = name.split(' ').pop() ?? name;
    const items = listed.data.items.filter(
      (row) =>
        row.onTruckNow ||
        samePlace(row.parentTruck, truckName) ||
        samePlace(row.inspectorName, last),
    );
    return { data: { assignedTruck: truckName, items, total: items.length } };
  }

  async formOptions(userId: string) {
    const { name, truckName } = await this.mine(userId);
    const [options, listed] = await Promise.all([
      this.inspections.formOptions(),
      this.assets.list(),
    ]);
    const all = listed.data.items.map((row) => ({
      assetCode: row.assetCode,
      assetLabel: row.assetLabel,
      serial: null,
      parentTruck: row.parentTruck ?? null,
    }));
    const assets = all.filter(
      (row) => !truckName || samePlace(row.parentTruck, truckName),
    );
    return {
      data: {
        ...options.data,
        // The mobile app's own form keeps its types and checklists (moved here unchanged from the web form options).
        types: MOBILE_INSPECTION_TYPES,
        checklists: MOBILE_CHECKLISTS,
        assets: assets.length ? assets : all,
        inspectors: [name],
        source: 'MOBILE_APP',
      },
    };
  }

  /** Creates the inspection with source MOBILE_APP. The admin inspections list reads that same row. */
  async createInspection(userId: string, dto: MobileInspectionDto) {
    const { name, truckName } = await this.mine(userId);
    const uploaded = await Promise.all(
      (dto.photos ?? []).map((file) =>
        this.ctx.fileUrl('inspections', undefined, file),
      ),
    );
    const photoUrls = [
      ...(dto.photoUrls ?? []),
      ...uploaded.filter((url): url is string => !!url),
    ];
    const { photos, ...rest } = dto;
    void photos;
    return this.ctx.idempotent(userId, dto.clientRequestId, () =>
      this.inspections.createRecord({
        ...rest,
        photoUrls,
        parentTruck: dto.parentTruck || truckName || undefined,
        inspectorName: name,
        source: 'MOBILE_APP',
      }),
    );
  }

  inspection(userId: string, id: string) {
    return this.ctx.actor(userId).then(() => this.inspections.getById(id));
  }

  calibrationDetail(userId: string, id: string) {
    return this.ctx.actor(userId).then(() => this.calibration.getById(id));
  }

  /** Same create path as Fleet → Calibration → Add record. Technician and truck come from the employee. */
  async createCalibration(userId: string, dto: MobileCalibrationDto) {
    const { name, truckName } = await this.mine(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, () =>
      this.calibration.create({
        assetCode: dto.assetCode,
        result: dto.result,
        lastCalAt: dto.lastCalAt,
        frequencyDays: dto.frequencyDays,
        calType: dto.calType,
        lot: dto.lot,
        notes: dto.notes,
        parentTruck: truckName || undefined,
        technician: name,
      }),
    );
  }

  async calibrationFor(userId: string) {
    const { truckName } = await this.mine(userId);
    if (!truckName)
      return {
        data: {
          assignedTruck: null,
          items: [],
          total: 0,
          page: 1,
          pageSize: 25,
        },
      };
    const listed = await this.calibration.list({
      page: 1,
      pageSize: 200,
      parentTruck: truckName,
    });
    const items = listed.data.items.filter((row) =>
      samePlace(row.parentTruck, truckName),
    );
    return {
      data: {
        assignedTruck: truckName,
        ...listed.data,
        items,
        total: items.length,
        page: 1,
        pageSize: 25,
      },
    };
  }

  repairDetail(userId: string, id: string) {
    return this.ctx.actor(userId).then(() => this.repairs.getById(id));
  }

  /** Same create path as Fleet → Repair Requests. The request is filed under the assigned truck. */
  async createRepair(userId: string, dto: MobileRepairDto) {
    const { name, truckName } = await this.mine(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, () =>
      this.repairs.create({
        assetCode: dto.assetCode,
        issue: dto.issue,
        priority: dto.priority,
        notes: dto.notes,
        parentTruck: truckName || undefined,
        reportedBy: name,
        assignedName: name,
      }),
    );
  }

  async moveAsset(userId: string, code: string, dto: MobileMoveDto) {
    const { name } = await this.mine(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, () =>
      this.assets.move(code, { to: dto.to, reason: dto.reason, movedBy: name }),
    );
  }

  async note(userId: string, code: string, dto: MobileAssetNoteDto) {
    await this.ctx.actor(userId);
    return this.ctx.idempotent(userId, dto.clientRequestId, () =>
      this.assets.addNote(code, dto.text),
    );
  }

  async repairsFor(userId: string) {
    const { truckName } = await this.mine(userId);
    if (!truckName)
      return { data: { assignedTruck: null, items: [], total: 0 } };
    const listed = await this.repairs.list({
      page: 1,
      pageSize: 200,
      parentTruck: truckName,
    });
    return {
      data: {
        assignedTruck: truckName,
        items: listed.data.items,
        total: listed.data.total,
      },
    };
  }
}
