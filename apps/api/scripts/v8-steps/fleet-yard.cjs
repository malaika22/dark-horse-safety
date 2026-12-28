/**
 * Truck consumables from each truck's latest TRUCK INVENTORY REPORT form (supp_truck_consumables). One rule for a
 * fresh load (load-supplement.cjs linkFleet) and for a database that already has profiles:
 * - The truck comes from truck_asset_number, or from the 4 digits of the typed truck when that is empty
 *   ("1010", "1012", "1013", "Truck 1023" -> DHS-####).
 * - "DO YOU HAVE X?" YES / NO is the line; "DO YOU ABC POWDER ON YOUR TRUCK?" is ABC POWDER.
 * - On hand: NO = 0. YES = the form's own count where its question names the item and the answer is a whole number
 *   (label tape rolls, irritant smoke tubes, cal gas bottles, ABC powder lbs); a free-text answer ("1/2 a roll") is
 *   kept as a note and the line counts 1. The import kept no column order, so each count question is tied to the item
 *   whose YES it always comes with in the 30 forms: "HOW MANY TUBES DO YOU HAVE?" with irritant smoke,
 *   "HOW MANY AND WHAT ARE THEY?" with detection tubes, "HOW MANY BOTTLES ..." with single and ".1" with quad cal gas.
 *   The 2023 forms' generic "HOW MANY?.n" / "WHAT KIND & HOW MANY OF EACH?.n" and the hose feet can't be tied to one
 *   item, so they are not used.
 * - No minimum: the client data has no par level.
 * - countedAt is the form's date.
 * A profile is written only when it is new, or nobody has changed it in the app since a load (no audit, movements or
 * documents, and its "updatedAt" is one of that truck's form dates). Item ids are kept, so a second run changes 0.
 * Nothing is deleted.
 */

const BUILT = `
  WITH forms AS (
    SELECT DISTINCT payload->>'submission_number' sub,
           COALESCE(NULLIF(payload->>'truck_asset_number', ''), 'DHS-' || substring(payload->>'truck_raw' from '(\\d{4})')) truck,
           (payload->>'submission_date')::timestamp counted
    FROM "HandoffRecord" WHERE dataset = 'supp_truck_consumables'),
  latest AS (
    SELECT DISTINCT ON (truck) truck, sub, counted FROM forms WHERE truck IS NOT NULL
    ORDER BY truck, counted DESC, sub DESC),
  fields AS (
    SELECT l.truck, l.counted, f.k, trim(f.v) v
    FROM latest l
    JOIN "HandoffRecord" h ON h.dataset = 'supp_truck_consumables' AND h.payload->>'submission_number' = l.sub,
         jsonb_each_text(h.payload->'fields') f(k, v)
    WHERE trim(f.v) NOT IN ('', '.')),
  answers AS (
    SELECT DISTINCT ON (truck, item) truck, counted, item, v FROM (
      SELECT truck, counted, v,
             CASE WHEN k = 'DO YOU ABC POWDER ON YOUR TRUCK?' THEN 'ABC POWDER'
                  ELSE regexp_replace(regexp_replace(k, '^DO YOU HAVE (AN? )?', ''), '\\?$', '') END item
      FROM fields
      WHERE v IN ('YES', 'NO')
        AND ((k LIKE 'DO YOU HAVE %' AND k NOT LIKE '%BELONG TO DARK HORSE%') OR k = 'DO YOU ABC POWDER ON YOUR TRUCK?')) a
    ORDER BY truck, item, v DESC),
  counts AS (
    SELECT DISTINCT ON (truck, item) truck, item, v n, unit FROM (
      SELECT truck, v, k,
             CASE k WHEN 'HOW MANY ROLLS?' THEN 'LABEL TAPE'
                    WHEN 'HOW MANY TUBES DO YOU HAVE?' THEN 'IRRITANT SMOKE'
                    WHEN 'HOW MANY AND WHAT ARE THEY?' THEN 'DETECTION TUBES (H2S, BENEZE, ETC)'
                    WHEN 'HOW MANY BOTTLES & ARE THEY FULL?' THEN '"SINGLE" CAL GAS'
                    WHEN 'HOW MANY BOTTLES & ARE THEY FULL?.1' THEN '"QUAD" CAL GAS'
                    WHEN 'ESTIMATE HOW MANY LBS?' THEN 'ABC POWDER' END item,
             CASE k WHEN 'HOW MANY ROLLS?' THEN 'ROLLS' WHEN 'HOW MANY TUBES DO YOU HAVE?' THEN 'TUBES'
                    WHEN 'HOW MANY BOTTLES & ARE THEY FULL?' THEN 'BOTTLES' WHEN 'HOW MANY BOTTLES & ARE THEY FULL?.1' THEN 'BOTTLES'
                    WHEN 'ESTIMATE HOW MANY LBS?' THEN 'LBS' END unit
      FROM fields) c
    WHERE item IS NOT NULL
    ORDER BY truck, item, v),
  built AS (
    SELECT a.truck, a.counted,
           jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', COALESCE(old.id, gen_random_uuid()::text),
             'item', a.item,
             'qty', CASE WHEN a.v = 'NO' THEN 0 WHEN c.n ~ '^\\d+$' THEN c.n::int ELSE 1 END,
             'unit', CASE WHEN a.v = 'YES' AND c.n ~ '^\\d+$' THEN c.unit END,
             'countNote', CASE WHEN a.v = 'YES' AND c.n !~ '^\\d+$' THEN c.n END,
             'countedAt', to_char(a.counted, 'YYYY-MM-DD'),
             'tracked', true,
             'documents', '[]'::jsonb)) ORDER BY a.item) inventory
    FROM answers a
    LEFT JOIN counts c ON c.truck = a.truck AND c.item = a.item
    LEFT JOIN LATERAL (
      SELECT e->>'id' id FROM "FleetTruckProfile" p, jsonb_array_elements(COALESCE(p.inventory, '[]'::jsonb)) e
      WHERE p.name = a.truck AND e->>'item' = a.item LIMIT 1) old ON true
    GROUP BY a.truck, a.counted)`;

async function run(prisma) {
  const created = await prisma.$executeRawUnsafe(`${BUILT}
    INSERT INTO "FleetTruckProfile" (id, name, documents, inventory, audit, movements, "updatedAt")
    SELECT gen_random_uuid()::text, truck, '[]'::jsonb, inventory, '[]'::jsonb, '[]'::jsonb, counted FROM built
    ON CONFLICT (name) DO NOTHING`);
  const refreshed = await prisma.$executeRawUnsafe(`${BUILT}
    UPDATE "FleetTruckProfile" p SET inventory = b.inventory, "updatedAt" = b.counted
    FROM built b
    WHERE p.name = b.truck AND p.inventory IS DISTINCT FROM b.inventory
      AND COALESCE(p.audit, '[]'::jsonb) = '[]'::jsonb AND COALESCE(p.movements, '[]'::jsonb) = '[]'::jsonb
      AND COALESCE(p.documents, '[]'::jsonb) = '[]'::jsonb
      AND p."updatedAt" IN (SELECT counted FROM forms WHERE forms.truck = b.truck)`);
  return { truckInventoriesCreated: created, truckInventoriesRefreshed: refreshed };
}

module.exports = { run };
