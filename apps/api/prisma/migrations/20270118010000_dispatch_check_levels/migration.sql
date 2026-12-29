-- Empty: every check of dispatch works as it does by default (operations/dispatch/check-levels.ts).
ALTER TABLE "GlobalDefaults" ADD COLUMN "dispatchChecks" JSONB;
