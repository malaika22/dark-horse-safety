import { createHash } from 'crypto';
import { brotliCompressSync, brotliDecompressSync, constants } from 'zlib';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * The safety screens work on in-memory collections (seed data, then the
 * handoff tables loaded at boot). This saves every record a request changed
 * to the SafetyRecord table and lays those rows back over the collections on
 * the next boot, so edits survive restarts and deploys.
 *
 * A collection lists its records as [key, value]; `apply` merges saved records
 * back in (replace by key, add the ones that aren't there).
 */
type Collection = {
  kind: string;
  rows(): Array<[string, unknown]>;
  apply(saved: Map<string, unknown>): void;
};

const collections: Collection[] = [];

export function registerArray<T>(
  kind: string,
  get: () => T[],
  set: (rows: T[]) => void,
  key: (row: T) => string = (row) => (row as { id: string }).id,
) {
  collections.push({
    kind,
    rows: () => get().map((row) => [key(row), row]),
    apply: (saved) => {
      const current = get();
      const seen = new Set<string>();
      const merged = current.map((row) => {
        const k = key(row);
        seen.add(k);
        return saved.has(k) ? (saved.get(k) as T) : row;
      });
      // Records created by users aren't in the seed or handoff data; newest first, like the create paths.
      const added = [...saved.entries()].filter(([k]) => !seen.has(k)).map(([, v]) => v as T);
      set([...added.reverse(), ...merged]);
    },
  });
}

export function registerMap<T>(kind: string, get: () => Record<string, T>) {
  collections.push({
    kind,
    rows: () => Object.entries(get()),
    apply: (saved) => {
      const target = get();
      for (const [k, v] of saved) target[k] = v as T;
    },
  });
}

export function registerObject<T>(kind: string, get: () => T | null, set: (value: T) => void) {
  collections.push({
    kind,
    rows: () => {
      const value = get();
      return value == null ? [] : [['current', value]];
    },
    apply: (saved) => {
      if (saved.has('current')) set(saved.get('current') as T);
    },
  });
}

const baseline = new Map<string, string>();
let state: 'loading' | 'ready' | 'failed' = 'loading';
let markLoaded!: () => void;
const loaded = new Promise<void>((resolve) => (markLoaded = resolve));
let queue: Promise<unknown> = Promise.resolve();

const slot = (kind: string, key: string) => `${kind}\u0000${key}`;
// A digest of each record, not its JSON: keeping every record's JSON a second time was half the Safety memory.
const digest = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('base64');

function snapshot() {
  baseline.clear();
  for (const c of collections) for (const [key, value] of c.rows()) baseline.set(slot(c.kind, key), digest(value));
}

/** Call once after the handoff data is in place. */
export async function restoreSaved(prisma: PrismaService) {
  try {
    const rows = await prisma.safetyRecord.findMany({ orderBy: { updatedAt: 'asc' } });
    for (const c of collections) {
      const saved = new Map(rows.filter((row) => row.kind === c.kind).map((row) => [row.recordKey, row.payload as unknown]));
      if (saved.size) c.apply(saved);
    }
    snapshot();
    state = 'ready';
    return rows.length;
  } catch (error) {
    // Saving without the earlier edits loaded would overwrite them, so writes are refused instead.
    state = 'failed';
    throw error;
  } finally {
    markLoaded();
  }
}

/** Runs `fn` after pending saves and holds later saves until it ends, e.g. a reload that swaps the collections. */
export function exclusive<T>(fn: () => Promise<T>) {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Waits out a load or reload, which swaps the collections: a change made in the middle of one would be lost even though
 * the sender was told it was saved. Refuses the change when the saved records are not in.
 */
export async function readyForChanges() {
  // The load at start-up is queued before the first request comes in.
  await queue;
  if (state === 'failed') throw new ServiceUnavailableException("Safety data didn't load, so changes can't be saved. Try again shortly.");
}

/** Writes every record that changed since the last save. Runs one at a time. */
export function saveChanges(prisma: PrismaService) {
  const run = queue.then(async () => {
    await loaded;
    if (state !== 'ready') throw new ServiceUnavailableException("Safety data didn't load, so changes can't be saved. Try again shortly.");
    const changed: Array<{ kind: string; recordKey: string; hash: string; value: unknown }> = [];
    for (const c of collections) {
      for (const [recordKey, value] of c.rows()) {
        const hash = digest(value);
        if (baseline.get(slot(c.kind, recordKey)) !== hash) changed.push({ kind: c.kind, recordKey, hash, value });
      }
    }
    if (!changed.length) return 0;
    await prisma.$transaction(
      changed.map(({ kind, recordKey, value }) =>
        prisma.safetyRecord.upsert({
          where: { kind_recordKey: { kind, recordKey } },
          create: { kind, recordKey, payload: value as Prisma.InputJsonValue },
          update: { payload: value as Prisma.InputJsonValue },
        }),
      ),
    );
    for (const row of changed) baseline.set(slot(row.kind, row.recordKey), row.hash);
    return changed.length;
  });
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Bulky detail fields kept out of the record and compressed (to about 40%), so the 16k permits and
 * 6k compliance documents fit in the instance's memory. The keys stay on the record as undefined: key order is
 * unchanged and the save baseline (JSON) leaves them out. A record edited later is made whole first (`whole`).
 */
const packed = new WeakMap<object, string>();

export function pack<T extends object>(row: T, keys: Array<keyof T>): T {
  const part: Partial<T> = {};
  for (const key of keys) {
    part[key] = row[key];
    row[key] = undefined as T[keyof T];
  }
  // As a latin1 string: a Buffer per record keeps a 16 KB compressor chunk (or a pool slab) alive, 3x to 30x the data.
  packed.set(row, brotliCompressSync(JSON.stringify(part), { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).toString('latin1'));
  return row;
}

function unpacked(row: object) {
  const data = packed.get(row);
  return data ? (JSON.parse(brotliDecompressSync(Buffer.from(data, 'latin1')).toString('utf8')) as object) : null;
}

/** The record with its detail, for an answer: a copy when it was packed; the stored record stays packed. */
export function full<T extends object>(row: T): T {
  const part = unpacked(row);
  return part ? { ...row, ...part } : row;
}

/** Puts the detail back on the stored record before an edit; it stays whole, and is saved whole, from then on. */
export function whole<T extends object>(row: T): T {
  const part = unpacked(row);
  if (part) {
    Object.assign(row, part);
    packed.delete(row);
  }
  return row;
}
