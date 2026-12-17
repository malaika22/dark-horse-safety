-- Safety: records changed in the dashboard, laid over seed/handoff data on boot

CREATE TABLE "SafetyRecord" (
    "kind" TEXT NOT NULL,
    "recordKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SafetyRecord_pkey" PRIMARY KEY ("kind","recordKey")
);
