-- What was already emailed (report runs, alerts), so nothing goes out twice. Additive.
CREATE TABLE "SentMark" (
    "key" TEXT NOT NULL,
    "problem" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SentMark_pkey" PRIMARY KEY ("key")
);

-- The bell always showed time corrections, whatever the switch said. The switch works now, so it starts as on.
UPDATE "NotificationPreference" SET "inApp" = true WHERE "code" = 'NP-02';
