-- Reset and invite links used to be written in full to the server log, so every link issued so far stops working.
-- Accounts and employee links are not touched. An expired invite can be sent again.
UPDATE "PasswordResetToken" SET "expiresAt" = now() AT TIME ZONE 'UTC'
WHERE "usedAt" IS NULL AND "expiresAt" > now() AT TIME ZONE 'UTC';

UPDATE "Invite" SET "status" = 'EXPIRED', "updatedAt" = now() AT TIME ZONE 'UTC'
WHERE "status" = 'PENDING';
