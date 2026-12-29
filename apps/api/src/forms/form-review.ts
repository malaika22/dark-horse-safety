import type { FormDecision, FormReview } from '@prisma/client';

export type ReviewState = 'WAITING' | FormDecision;
type Decision = Pick<FormReview, 'round' | 'decision' | 'reason' | 'decidedAt' | 'decidedByName' | 'endedAt'>;

/** Where a filed form stands, from all decisions on it. Nobody decided yet, or it was sent again: WAITING. */
export function reviewOf<T extends Decision>(decisions: T[]) {
  const standing = decisions.find((row) => !row.endedAt) ?? null;
  return {
    state: (standing?.decision ?? 'WAITING') as ReviewState,
    round: standing?.round ?? Math.max(0, ...decisions.map((row) => row.round)) + 1,
    standing,
  };
}

/** What the phone gets with a filed form: `reason` is why it came back. */
export function phoneReview(decisions: Decision[]) {
  const { state, round, standing } = reviewOf(decisions);
  return { state, round, reason: standing?.reason ?? null, decidedAt: standing?.decidedAt ?? null };
}

/** Why the decision can't be made any more, or null. `seen` is the state the person had on the screen. */
export function tooLate(review: ReturnType<typeof reviewOf>, seen: ReviewState): string | null {
  if (review.state === seen) return null;
  if (!review.standing) return 'The technician sent this form again while you had it open. Check it again before you decide.';
  return review.state === 'APPROVED'
    ? `${review.standing.decidedByName} already approved this form.`
    : `${review.standing.decidedByName} already returned this form. It waits for the technician.`;
}
