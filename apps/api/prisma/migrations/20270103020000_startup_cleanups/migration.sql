-- One-off clean-ups that services used to repeat at every server start. Each one matches only sample rows that
-- earlier builds seeded, by values the app cannot produce: no customer, job, ticket or person row is touched.
-- A clean-up must never stop the server from starting, so an error here undoes them all and is only reported.
DO $$
BEGIN
  -- Made-up form requests. The app's codes are FCR-<time> and AFR-M-<time>.
  DELETE FROM "FormCorrectionRequest" WHERE code ~ '^FCR-0[1-8]$';
  DELETE FROM "AdditionalFormRequest" WHERE code ~ '^AFR-0[1-8]$';

  -- Sample GPS flags. A real flag always comes from a clock-in, so it has a time entry.
  DELETE FROM "HrGpsFlag"
  WHERE "timeEntryId" IS NULL AND "geofenceFt" = 500 AND "eventType" IN ('CLOCK-IN', 'CLOCK-OUT')
    AND ("photoMeta" IS NULL OR "photoMeta" = 'ATTACHED . MOBILE')
    AND explanation IN (
      'Parked at lease road entrance; gate locked on arrival.',
      'Job pin outdated after pad move overnight.',
      'No GPS fix inside metal building; manual clock-in.',
      'Traffic delay on Hwy 191; arrived 22 min late.',
      'Clocked in at wrong well pad (adjacent lease).',
      'Staging area outside 500 ft geofence while waiting HSE.');

  -- RIG INSPECTION was seeded twice. The app only ever adds templates to OPERATIONS, which is the one kept.
  DELETE FROM "FormTemplate" WHERE name = 'RIG INSPECTION' AND category = 'PURCHASING';

  -- Made-up archived GoCanvas forms, while they still hold their exact sample version and count.
  -- Real imports have version GOCANVAS.
  DELETE FROM "ArchivedCanvas" WHERE (name, version, subs) IN (
    ('WORK ORDER (LEGACY)', 'GC V7', 186),
    ('WEEKLY TIMESHEET & REPORT', 'GC V4', 312),
    ('TIME OFF REQUEST', 'GC V2', 88),
    ('REPAIR / REPLACE REQUEST', 'GC V3', 41),
    ('TRUCK INSPECTION', 'GC V5', 220),
    ('TRUCK INVENTORY', 'GC V2', 96),
    ('TRAINING ROSTER', 'GC V3', 64),
    ('FIT TESTING FORM', 'GC V2', 120),
    ('SSE / TRAINING PACKET', 'GC V1', 47));

  -- Two default texts that claimed something untrue, while nobody has changed them.
  UPDATE "DataIntegration" SET badge = 'NOT CONNECTED', summary = 'NOT CONNECTED · NOTHING IS SENT TO NETSUITE YET'
  WHERE code = 'INT-02' AND summary = 'EXPORT ONLY · INVOICES AND SALES TICKETS OUT TO ACCOUNTING';
  UPDATE "BusinessRule" SET "statusLabel" = 'REVIEW', "updatedAt" = now() AT TIME ZONE 'UTC'
  WHERE code = 'BR-BLOCKING' AND "statusLabel" = '2 REVIEW';
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Start-up clean-ups skipped: %', SQLERRM;
END $$;
