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

function snapshot() {
  baseline.clear();
  for (const c of collections) for (const [key, value] of c.rows()) baseline.set(slot(c.kind, key), JSON.stringify(value));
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

/** Writes every record that changed since the last save. Runs one at a time. */
export function saveChanges(prisma: PrismaService) {
  const run = queue.then(async () => {
    await loaded;
    if (state !== 'ready') throw new ServiceUnavailableException("Safety data didn't load, so changes can't be saved. Try again shortly.");
    const changed: Array<{ kind: string; recordKey: string; json: string; value: unknown }> = [];
    for (const c of collections) {
      for (const [recordKey, value] of c.rows()) {
        const json = JSON.stringify(value);
        if (baseline.get(slot(c.kind, recordKey)) !== json) changed.push({ kind: c.kind, recordKey, json, value });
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
    for (const row of changed) baseline.set(slot(row.kind, row.recordKey), row.json);
    return changed.length;
  });
  queue = run.catch(() => undefined);
  return run;
}
