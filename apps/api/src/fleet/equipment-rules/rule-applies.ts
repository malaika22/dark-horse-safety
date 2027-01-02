import type { Prisma } from '@prisma/client';
import { jobTypeNames } from '../../forms/required-forms';

export type OverrideRow = {
  customerId: string;
  customerName: string;
  qty: number;
  standardQty: number;
};

export function overridesOf(value: Prisma.JsonValue | null): OverrideRow[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => x && typeof x === 'object')
    .map((x) => {
      const row = x as Record<string, unknown>;
      return {
        customerId: String(row.customerId ?? ''),
        customerName: String(row.customerName ?? ''),
        qty: Number(row.qty ?? 1) || 1,
        standardQty: Number(row.standardQty ?? 1) || 1,
      };
    });
}

/** The job's types, ";"-joined. A job made in the app keeps its type in `category`; on an imported one that is the kind of form. */
export const typeOfJob = (job: { jobType: string | null; category: string | null; recordKind: string | null }) => job.jobType || (job.recordKind ? null : job.category);

/** True when one of the work order's ";"-joined job types is the rule's. The client's STANBY and STANDBY are one. */
export function ruleAppliesTo(
  ruleJobType: string,
  workOrderJobType: string | null,
) {
  const [want] = jobTypeNames(ruleJobType);
  return want !== undefined && jobTypeNames(workOrderJobType).includes(want);
}
