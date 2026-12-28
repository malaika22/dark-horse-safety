import type { Prisma } from '@prisma/client';

/** One step of a form correction. Kept oldest first in FormCorrectionRequest.resubmission.history; never rewritten. */
export type CorrectionEvent = {
  type: 'REQUESTED' | 'RESUBMITTED' | 'NEEDS_INFO' | 'APPROVED' | 'REJECTED';
  by: string;
  /** ISO time */
  when: string;
  /** The reviewer's reason or instructions, or the technician's note. */
  note: string | null;
  /** RESUBMITTED only: that version of the answers, keyed by field id. */
  version?: string;
  values?: Record<string, unknown>;
};

type CorrectionRow = {
  resubmission: Prisma.JsonValue | null;
  requestedBy: string;
  createdAt: Date;
  issueFlagged: string;
  correctionInstruction: string;
};

const objectOf = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

/** Stored history; a row from before history was kept starts with its request and its one saved resubmission. */
export function correctionHistory(row: CorrectionRow): CorrectionEvent[] {
  const stored = objectOf(row.resubmission);
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  if (Array.isArray(stored.history)) return stored.history as CorrectionEvent[];
  const events: CorrectionEvent[] = [
    {
      type: 'REQUESTED',
      by: row.requestedBy,
      when: row.createdAt.toISOString(),
      note: `${row.issueFlagged} - ${row.correctionInstruction}`,
    },
  ];
  if (stored.version)
    events.push({
      type: 'RESUBMITTED',
      by: text(stored.resubmittedBy),
      when: text(stored.submitted),
      note: text(stored.note) || null,
      version: text(stored.version),
      values: objectOf(stored.values),
    });
  return events;
}

/** The resubmission column with one more step; `latest` replaces the current resubmission's own fields. */
export function withCorrectionEvent(
  row: CorrectionRow,
  event: CorrectionEvent,
  latest: Record<string, unknown> = {},
) {
  return {
    ...objectOf(row.resubmission),
    ...latest,
    history: [...correctionHistory(row), event],
  } as Prisma.InputJsonValue;
}

export type CorrectionAnswer = {
  key: string;
  question: string;
  original: string | null;
  /** null when the answer was cleared (changed) or not sent again (not changed). */
  corrected: string | null;
  changed: boolean;
};

function answerText(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'boolean') return v ? 'YES' : 'NO';
  if (Array.isArray(v)) return v.map(answerText).filter(Boolean).join(', ') || null;
  if (typeof v === 'object' && 'contentBase64' in v) return 'FILE ATTACHED';
  return typeof v === 'string' ? v : JSON.stringify(v);
}

/** Question → original → corrected, in form order; answers the form has no question for come last. */
export function compareAnswers(
  questions: Map<string, string>,
  original: Record<string, unknown> | null,
  corrected: Record<string, unknown>,
): CorrectionAnswer[] {
  const keys = new Set([
    ...questions.keys(),
    ...Object.keys(original ?? {}),
    ...Object.keys(corrected),
  ]);
  return [...keys]
    .map((key) => {
      const before = answerText(original?.[key]);
      const after = answerText(corrected[key]);
      return {
        key,
        question: questions.get(key) || key.replace(/_/g, ' '),
        original: before,
        corrected: after,
        // Without the original form there is nothing to compare with.
        changed: original !== null && key in corrected && before !== after,
      };
    })
    .filter((a) => a.original !== null || a.corrected !== null);
}
