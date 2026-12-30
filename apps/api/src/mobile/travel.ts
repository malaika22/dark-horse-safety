import type { Prisma } from '@prisma/client';

type ExtraCost = { item: string; amount: number };

/** Null: not entered yet. The office's closeout page reads the same. */
export function travelOf(row: { mileage: Prisma.Decimal | null; extraCosts: Prisma.JsonValue }) {
  const extraCosts = Array.isArray(row.extraCosts) ? (row.extraCosts as ExtraCost[]) : null;
  return {
    mileage: row.mileage == null ? null : Number(row.mileage),
    mileageUnit: 'MI',
    extraCosts,
    extraCostsTotal: extraCosts && Math.round(extraCosts.reduce((sum, cost) => sum + cost.amount, 0) * 100) / 100,
  };
}
