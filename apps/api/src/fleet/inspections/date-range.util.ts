import { BadRequestException } from '@nestjs/common';
import { yardDayRangeWhere } from '../../common/utils/yard-time.util';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "`field` falls on a yard day from `from` to `to`" (inclusive, either end optional), so a "to" day keeps
 * the records later that day and client rows stored as UTC-midnight days stay on their own day.
 */
export function yardRangeWhere(field: string, from?: string, to?: string) {
  const f = from?.trim().slice(0, 10);
  const t = to?.trim().slice(0, 10);
  if (!f && !t) return null;
  for (const v of [f, t]) {
    if (v && !YMD.test(v)) throw new BadRequestException(`Invalid date: ${v}`);
  }
  return yardDayRangeWhere(field, f || '1900-01-01', t || '2999-12-31');
}
