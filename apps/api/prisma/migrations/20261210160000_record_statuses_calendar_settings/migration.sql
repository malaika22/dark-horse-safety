-- Settings: record status mappings + CRM connected calendar settings

CREATE TABLE "RecordStatusMapping" (
    "id" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "sourceValue" TEXT NOT NULL,
    "internalStatus" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RecordStatusMapping_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RecordStatusMapping_recordType_sourceValue_key" ON "RecordStatusMapping"("recordType", "sourceValue");
CREATE INDEX "RecordStatusMapping_sortOrder_idx" ON "RecordStatusMapping"("sortOrder");

CREATE TABLE "CalendarSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "outlookConnected" BOOLEAN NOT NULL DEFAULT true,
    "googleConnected" BOOLEAN NOT NULL DEFAULT false,
    "twoWaySync" BOOLEAN NOT NULL DEFAULT true,
    "showSalesActivities" BOOLEAN NOT NULL DEFAULT true,
    "includeFollowUps" BOOLEAN NOT NULL DEFAULT true,
    "defaultReminder" TEXT NOT NULL DEFAULT '15 min before',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CalendarSettings_pkey" PRIMARY KEY ("id")
);
