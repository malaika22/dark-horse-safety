-- Handoff v8.7: legacy sales reps stay names (no logins), so account and quote owners are stored as names.
-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "accountOwnerName" TEXT;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "ownerName" TEXT;
