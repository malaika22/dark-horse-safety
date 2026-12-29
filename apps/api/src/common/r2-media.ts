import type { PrismaService } from '../prisma/prisma.service';

/** Public development URL for bucket dhs-gocanvas-media. Override with R2_PUBLIC_BASE_URL. */
const DEFAULT_PUBLIC_BASE = 'https://pub-d677afd744524026bd18943715cd39ed.r2.dev';

export type LinkedPhoto = {
  url: string;
  kind: string | null;
  formName: string | null;
  columnName: string | null;
  /** Set for photos indexed on a work order; when and where are known only for photos taken in the mobile app. */
  id?: string;
  capturedAt?: Date | null;
  lat?: number | null;
  lng?: number | null;
};

function publicBase() {
  return (process.env.R2_PUBLIC_BASE_URL?.trim() || DEFAULT_PUBLIC_BASE).replace(/\/+$/, '');
}

/** A signature is the signer's sign-off on a form, not a picture of the record. Hot work permits call theirs "TECHNICIAN #1". */
export const notSignature = (photo: LinkedPhoto) =>
  photo.kind !== 'signature' && !/SIGNATURE|TECHNICIAN #\d/i.test(photo.columnName ?? '');

/** Public URL for a standard job photo. Restricted keys and anything outside media/ stay unlinked. */
export function r2ObjectUrl(storageKey: string | null | undefined): string | null {
  if (!storageKey) return null;
  const key = String(storageKey).trim().replace(/^\/+/, '');
  if (!key.startsWith('media/') || key.startsWith('media-restricted/')) return null;
  if (key.includes('..') || key.includes('\\') || key.includes('?')) return null;
  const path = key.split('/').map((part) => encodeURIComponent(part)).join('/');
  return `${publicBase()}/${path}`;
}

/** Photos the mobile app adds to a job are stored by UploadsService under this folder. */
export const JOB_PHOTO_PREFIX = 'uploads/mobile/jobs/';

const r2Uploads = () =>
  ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].every((name) => process.env[name]?.trim());

/** URL of a WorkOrderPhoto: an indexed media/ key, or a photo the mobile app uploaded. */
export function workOrderPhotoUrl(storageKey: string): string | null {
  if (!storageKey.startsWith(JOB_PHOTO_PREFIX)) return r2ObjectUrl(storageKey);
  if (storageKey.includes('..') || storageKey.includes('\\') || storageKey.includes('?')) return null;
  const path = storageKey.split('/').map(encodeURIComponent).join('/');
  return r2Uploads() ? `${publicBase()}/${path}` : `/${path}`;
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

/** Compact payload written by load-handoff-media-ties.cjs: { labels: [[form, column, kind]], photos: [[file, labelIndex]] }. */
function photosFromCompact(payload: { labels?: unknown; photos?: unknown }): LinkedPhoto[] {
  const labels = Array.isArray(payload.labels) ? (payload.labels as unknown[][]) : [];
  if (!Array.isArray(payload.photos)) return [];
  return (payload.photos as unknown[][]).flatMap(([file, label]) => {
    const url = typeof file === 'string' ? r2ObjectUrl(`media/${file}`) : null;
    const [form, column, kind] = labels[Number(label)] ?? [];
    return url ? [{ url, kind: text(kind), formName: text(form), columnName: text(column) }] : [];
  });
}

function photosFromPayload(payload: unknown): LinkedPhoto[] {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) return photosFromCompact(payload);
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
  const linked = await prisma.workOrderPhoto.findMany({
    where: { workOrder: { code: { in: keys } } },
    select: { id: true, storageKey: true, kind: true, formName: true, columnName: true, capturedAt: true, lat: true, lng: true, workOrder: { select: { code: true } } },
    orderBy: { storageKey: 'asc' },
  });
  const indexed = new Set<string>();
  for (const row of linked) {
    const url = workOrderPhotoUrl(row.storageKey);
    if (!url) continue;
    if (!row.storageKey.startsWith(JOB_PHOTO_PREFIX)) indexed.add(row.workOrder.code);
    const list = map.get(row.workOrder.code) ?? [];
    list.push({ id: row.id, url, kind: row.kind, formName: row.formName, columnName: row.columnName, capturedAt: row.capturedAt, lat: row.lat, lng: row.lng });
    map.set(row.workOrder.code, list);
  }
  // Until the startup loader has filled WorkOrderPhoto, read the handoff index directly.
  const missing = keys.filter((key) => !indexed.has(key));
  if (!missing.length) return map;
  const rows = await prisma.handoffRecord.findMany({
    where: { dataset: 'media_wo', recordKey: { in: missing } },
  });
  // A photo added from the mobile app must not hide the job's own files.
  for (const row of rows) map.set(row.recordKey, [...photosFromPayload(row.payload), ...(map.get(row.recordKey) ?? [])]);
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

/** Every record's photos for one seed table (e.g. dhs_safety_seed), keyed by record id. */
export async function recordPhotosMap(prisma: PrismaService, targetTable: string): Promise<Map<string, LinkedPhoto[]>> {
  const prefix = `${targetTable}|`;
  const rows = await prisma.handoffRecord.findMany({
    where: { dataset: 'media_record', recordKey: { startsWith: prefix } },
    select: { recordKey: true, payload: true },
  });
  return new Map(rows.map((row) => [row.recordKey.slice(prefix.length), photosFromPayload(row.payload)]));
}

/** Photos of several records of one seed table, keyed by record id. */
export async function linkedRecordPhotosFor(
  prisma: PrismaService,
  targetTable: string,
  targetIds: string[],
): Promise<Map<string, LinkedPhoto[]>> {
  const rows = targetIds.length
    ? await prisma.handoffRecord.findMany({
        where: { dataset: 'media_record', recordKey: { in: targetIds.map((id) => `${targetTable}|${id}`) } },
        select: { recordKey: true, payload: true },
      })
    : [];
  return new Map(rows.map((row) => [row.recordKey.slice(targetTable.length + 1), photosFromPayload(row.payload)]));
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
