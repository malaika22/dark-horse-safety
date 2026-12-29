-- Miles driven and extra charges the technician enters at closeout. NULL = not entered.
ALTER TABLE "CloseoutReview" ADD COLUMN "mileage" DECIMAL(8,1),
ADD COLUMN "extraCosts" JSONB;
