/**
 * Handoff v8.7 sales activity fixes from the client's own form fields. Idempotent: only changes rows the loader filled
 * with its default, so app edits stay. `run(prisma)` returns counts.
 *  - activityTypesFromCallType: the Sales Call Log Report's CALL TYPE when the row had no `type` (the loader made those
 *    CALL): IN PERSON MEET → VISIT; LINKEDIN, TEXT, OTHER → OTHER. FIRST TOUCH, FOLLOW UP and blank stay CALL (the
 *    form is a call log; which channel they were is a client question).
 *  - activityPotentialsFilled: the older report's POTENTIAL score (0–4) when the row has no outcome; the newer log's
 *    POTENTIAL OPPORTUNITY (1–5) already went into outcome on insert.
 */
async function run(prisma) {
  const activityTypesFromCallType = await prisma.$executeRaw`
    UPDATE "SalesActivity" a SET type = m.type::"SalesActivityType", "updatedAt" = now()
    FROM (
      SELECT h.payload->>'activityCode' AS code,
        CASE upper(trim(h.payload->>'call_type_raw'))
          WHEN 'IN PERSON MEET' THEN 'VISIT'
          WHEN 'LINKEDIN' THEN 'OTHER' WHEN 'TEXT' THEN 'OTHER' WHEN 'OTHER' THEN 'OTHER' END AS type
      FROM "HandoffRecord" h
      WHERE h.dataset = 'supp_sales_activity' AND COALESCE(h.payload->>'type', '') = '') m
    WHERE a."activityCode" = m.code AND m.type IS NOT NULL AND a.type = 'CALL'`;
  const activityPotentialsFilled = await prisma.$executeRaw`
    UPDATE "SalesActivity" a SET outcome = trim(h.payload->'fields'->>'POTENTIAL'), "updatedAt" = now()
    FROM "HandoffRecord" h
    WHERE h.dataset = 'supp_sales_activity' AND a."activityCode" = h.payload->>'activityCode'
      AND a.outcome IS NULL AND trim(COALESCE(h.payload->'fields'->>'POTENTIAL', '')) <> ''`;
  return { activityTypesFromCallType, activityPotentialsFilled };
}

module.exports = { run };
