-- CreateTable
CREATE TABLE "RestrictedRecord" (
    "id" TEXT NOT NULL,
    "dataset" TEXT NOT NULL,
    "recordKey" TEXT NOT NULL,
    "personKey" TEXT,
    "keyId" TEXT NOT NULL,
    "iv" BYTEA NOT NULL,
    "tag" BYTEA NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RestrictedRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RestrictedRecord_dataset_recordKey_key" ON "RestrictedRecord"("dataset", "recordKey");

-- CreateIndex
CREATE INDEX "RestrictedRecord_personKey_idx" ON "RestrictedRecord"("personKey");
