/**
 * Handoff customer pricing (seeds/dhs_customer_pricing.json, rule codes PR-H-*). load-handoff-links.cjs wrote values the
 * pricing form's options don't match, so editing an imported rule dropped them. Idempotent: only changes the loader's own
 * values (app edits stay) and leaves updatedAt alone, so no "rate change" appears. `run(prisma)` returns counts.
 *  - pricingRateTypes: 'PER UNIT' (made up for every rule) → 'Per Day' / 'Per Hour' when the item name says so (the rule
 *    the loader already used for the unit), else empty: the client gives no rate type.
 *  - pricingUnits: 'DAY' / 'HOUR' → 'Day' / 'Hour'.
 *  - pricingAppliesTo: 'ALL' → 'ALL_SITES'.
 */
async function run(prisma) {
  const pricingRateTypes = await prisma.$executeRaw`
    UPDATE "PricingRule" SET "rateType" = CASE upper(unit) WHEN 'DAY' THEN 'Per Day' WHEN 'HOUR' THEN 'Per Hour' END
    WHERE code LIKE 'PR-H-%' AND "rateType" = 'PER UNIT'`;
  const pricingUnits = await prisma.$executeRaw`
    UPDATE "PricingRule" SET unit = CASE unit WHEN 'DAY' THEN 'Day' WHEN 'HOUR' THEN 'Hour' END
    WHERE code LIKE 'PR-H-%' AND unit IN ('DAY', 'HOUR')`;
  const pricingAppliesTo = await prisma.$executeRaw`
    UPDATE "PricingRule" SET "appliesTo" = 'ALL_SITES' WHERE code LIKE 'PR-H-%' AND "appliesTo" = 'ALL'`;
  return { pricingRateTypes, pricingUnits, pricingAppliesTo };
}

module.exports = { run };
