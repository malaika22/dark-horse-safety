import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { asciiSafe } from './fleet.util';

export type ClientMovement = { id: string; asset: string; from: string; to: string; who: string; when: string; why: string; submission: string | null };

/**
 * Moves seen in the client's records: an asset inspected on one truck and next on another moved in between.
 * Read from the client's own "on truck" values (fleet_asset inspection_history), not FleetInspection.parentTruck,
 * which falls back to the asset's current truck when the form left it blank.
 */
export async function clientMovements(prisma: PrismaService, by: { truck: string } | { asset: string }): Promise<ClientMovement[]> {
  const filter = 'truck' in by
    ? Prisma.sql`${by.truck.trim().toUpperCase()} IN (truck, prev)`
    : Prisma.sql`asset = ${by.asset.trim().toUpperCase()}`;
  const rows = await prisma.$queryRaw<Array<{ asset: string; day: string; prev: string; truck: string; form: string | null; submission: string | null; who: string | null }>>`
    WITH seen AS (
      SELECT upper(h."recordKey") AS asset, left(e->>'date', 10) AS day, upper(trim(e->>'on_truck')) AS truck,
        e->>'source_form' AS form, e->>'submission_number' AS submission, e->>'inspector' AS who,
        lag(upper(trim(e->>'on_truck'))) OVER (PARTITION BY h."recordKey" ORDER BY e->>'date', x.ord) AS prev
      FROM "HandoffRecord" h, jsonb_array_elements(h.payload->'inspection_history') WITH ORDINALITY AS x(e, ord)
      WHERE h.dataset = 'fleet_asset' AND jsonb_typeof(h.payload->'inspection_history') = 'array'
        AND coalesce(trim(e->>'on_truck'), '') <> '')
    SELECT asset, day, prev, truck, form, submission, who FROM seen
    WHERE prev IS NOT NULL AND prev <> truck AND ${filter}
    ORDER BY day DESC, asset
    LIMIT 500`;
  return rows.map((row) => ({
    id: `client-${row.asset}-${row.submission ?? row.day}`,
    asset: row.asset,
    from: row.prev,
    to: row.truck,
    who: asciiSafe((row.who ?? '').toUpperCase()),
    when: row.day,
    submission: row.submission,
    why: asciiSafe(`SEEN ON ${row.truck}${row.form ? ` (${[row.form, row.submission].filter(Boolean).join(' ')})` : ''}`.toUpperCase()),
  }));
}
