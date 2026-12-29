-- Off: a missing before-work form only warns, as it does today.
ALTER TABLE "GlobalDefaults" ADD COLUMN "startNeedsForms" BOOLEAN NOT NULL DEFAULT false;
