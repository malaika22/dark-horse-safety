-- Fleet unaccounted equipment: a replacement value only when someone gave one (the client register has none),
-- and who last recorded the asset (register "Last Inspected By"), kept apart from the holder.
ALTER TABLE "UnaccountedAsset" ALTER COLUMN "replacementValue" DROP NOT NULL;
ALTER TABLE "UnaccountedAsset" ADD COLUMN IF NOT EXISTS "lastSeenBy" TEXT;
