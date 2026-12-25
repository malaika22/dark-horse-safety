-- HandoffRecord: the unique (dataset, "recordKey") index already serves lookups by dataset, so the separate one only took space.
DROP INDEX IF EXISTS "HandoffRecord_dataset_idx";
