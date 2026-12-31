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
        .map((row) => ({ decision: row.decision, reason: row.reason, decidedBy: row.decidedByName, decidedAt: row.decidedAt })),
    };
  }).reverse();
}

/** What the phone gets with a filed form: `reason` is why it came back, `decidedBy` who in the office decided. */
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
