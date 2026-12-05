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

/** Photos already indexed for this work order code. The index stores keys, not files. */
export async function linkedWorkOrderPhotos(
  prisma: PrismaService,
  workOrderCode: string,
): Promise<LinkedPhoto[]> {
  const code = workOrderCode.trim();
  if (!code) return [];
  const row = await prisma.handoffRecord.findUnique({
    where: { dataset_recordKey: { dataset: 'media_wo', recordKey: code } },
  });
  if (!row || !Array.isArray(row.payload)) return [];
  const photos: LinkedPhoto[] = [];
  for (const item of row.payload) {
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
