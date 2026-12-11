import { BadRequestException } from '@nestjs/common';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Trimmed text, capped at `max`; rejects an empty value. */
export function required(value: unknown, label: string, max = 200) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required.`);
  if (text.length > max) throw new BadRequestException(`${label} must be ${max} characters or fewer.`);
  return text;
}

/** YYYY-MM-DD from the body, or today. */
export function isoDate(value: unknown) {
  if (value == null || value === '') return new Date().toISOString().slice(0, 10);
  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) {
    throw new BadRequestException('Date must be YYYY-MM-DD.');
  }
  return text;
}

/** "2026-06-13" → "JUN 13", the label the safety screens show. */
export function dayLabel(iso: string) {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
}

/** Next `${prefix}N` after the highest existing one with that prefix. */
export function nextId(prefix: string, ids: string[], floor: number, pad = 0) {
  const top = ids
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(prefix.length)))
    .filter((n) => Number.isInteger(n));
  return `${prefix}${String(Math.max(floor, ...top) + 1).padStart(pad, '0')}`;
}
