/**
 * CalendarSettings.outlookConnected defaults to true in the schema, so the live row says Outlook is connected although
 * the app stores no OAuth token or credential for any calendar provider (no such table or column exists). Sets both
 * flags false where they are true. Idempotent; deletes nothing. `run(prisma)` returns counts.
 */
async function run(prisma) {
  const outlookConnectedCleared = await prisma.$executeRaw`
    UPDATE "CalendarSettings" SET "outlookConnected" = false WHERE "outlookConnected" = true`;
  const googleConnectedCleared = await prisma.$executeRaw`
    UPDATE "CalendarSettings" SET "googleConnected" = false WHERE "googleConnected" = true`;
  return { outlookConnectedCleared, googleConnectedCleared };
}

module.exports = { run };
