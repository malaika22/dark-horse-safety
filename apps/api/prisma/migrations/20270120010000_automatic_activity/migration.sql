-- Notes the app writes itself (a quote became a job, a reminder was sent) are kept as sales activities. They are told
-- apart from what a rep did, so the Sales list and its figures hold sales work only. Additive.
ALTER TABLE "SalesActivity" ADD COLUMN "automatic" BOOLEAN NOT NULL DEFAULT false;

-- The ones already there: the exact words of the five places that write them, and never a row of the client's call logs.
UPDATE "SalesActivity" a SET "automatic" = true
WHERE a.type = 'OTHER'
  AND (
    (a.subject LIKE 'Conversion override · %' AND a.outcome = 'OVERRIDE')
    OR (a.subject LIKE 'Converted % to WO-%' AND a.outcome = 'WON')
    OR a.subject LIKE 'EOD Push · %'
    OR a.subject LIKE 'EOD Detail Request · %'
    OR a.subject LIKE 'Reminder · EOD report%'
    OR a.subject LIKE 'Reminder · Weekly report%'
    OR a.subject LIKE 'Reminder · Book club entry%'
    OR a.subject LIKE 'Receipt requested · %'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "HandoffRecord" h
    WHERE h.dataset = 'supp_sales_activity' AND h.payload->>'activityCode' = a."activityCode"
  );
