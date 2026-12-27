/**
 * Handoff v8 people/places fix. Idempotent, deletes nothing. `run(prisma)` returns counts.
 *  - unassignedCustomerToReview: load-handoff.cjs makes an "Unassigned customer" (code UNASSIGNED) as a placeholder
 *    for jobs with no customer. It is not a client customer, so it moves from ACTIVE to NEEDS_REVIEW and stops
 *    counting as an active customer. Its location stays linked.
 */
async function run(prisma) {
  const unassignedCustomerToReview = await prisma.$executeRaw`
    UPDATE "Customer" SET status = 'NEEDS_REVIEW', "updatedAt" = now()
    WHERE code = 'UNASSIGNED' AND status = 'ACTIVE' AND "archivedAt" IS NULL`;
  return { unassignedCustomerToReview };
}

module.exports = { run };
