-- HR training round 2: a numeric score so the Score sort orders 140/140 above 98/130 (not text order).
-- Generated from "score", so it never needs writing and stays right for every record, imported or entered.
ALTER TABLE "TrainingRecord" ADD COLUMN IF NOT EXISTS "scoreValue" DOUBLE PRECISION GENERATED ALWAYS AS (
  CASE
    WHEN "score" ~ '^\s*[0-9]+(\.[0-9]+)?\s*/\s*[0-9]+(\.[0-9]+)?\s*$'
      THEN split_part("score", '/', 1)::double precision / NULLIF(split_part("score", '/', 2)::double precision, 0)
    WHEN "score" ~ '^\s*[0-9]+(\.[0-9]+)?\s*%?\s*$'
      THEN rtrim(btrim("score"), '%')::double precision / 100
  END
) STORED;
