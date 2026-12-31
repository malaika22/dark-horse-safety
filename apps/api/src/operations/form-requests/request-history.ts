import type { Prisma } from '@prisma/client';

export type HistoryEntry = { when: string; text: string; url?: string };

export function historyOf(value: Prisma.JsonValue | null): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => {
      const { when, text, url } = entry as Record<string, unknown>;
      const words = (part: unknown) => (typeof part === 'string' ? part : '');
      return { when: words(when), text: words(text), ...(words(url) ? { url: words(url) } : {}) };
    });
}

/** The phone writes "Requested by <name> — WORK STOPPED: <reason>" when the technician picked HIGH_WORK_STOPPED. The review list asks the same (review.service). */
export const isWorkStopped = (value: Prisma.JsonValue | null) => historyOf(value).some(({ text }) => /^Requested by .*? — WORK STOPPED: /.test(text));

export type RequestQuestion = { text: string; by: string; at: string; answer: { text: string; at: string; attachmentUrl: string | null } | null };
export type RequestDecision = { result: 'APPROVED' | 'DENIED'; by: string; at: string; note: string | null };

/** What the lines of the history say. The lines themselves are the record, so this also reads requests from before the phone needed it. */
export function readHistory(value: Prisma.JsonValue | null) {
  const attachments: Array<{ kind: 'PHOTO' | 'DOCUMENT'; url: string; at: string }> = [];
  const questions: RequestQuestion[] = [];
  let decision: RequestDecision | null = null;
  for (const { when: at, text, url } of historyOf(value)) {
    const attached = /^(Photo|Document) attached$/.exec(text);
    if (attached && url) attachments.push({ kind: attached[1] === 'Photo' && !/\.pdf$/i.test(url) ? 'PHOTO' : 'DOCUMENT', url, at });
    const asked = /^More info requested by (.*?): ([\s\S]*)$/.exec(text);
    if (asked) questions.push({ text: asked[2], by: asked[1], at, answer: null });
    const replied = /^Technician replied: ([\s\S]*?)(?: \(attachment saved\))?$/.exec(text);
    const open = questions.at(-1);
    if (replied && open && !open.answer) open.answer = { text: replied[1], at, attachmentUrl: url ?? null };
    const denied = /^Denied by (.*?): ([\s\S]*)$/.exec(text);
    if (denied) decision = { result: 'DENIED', by: denied[1], at, note: denied[2] };
    const approved = /^Approved by (.*?): [\s\S]*? added to \S+?(?:\. Note: ([\s\S]*))?$/.exec(text);
    if (approved) decision = { result: 'APPROVED', by: approved[1], at, note: approved[2] ?? null };
  }
  return { attachments, questions, decision };
}
