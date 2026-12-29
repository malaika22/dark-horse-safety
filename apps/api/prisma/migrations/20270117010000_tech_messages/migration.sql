-- Messages from technicians (P7-S10): who handled one, with a note, and every answer to it. Additive; what was sent
-- before this is open until someone handles it.
ALTER TABLE "SupervisorMessage"
  ADD COLUMN "doneAt" TIMESTAMP(3),
  ADD COLUMN "doneByName" TEXT,
  ADD COLUMN "doneNote" TEXT;
CREATE INDEX "SupervisorMessage_workOrderId_idx" ON "SupervisorMessage"("workOrderId");

ALTER TABLE "HomeLocationChangeRequest" ADD COLUMN "decisionNote" TEXT;
ALTER TABLE "LocationAccessRequest" ADD COLUMN "decisionNote" TEXT;

CREATE TABLE "SupervisorMessageReply" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupervisorMessageReply_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SupervisorMessageReply_messageId_createdAt_idx" ON "SupervisorMessageReply"("messageId", "createdAt");
ALTER TABLE "SupervisorMessageReply" ADD CONSTRAINT "SupervisorMessageReply_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "SupervisorMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
