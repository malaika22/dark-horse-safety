import { maskFormAnswers, maskPhones } from '../../common/utils/mask-phones';
import { YARD_TZ, yardDayEnd, yardDayStart } from '../../common/utils/yard-time.util';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

/** "2026-09-25" → "SEP 25, 2026" (the records span 2020-2026, so the year is shown). */
export function permitDay(iso: unknown) {
  const m = text(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : '';
}

/** An instant as the yard clock reads it: "SEP 25, 2026 · 8:30 PM". */
export function yardStamp(iso: string) {
  const at = new Date(iso);
  const day = at.toLocaleDateString('en-US', { timeZone: YARD_TZ, month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
  return `${day} · ${at.toLocaleTimeString('en-US', { timeZone: YARD_TZ, hour: 'numeric', minute: '2-digit' })}`;
}

/** "08:30 PM" or "20:30" → minutes after midnight; null for anything else. */
function clockMinutes(value: string) {
  const m = value.trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)?$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0);
  }
  return hour > 23 || minute > 59 ? null : hour * 60 + minute;
}

/**
 * When a permit runs out, from the form: its day + expiration time in yard time, the next day when that time is before
 * the start (overnight), or the end of a typed date ("08/11/2023"). '' when the form gives no usable expiry.
 * Overnight and typed-date expiries are a client question.
 */
export function permitExpiresAt(date: unknown, start: unknown, expiry: unknown) {
  const typed = text(expiry).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (typed) return yardDayEnd(`${typed[3]}-${typed[1].padStart(2, '0')}-${typed[2].padStart(2, '0')}`).toISOString();
  const day = text(date).match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  const end = clockMinutes(text(expiry));
  if (!day || end === null) return '';
  const begin = clockMinutes(text(start));
  const minutes = end + (begin !== null && end < begin ? 1440 : 0);
  // shortcut: yard midnight + minutes, so on the two DST-change days a time after 2 AM is an hour off; fine for these.
  return new Date(yardDayStart(day).getTime() + minutes * 60_000).toISOString();
}

/** Active / expiring (within 24 h) right now, from the permit's own expiry; worked out per request, never stored. */
export function permitWindow(row: Pick<PermitRecord, 'expiresAt' | 'status'>, now = Date.now()) {
  const left = row.expiresAt ? Date.parse(row.expiresAt) - now : NaN;
  if (!(left > 0) || row.status === 'REJECTED') return { active: false, expiring: false, expiresIn: '' };
  const expiring = left <= 24 * 3_600_000;
  return { active: true, expiring, expiresIn: expiring ? `EXPIRES IN ${Math.floor(left / 3_600_000)}H ${Math.floor(left / 60_000) % 60}M` : '' };
}

// The ranges printed on the client's permit form ("O2 (19.5% - 23.5%)", "LEL (10%-20%)", ...). Whether these are the
// limits to flag a reading against is a client question; until then a reading past them is shown, not judged safe.
const GAS: Array<{ key: string; printed: string; ok: (n: number) => boolean }> = [
  { key: 'o2', printed: '19.5%-23.5%', ok: (n) => n >= 19.5 && n <= 23.5 },
  { key: 'lel', printed: '10%-20%', ok: (n) => n < 10 },
  { key: 'h2s', printed: '0-10 PPM', ok: (n) => n < 10 },
  { key: 'co', printed: '35-200 PPM', ok: (n) => n < 35 },
  { key: 'benzene', printed: '0-1 PPM', ok: (n) => n <= 1 },
  { key: 'norm', printed: '<50 UR/HR', ok: (n) => n < 50 },
];

/** One gas reading: its values, and "OUT OF LIMIT" when one is past the form's printed range (or "OVERLOAD"). */
export function gasReading(row: Record<string, unknown>, title: string): PermitCheck {
  const values = GAS.map((gas) => ({ ...gas, value: text(row[gas.key]) })).filter((gas) => gas.value);
  const outside: string[] = [];
  let unclear = false;
  for (const gas of values) {
    if (/^(n\/?a|none|-+)$/i.test(gas.value)) continue;
    const n = Number(gas.value.replace(/%|ppm/gi, '').trim());
    if (/over|^ol$/i.test(gas.value) || (Number.isFinite(n) && !gas.ok(n))) outside.push(`${gas.key.toUpperCase()} ${gas.value} (FORM ${gas.printed})`);
    else if (!Number.isFinite(n)) unclear = true;
  }
  const note = values.map((gas) => `${gas.key.toUpperCase()} ${gas.value}`).join(' · ');
  if (outside.length) return { title, note: `${note} · OUTSIDE THE FORM'S RANGE: ${outside.join(', ')}`, status: 'OUT OF LIMIT' };
  return { title, note, status: unclear ? 'NOT A NUMBER' : 'RECORDED' };
}

export type PermitCheck = { title: string; note: string; status: string };
export type PermitSection = { title: string; items: PermitCheck[] };

export type PermitRecord = {
  id: string;
  type: 'JSA' | 'PTW';
  wo: string;
  customer: string;
  location: string;
  job: string;
  submittedBy: string;
  submittedMeta: string;
  reviewer: string;
  reviewerMeta: string;
  date: string;
  dateOn: string;
  hazards: number;
  version: string;
  status: string;
  hardGate: boolean;
  expiring: boolean;
  expiry: string;
  active: boolean;
  technician: string;
  truck: string;
  submittedWhen: string;
  overridden: boolean;
  nonCompliant: boolean;
  overrideReason: string;
  fields: Array<{ label: string; value: string }>;
  sections: PermitSection[];
  signoffs: Array<{ name: string; role: string; meta: string; status: string }>;
  history: Array<{ title: string; meta: string; badge: string }>;
  priorOverrides: Array<{ title: string; meta: string }>;
  photos: Array<{ url: string; kind: string; columnName: string; name?: string }>;
  source?: string;
  /** When the permit's time on the form runs out (ISO instant), '' when the form gives none. */
  expiresAt?: string;
};

/** A permit for an answer: the phone numbers typed on the form as their last 4. A listed row has no detail (packed). */
export function maskPermit<T extends PermitRecord>(row: T): T {
  return {
    ...(row.fields ? maskFormAnswers(row) : row),
    job: maskPhones(row.job),
    location: maskPhones(row.location),
    submittedBy: maskPhones(row.submittedBy),
    technician: maskPhones(row.technician),
    // Titles hold the form's own number.
    history: row.history?.map((item) => ({ ...item, meta: maskPhones(item.meta) })),
  };
}
