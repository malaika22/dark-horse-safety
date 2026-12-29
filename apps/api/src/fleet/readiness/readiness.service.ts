import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AssetsService, VEHICLE_TYPES } from '../assets/assets.service';
import { equipmentOn, loadFleetPlaces, truckKey } from '../trucks/trucks.snapshot';
import { assetReadinessOf, truckReadinessOf, type Readiness } from './readiness';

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

  async answer(asked: { truck?: string; asset?: string }) {
    const truck = asked.truck ? (await this.trucks([asked.truck])).get(truckKey(asked.truck) ?? '') : null;
    if (asked.truck && (!truck || truck.checks[0].key === 'TRUCK_UNKNOWN')) throw new NotFoundException('That truck is not in the fleet.');
    const asset = asked.asset ? await this.asset(asked.asset) : null;
    if (asked.asset && !asset) throw new NotFoundException('That asset is not in the fleet.');
    return { data: { truck: truck ?? null, asset } };
  }
}
