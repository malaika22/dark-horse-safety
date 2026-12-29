import { randomUUID } from 'crypto';
import type { PrismaService } from '../../prisma/prisma.service';
import { asciiSafe } from './fleet.util';

/** An asset code as every fleet record keys it. */
export const assetKey = (code: string) => asciiSafe(code.trim().toUpperCase());

/**
 * Where an asset is kept now and the name given to it in the app, from the asset itself. A client's inspection,
 * calibration or repair keeps the truck and the label written on it, so a screen that needs today's asks here.
 */
export type AssetNow = { truck: string | null; name: string | null };

export async function assetsNow(
  prisma: PrismaService,
  codes: string[],
): Promise<Map<string, AssetNow>> {
  const keys = [...new Set(codes.map(assetKey))];
  if (!keys.length) return new Map();
  const rows = await prisma.$queryRaw<
    Array<{ code: string; truck: string | null; name: string | null }>
  >`
    SELECT upper(trim("assetCode")) AS code,
           upper(COALESCE(NULLIF(trim(profile->>'home'), ''), NULLIF(trim(profile->>'current_truck'), ''))) AS truck,
           NULLIF(upper(trim(profile->>'name')), '') AS name
    FROM "FleetAssetProfile" WHERE upper(trim("assetCode")) = ANY(${keys}::text[])`;
  return new Map(
    rows.map((row) => [
      assetKey(row.code),
      // Some app writes store the number as the name; that is not a name.
      {
        truck: row.truck && asciiSafe(row.truck),
        name: row.name && row.name !== row.code ? asciiSafe(row.name) : null,
      },
    ]),
  );
}

export const assetNow = async (
  prisma: PrismaService,
  code: string,
): Promise<AssetNow> =>
  (await assetsNow(prisma, [code])).get(assetKey(code)) ?? {
    truck: null,
    name: null,
  };

/** The assets kept on trucks or places whose name has this text. */
export async function assetsKeptOn(
  prisma: PrismaService,
  place: string,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ code: string }>>`
    SELECT "assetCode" AS code FROM "FleetAssetProfile"
    WHERE strpos(upper(COALESCE(NULLIF(trim(profile->>'home'), ''), trim(profile->>'current_truck'))), ${place.trim().toUpperCase()}) > 0`;
  return rows.map((row) => row.code);
}

/** Puts the asset on a truck or place. Every fleet screen reads this, so no record of the asset has to change. */
export async function setAssetHome(
  prisma: PrismaService,
  code: string,
  home: string,
) {
  await prisma.$executeRaw`
    INSERT INTO "FleetAssetProfile" (id, "assetCode", profile, "updatedAt")
    VALUES (${randomUUID()}, ${assetKey(code)}, jsonb_build_object('home', ${asciiSafe(home.trim().toUpperCase())}::text), NOW())
    ON CONFLICT ("assetCode") DO UPDATE SET profile = "FleetAssetProfile".profile || EXCLUDED.profile, "updatedAt" = NOW()`;
}
