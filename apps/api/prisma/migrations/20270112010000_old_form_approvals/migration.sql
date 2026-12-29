-- JSAs and permits filed in the app that were approved with the button used before "FormReview" existed. That approval
-- is only in what the review page saved ("SafetyRecord"), so the form showed as waiting again. Nothing could change a
-- filed form's answers then, so the approval was of round 1 with the answers it still has. Adds rows only.
--
-- Only what surely was one person's approval: the last thing done on that page is the approval, so the save is its
-- time, and it has a real name. Left out: "JUST NOW" lines (their name was a placeholder in the code), a status that
-- says approved without an approval (locked forms were shown that way once), and forms decided on since.
INSERT INTO "FormReview" ("id", "submissionId", "round", "decision", "values", "meta", "decidedByName", "decidedAt")
SELECT gen_random_uuid()::text, s."id", 1, 'APPROVED', s."values", s."meta", trim(r.payload->>'reviewer'), r."updatedAt"
FROM "SafetyRecord" r
JOIN "SafetyFormSubmission" s ON s."code" = r."recordKey"
JOIN "SafetyForm" f ON f."id" = s."formId"
WHERE r."kind" = 'permit'
  AND r.payload->>'status' = 'APPROVED'
  AND r.payload->'history'->0->>'badge' = 'APPROVED'
  AND r.payload->'history'->0->>'meta' NOT LIKE '%JUST NOW'
  AND trim(r.payload->>'reviewer') NOT IN ('', '—', 'UNASSIGNED')
  AND s."status" <> 'DRAFT'
  AND f."code" NOT LIKE 'SF-HANDOFF-%'
  AND NOT EXISTS (SELECT 1 FROM "FormReview" v WHERE v."submissionId" = s."id");
