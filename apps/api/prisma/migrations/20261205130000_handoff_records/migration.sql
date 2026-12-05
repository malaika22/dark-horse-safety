-- Client handoff records (DHS v7.11). Operational tables are filled by the loader.

CREATE TABLE "HandoffRecord" (
    "id" TEXT NOT NULL,
    "dataset" TEXT NOT NULL,
    "recordKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HandoffRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HandoffRecord_dataset_recordKey_key" ON "HandoffRecord"("dataset", "recordKey");
CREATE INDEX "HandoffRecord_dataset_idx" ON "HandoffRecord"("dataset");

CREATE TABLE "HandoffLoad" (
    "id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "loadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "counts" JSONB NOT NULL,
    CONSTRAINT "HandoffLoad_pkey" PRIMARY KEY ("id")
);
