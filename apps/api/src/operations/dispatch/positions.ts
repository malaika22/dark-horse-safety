import { haversineMeters, MILES_PER_METER } from '../../mobile/mobile-context.service';

/**
 * Which place a phone sent last. No database here: positions.service reads the rows. The phone sends a place only at single
 * moments, so this is where somebody was then, not where they are now.
 */
export type PositionSource = 'CLOCK_IN' | 'CLOCK_OUT' | 'PHOTO' | 'FORM' | 'CHECK_IN';
export type Place = { lat: number; lng: number };
export type Sent = { source: PositionSource; personId: string; at: Date; place: Place | null; jobId: string | null; /** Of a clock-in: when the shift ended. */ until?: Date | null };

/** A usable place, or null: a phone without permission sends nothing, and a broken one sends 0,0. */
export function placeOf(lat: unknown, lng: unknown): Place | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  // Also false for NaN.
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

const metersBetween = (a: Place, b: Place) => haversineMeters(a.lat, a.lng, b.lat, b.lng);
export const milesBetween = (a: Place, b: Place) => +(metersBetween(a, b) * MILES_PER_METER).toFixed(2);

/** This close to where a clock-in "from home" was sent counts as the same place: a quarter of a mile. */
const HOME_METERS = 400;

/**
 * Each person's newest usable place from `from` up to `to`. Left out as not at work: a place where this person once clocked
 * in "from home" (`homes`, from the clock-in flags), and a form that is for no job, sent while not clocked in.
 * `nearHome`: people who sent a place in that time, but near home.
 */
export function lastPositions<T extends Sent>(sent: T[], homes: Array<{ personId: string; place: Place | null }>, from: Date, to: Date) {
  const last = new Map<string, T & { place: Place }>();
  const nearHome = new Set<string>();
  const clockedIn = (personId: string, at: Date) => sent.some((shift) => shift.source === 'CLOCK_IN' && shift.personId === personId && shift.at <= at && (!shift.until || at <= shift.until));
  for (const item of sent) {
    const { place, personId, at } = item;
    if (!place || at < from || at >= to) continue;
    if (homes.some((home) => home.personId === personId && home.place && metersBetween(home.place, place) <= HOME_METERS)) {
      nearHome.add(personId);
      continue;
    }
    if (item.source === 'FORM' && !item.jobId && !clockedIn(personId, at)) continue;
    const newest = last.get(personId);
    if (!newest || newest.at < at) last.set(personId, { ...item, place });
  }
  return { last, nearHome };
}
