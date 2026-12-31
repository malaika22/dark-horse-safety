-- For forms the office returns: the sections it wants corrected, and the technician's correction saved before it is sent. Only adds columns.
ALTER TABLE "FormReview" ADD COLUMN "sections" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "draft" JSONB;
