-- A home address typed by hand has no map pin.
ALTER TABLE "HomeLocationChangeRequest" ALTER COLUMN "lat" DROP NOT NULL;
ALTER TABLE "HomeLocationChangeRequest" ALTER COLUMN "lng" DROP NOT NULL;
