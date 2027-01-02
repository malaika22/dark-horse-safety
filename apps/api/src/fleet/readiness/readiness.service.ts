import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AssetsService, VEHICLE_TYPES } from '../assets/assets.service';
import { overridesOf, ruleAppliesTo, typeOfJob } from '../equipment-rules/rule-applies';
import { equipmentOn, loadFleetPlaces, truckKey, truckStatus } from '../trucks/trucks.snapshot';
import { assetReadinessOf, truckReadinessOf, type Readiness } from './readiness';
import { requirement, type Piece } from './required-equipment';

/** The one answer about a truck or an item, for the fleet pages and the dispatch checks. */
@Injectable()
export class ReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
  ) {}

  /** The trucks asked for, in one read of the fleet however many there are. */
  async trucks(names: Array<string | null | undefined>): Promise<Map<string, Readiness>> {
    const keys = [...new Set(names.flatMap((name) => truckKey(name) ?? []))];
    if (!keys.length) return new Map();
    const [snap, catalog] = await Promise.all([loadFleetPlaces(this.prisma), this.assets.catalog({ vehicles: true })]);
    const equipment = catalog.filter((row) => !VEHICLE_TYPES.has(row.equipmentType));
    return new Map(
      keys.map((name) => {
        const card = snap.cards.find((row) => row.kind === 'TRUCK' && row.name === name);
        const own = catalog.find((row) => row.assetCode === name);
        return [
          name,
          truckReadinessOf({
            name,
            known: Boolean(card),
            own,
            inShop: card?.inShop ?? false,
            equipment: equipmentOn(equipment, name).filter((row) => row !== own),
            shortStock: snap.inventoryByName.get(name)?.short ?? 0,
          }),
        ] as const;
      }),
    );
  }

  async asset(code: string): Promise<Readiness | null> {
    const key = truckKey(code);
    const row = key && (await this.assets.catalog({ vehicles: true, code: key })).find((item) => item.assetCode === key);
    if (!row) return null;
    // A truck asked for by its asset code is still a truck.
    return VEHICLE_TYPES.has(row.equipmentType) ? this.trucks([key]).then((found) => found.get(key)!) : assetReadinessOf(row);
  }

  /** The equipment the rules ask for on a job, against what is on its trucks and on the job. Says it; stops nothing. */
  async job(id: string) {
    const job = await this.prisma.workOrder.findUnique({
      where: { id },
      select: {
        jobType: true,
        category: true,
        recordKind: true,
        customerId: true,
        assets: { select: { assetCode: true } },
        dispatchAssignments: { where: { status: { notIn: ['CANCELLED', 'DECLINED'] } }, select: { truckName: true, employeeId: true } },
      },
    });
    if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Work order not found' });
    const names = [...new Set(job.dispatchAssignments.flatMap((row) => truckKey(row.truckName) ?? []))];
    const [snap, catalog, rules] = await Promise.all([
      loadFleetPlaces(this.prisma),
      this.assets.catalog(),
      this.prisma.equipmentRule.findMany({ where: { archivedAt: null, status: 'ACTIVE' }, orderBy: [{ equipment: 'asc' }, { id: 'asc' }] }),
    ]);
    const codes = new Set(job.assets.map((row) => truckKey(row.assetCode)));
    const pieces: Piece[] = catalog
      .filter((row) => codes.has(row.assetCode) || names.some((name) => row.parentTruck === name))
      .map((row) => ({ ...row, onJob: codes.has(row.assetCode) }));
    const facts = { customerId: job.customerId, technicians: new Set(job.dispatchAssignments.flatMap((row) => row.employeeId ?? [])).size, trucks: names.length };
    return {
      data: {
        jobType: typeOfJob(job),
        trucks: names.map((name) => {
          const card = snap.cards.find((row) => row.kind === 'TRUCK' && row.name === name);
          return { name, id: card?.id ?? null, readiness: card?.readiness ?? null, status: card ? truckStatus(card, equipmentOn(catalog, name)) : null };
        }),
        required: rules
          .filter((rule) => ruleAppliesTo(rule.jobType, typeOfJob(job)))
          .map((rule) => requirement({ ...rule, overrides: overridesOf(rule.overrides) }, pieces, facts)),
      },
    };
  }

  async answer(asked: { truck?: string; asset?: string }) {
    const truck = asked.truck ? (await this.trucks([asked.truck])).get(truckKey(asked.truck) ?? '') : null;
    if (asked.truck && (!truck || truck.checks[0].key === 'TRUCK_UNKNOWN')) throw new NotFoundException('That truck is not in the fleet.');
    const asset = asked.asset ? await this.asset(asked.asset) : null;
    if (asked.asset && !asset) throw new NotFoundException('That asset is not in the fleet.');
    return { data: { truck: truck ?? null, asset } };
  }
}
