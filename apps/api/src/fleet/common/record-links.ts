import type { PrismaService } from '../../prisma/prisma.service';

const keysOf = (names: Array<string | null | undefined>) => [...new Set(names.map((name) => (name ?? '').trim().toLowerCase()).filter(Boolean))];

/**
 * Employee ids for names typed on the client's forms, by lower-case name. A name is linked only when it, or the payroll
 * name the client's name map gives for it, is exactly one employee's; the rest stay plain text.
 */
export async function employeeIdsByName(prisma: PrismaService, names: Array<string | null | undefined>): Promise<Map<string, string>> {
  const keys = keysOf(names);
  if (!keys.length) return new Map();
  const found = await prisma.$queryRaw<Array<{ name: string; id: string }>>`
    WITH wanted AS (
      SELECT n AS name, n AS key FROM unnest(${keys}::text[]) n
      UNION
      SELECT lower(trim("recordKey")), lower(COALESCE(payload->>'employee_key', payload->>'adp_name')) FROM "HandoffRecord"
      WHERE dataset IN ('person_name_map', 'payroll_name_alias') AND lower(trim("recordKey")) = ANY(${keys}::text[])
    )
    SELECT w.name, min(e.id) AS id FROM wanted w
    JOIN "Employee" e ON lower(e."displayName") = w.key
    WHERE e."archivedAt" IS NULL AND e.code NOT LIKE 'EXT-%' AND e.code NOT LIKE 'TRN-%'
    GROUP BY w.name HAVING count(DISTINCT e.id) = 1`;
  return new Map(found.map((row) => [row.name, row.id]));
}

/** Customer ids for names typed on the client's forms, by lower-case name; a name two customers share is not linked. */
export async function customerIdsByName(prisma: PrismaService, names: Array<string | null | undefined>): Promise<Map<string, string>> {
  const keys = keysOf(names);
  if (!keys.length) return new Map();
  const found = await prisma.$queryRaw<Array<{ name: string; id: string }>>`
    SELECT lower(trim(name)) AS name, min(id) AS id FROM "Customer"
    WHERE "archivedAt" IS NULL AND lower(trim(name)) = ANY(${keys}::text[])
    GROUP BY 1 HAVING count(*) = 1`;
  return new Map(found.map((row) => [row.name, row.id]));
}

export type NamedLink = { name: string; id: string | null };

export const linked = (ids: Map<string, string>, name: string | null | undefined): NamedLink | null =>
  name?.trim() ? { name: name.trim(), id: ids.get(name.trim().toLowerCase()) ?? null } : null;
