import type { PrismaService } from '../prisma/prisma.service';

/** Public development URL for bucket dhs-gocanvas-media. Override with R2_PUBLIC_BASE_URL. */
const DEFAULT_PUBLIC_BASE = 'https://pub-d677afd744524026bd18943715cd39ed.r2.dev';

export type LinkedPhoto = {
  url: string;
  kind: string | null;
  formName: string | null;
  columnName: string | null;
};

function publicBase() {
  return (process.env.R2_PUBLIC_BASE_URL?.trim() || DEFAULT_PUBLIC_BASE).replace(/\/+$/, '');
}

/** Public URL for a standard job photo. Restricted keys and anything outside media/ stay unlinked. */
export function r2ObjectUrl(storageKey: string | null | undefined): string | null {
  if (!storageKey) return null;
  const key = String(storageKey).trim().replace(/^\/+/, '');
  if (!key.startsWith('media/') || key.startsWith('media-restricted/')) return null;
  if (key.includes('..') || key.includes('\\') || key.includes('?')) return null;
  const path = key.split('/').map((part) => encodeURIComponent(part)).join('/');
  return `${publicBase()}/${path}`;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function isLinkedPhotoUrl(url: string): boolean {
  return url.startsWith(`${publicBase()}/media/`);
}

/** Files uploaded through UploadsService when R2 is configured (uploads/ prefix). */
export function isStoredUploadUrl(url: string): boolean {
  return url.startsWith(`${publicBase()}/uploads/`);
}

function photosFromPayload(payload: unknown): LinkedPhoto[] {
  if (!Array.isArray(payload)) return [];
  const photos: LinkedPhoto[] = [];
  for (const item of payload) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const url = r2ObjectUrl(text(record.storage_key));
    if (!url) continue;
    photos.push({
      url,
      kind: text(record.kind),
      formName: text(record.form_name),
      columnName: text(record.column_name),
    });
  }
  return photos;
}

/** Photos already indexed for these work order codes. The index stores keys, not files. */
export async function linkedWorkOrderPhotosMap(
  prisma: PrismaService,
  workOrderCodes: string[],
): Promise<Map<string, LinkedPhoto[]>> {
  const keys = [...new Set(workOrderCodes.map((code) => code.trim()).filter(Boolean))];
  const map = new Map<string, LinkedPhoto[]>();
  if (!keys.length) return map;
  const rows = await prisma.handoffRecord.findMany({
    where: { dataset: 'media_wo', recordKey: { in: keys } },
  });
  for (const row of rows) map.set(row.recordKey, photosFromPayload(row.payload));
  return map;
}

/** Photos already indexed for this work order code. */
export async function linkedWorkOrderPhotos(
  prisma: PrismaService,
  workOrderCode: string,
): Promise<LinkedPhoto[]> {
  const map = await linkedWorkOrderPhotosMap(prisma, [workOrderCode]);
  return map.get(workOrderCode.trim()) ?? [];
}

/** Photos captured on one form. A form with no named match gets none of the job's other photos. */
export function photosForForm(photos: LinkedPhoto[], formTitle: string): LinkedPhoto[] {
  const title = formTitle.trim().toLowerCase();
  if (!title) return [];
  return photos.filter((photo) => {
    const name = (photo.formName ?? '').trim().toLowerCase();
    return Boolean(name) && (name.includes(title) || title.includes(name));
  });
}

/** Photos tied to a non-work-order record (fleet asset, incident, audit, ...). Key: `<target_table>|<target_id>`. */
export async function linkedRecordPhotos(
  prisma: PrismaService,
  targetTable: string,
  targetId: string,
): Promise<LinkedPhoto[]> {
  const row = await prisma.handoffRecord.findFirst({
    where: { dataset: 'media_record', recordKey: `${targetTable}|${targetId}` },
  });
  return photosFromPayload(row?.payload);
}
