import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Origin = { source: string; importKey?: string | null };

/** From the client's timesheets. An import key marks one even when an earlier edit changed its source. */
export const isClientRow = (row: Origin) =>
  row.source === 'IMPORTED' || Boolean(row.importKey);

/** The same rule in a query: only the entries made in the app. */
export const APP_ENTRY = {
  importKey: null,
  source: { not: 'IMPORTED' },
} satisfies Prisma.TimeEntryWhereInput;

/** Client records are read-only on every write route. */
export function refuseClientRow(row: Origin) {
  if (isClientRow(row))
    throw new ConflictException({
      code: 'CLIENT_RECORD',
      message:
        "This time entry is from the client's timesheet. It is read-only.",
    });
}
