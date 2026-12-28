import { PrismaService } from '../../prisma/prisma.service';

// Written like a phone number: (432)-555-0100, 432-555-0100, 432.555.0100. Plain digit runs stay serials.
const PHONE = /^(\+?1[\s.-]?)?(\(\d{3}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}$/;

export type SerialView = { serial: string | null; serialFlag: string | null };

/**
 * The serial to show. Candidates in order (stored serial, then the client's asset register); a value that is just
 * the asset code is no serial, and a phone-shaped one is masked to its last 4 and flagged, never shown.
 */
export function pickSerial(
  assetCode: string,
  ...candidates: Array<string | null | undefined>
): SerialView {
  let phone: string | null = null;
  for (const raw of candidates) {
    const value = String(raw ?? '').trim();
    if (!value || value.toUpperCase() === assetCode.trim().toUpperCase())
      continue;
    if (PHONE.test(value)) {
      phone ??= value;
      continue;
    }
    return { serial: value, serialFlag: null };
  }
  return phone
    ? {
        serial: `***${phone.replace(/\D/g, '').slice(-4)}`,
        serialFlag: 'LOOKS LIKE A PHONE NUMBER, NOT A SERIAL',
      }
    : { serial: null, serialFlag: null };
}

/** "Serial #" from the client's asset register (supp_ref_register_asset_register), by asset code. */
export async function registerSerials(prisma: PrismaService, codes: string[]) {
  if (!codes.length) return new Map<string, string>();
  const rows = await prisma.$queryRaw<
    Array<{ code: string; serial: string | null }>
  >`
    SELECT upper(payload->'fields'->>'Asset #') AS code, payload->'fields'->>'Serial #' AS serial FROM "HandoffRecord"
    WHERE dataset = 'supp_ref_register_asset_register' AND upper(payload->'fields'->>'Asset #') = ANY(${codes.map((c) => c.toUpperCase())})`;
  return new Map(
    rows.filter((r) => r.serial?.trim()).map((r) => [r.code, r.serial!.trim()]),
  );
}
