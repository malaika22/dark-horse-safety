import type { FormDecision, FormReview } from '@prisma/client';
import { requiredWith, type MobileDefinition, type MobileField } from '../mobile/mobile-form-schema';

export type ReviewState = 'WAITING' | FormDecision;
type Decision = Pick<FormReview, 'round' | 'decision' | 'reason' | 'decidedAt' | 'decidedByName' | 'endedAt'> & Partial<Pick<FormReview, 'sections'>>;

/** Where a filed form stands, from all decisions on it. Nobody decided yet, or it was sent again: WAITING. */
export function reviewOf<T extends Decision>(decisions: T[]) {
  const standing = decisions.find((row) => !row.endedAt) ?? null;
  return {
    state: (standing?.decision ?? 'WAITING') as ReviewState,
    round: standing?.round ?? Math.max(0, ...decisions.map((row) => row.round)) + 1,
    standing,
  };
}

/** Every round, newest first: when its answers came in, and what the office decided on them. */
export function roundsOf(decisions: Decision[], filedAt: Date | null) {
  const inOrder = [...decisions].sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime());
  return Array.from({ length: reviewOf(decisions).round }, (_, index) => {
    const round = index + 1;
    return {
      round,
      // It was sent again at the moment the return before it ended.
      sentAt: round === 1 ? filedAt : (inOrder.find((row) => row.round === index && row.decision === 'RETURNED')?.endedAt ?? null),
      decisions: inOrder
        .filter((row) => row.round === round)
        .map((row) => ({ decision: row.decision, reason: row.reason, sections: row.sections ?? [], decidedBy: row.decidedByName, decidedAt: row.decidedAt })),
    };
  }).reverse();
}

export type SectionState = 'COMPLETE' | 'NEEDS_CORRECTION' | 'NOT_SIGNED' | 'INCOMPLETE';

/** Each section of a filed form and how it stands. `toCorrect`: the sections the office returned it for. */
export function sectionStates(definition: MobileDefinition, values: Record<string, unknown>, toCorrect: string[]) {
  const shown = ({ displayOnly, visibleWhen }: MobileField) => !displayOnly && (!visibleWhen || values[visibleWhen.field] === visibleWhen.equals);
  const blank = (value: unknown) => value == null || value === '' || (Array.isArray(value) && !value.length);
  const required = requiredWith(definition.sections.flatMap((section) => section.fields), values);
  return definition.sections.flatMap(({ key, title, fields }) => {
    const asked = fields.filter(shown);
    if (!asked.length) return [];
    const missing = asked.filter((field) => required(field) && blank(values[field.key]));
    const state: SectionState = toCorrect.includes(key)
      ? 'NEEDS_CORRECTION'
      : missing.some((field) => field.type === 'SIGNATURE') ? 'NOT_SIGNED' : missing.length ? 'INCOMPLETE' : 'COMPLETE';
    return [{ key, title, state }];
  });
}

/** The sections of a return with their titles, in the order of the form. */
export const sectionsOf = (definition: MobileDefinition, keys: string[] = []) =>
  definition.sections.filter((section) => keys.includes(section.key)).map(({ key, title }) => ({ key, title }));

/** What the phone gets with a filed form: `reason` is why it came back or the note of an approval, `decidedBy` who in the office decided. */
export function phoneReview(decisions: Decision[]) {
  const { state, round, standing } = reviewOf(decisions);
  return { state, round, reason: standing?.reason ?? null, decidedAt: standing?.decidedAt ?? null, decidedBy: standing?.decidedByName ?? null };
}

/** Why the decision can't be made any more, or null. `seen` and `round` are what the person had on the screen. */
export function tooLate(review: ReturnType<typeof reviewOf>, seen: ReviewState, round = review.round): string | null {
  if (review.state === seen && review.round === round) return null;
  if (!review.standing || (review.state === seen && review.state === 'RETURNED'))
    return 'The technician sent this form again while you had it open. Check it again before you decide.';
  return review.state === 'APPROVED'
    ? `${review.standing.decidedByName} already approved this form.`
    : `${review.standing.decidedByName} already returned this form. It waits for the technician.`;
}
