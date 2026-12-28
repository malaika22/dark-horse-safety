/**
 * JSA and permit submissions without a location: load-handoff-links.cjs created them with createMany skipDuplicates,
 * which never refreshes a row an earlier load made, so 1,034 of 8,682 kept a null locationLabel while the client's
 * work order (seed location_name, kept as the work_order handoff row) has one (e.g. 2022 60000214-CSP, WO 28000431).
 * Fills only null locations from the work order with that number, so a second run changes 0 and nothing the app
 * wrote is touched. Nothing is deleted. `run(prisma)` returns counts.
 */
async function run(prisma) {
  const filled = await prisma.$executeRawUnsafe(`
    UPDATE "SafetyFormSubmission" s SET "locationLabel" = trim(h.payload->>'location_name'), "updatedAt" = now()
    FROM "HandoffRecord" h
    WHERE h.dataset = 'work_order' AND h.payload->>'wo_number' = s."workOrderCode"
      AND s."locationLabel" IS NULL AND (s.code LIKE 'JSA-H-%' OR s.code LIKE 'PTW-H-%')
      AND COALESCE(trim(h.payload->>'location_name'), '') <> ''`);
  return { submissionLocationsFilled: filled };
}

module.exports = { run };
