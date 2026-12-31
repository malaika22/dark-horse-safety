import type { PrismaService } from '../prisma/prisma.service';

/**
 * What the client's form system writes on a form by itself, and nobody answers: who sent it, when and where, its number,
 * the logo. The top of a form says these once. This is the one list of them, for every screen that shows a form's answers.
 */
export type Place = { lat: number; lng: number };
export type Filing = { by?: string | null; /** YYYY-MM-DD */ day?: string | null; time?: string | null; place?: Place | null };

/** `never`: shown nowhere. The others go where they say what the top of the form says; another person or day is an answer. */
const FACTS: Record<string, 'never' | 'by' | 'day' | 'time' | 'place' | undefined> = {
  'SECTION NAME': 'never', LOGO: 'never', 'COMPANY LOGO': 'never', 'SUBMISSION ID': 'never', 'SUBMISSION NUMBER': 'never', 'FORM NUMBER': 'never',
  PAGE: 'never', 'PAGE NUMBER': 'never', 'CAPTURED AT': 'never',
  'EMPLOYEE NAME': 'by', 'SUBMITTER NAME': 'by', 'SUBMITTED BY': 'by',
  'SUBMISSION DATE': 'day', DATE: 'day',
  'SUBMISSION TIME': 'time', TIME: 'time',
  // "SUBMITTION" is how some of the client's forms spell it; COORDINATES is the place at the top of a JSA.
  'SUBMISSION LOCATION': 'place', 'SUBMITTION LOCATION': 'place', COORDINATES: 'place', LOCATION: 'place',
};
/** Also the name of a question people answer, so a blank one was left blank. */
const ALSO_ASKED = new Set(['DATE', 'TIME', 'LOCATION']);

/** Facts of the record the older permits keep beside the answers, under short keys. */
export const PERMIT_FACTS = [
  'submission_number', 'date', 'technician', 'status', 'permit_type', 'source_form', 'wo_number', 'source_file',
  'form_version', 'submission_time', 'submission_location',
];

const plain = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim().toUpperCase() : '');
const factOf = (question: string) => {
  const name = plain(question);
  return name.endsWith('[HIDDEN]') ? 'never' : Object.hasOwn(FACTS, name) ? FACTS[name] : undefined;
};
const dayOf = (value: string) => {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  return us ? `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` : value.slice(0, 10);
};
const clock = (value: string) => value.replace(/^0/, '').replace(/\s/g, '');

/** A point the client's record has; an empty or zero one is no place. */
export const placeOf = (lat: unknown, lng: unknown): Place | null => (Number(lat) && Number(lng) ? { lat: Number(lat), lng: Number(lng) } : null);
const pointIn = (value: unknown) => {
  const point = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(plain(value));
  return point && placeOf(point[1], point[2]);
};

/** True when the form system filled this in and the top of the form says it: it is not one of the form's answers. */
export function isFilingFact(question: string, value: unknown, filing: Filing): boolean {
  const fact = factOf(question);
  if (!fact || fact === 'never') return Boolean(fact);
  const said = plain(value);
  if (!said) return !ALSO_ASKED.has(plain(question));
  if (fact === 'by') return said === plain(filing.by);
  if (fact === 'day') return dayOf(said) === filing.day;
  if (fact === 'time') return clock(said) === clock(plain(filing.time));
  const point = pointIn(said);
  if (!point) return /^LOCATION NOT FOUND\.?$/.test(said);
  // As exact as the paper prints it (some 10 m).
  return Boolean(filing.place) && Math.abs(point.lat - filing.place!.lat) < 1e-4 && Math.abs(point.lng - filing.place!.lng) < 1e-4;
}

/** A name only the form system uses, whatever the value: for lists that have no filing to compare with. */
export const isFilingName = (question: string) => factOf(question) !== undefined && !ALSO_ASKED.has(plain(question));
/** Shown nowhere, in a table neither; there EMPLOYEE NAME, DATE and the like are about their own line. */
export const isNeverShown = (question: string) => factOf(question) === 'never';

/** When and where, as the form itself says it: its DATE, TIME and LOCATION come together, or under their longer names. */
export function filingIn(rows: Array<Record<string, unknown> | null | undefined>): Pick<Filing, 'time' | 'place'> {
  const first = <T>(read: (row: Record<string, unknown>) => T | null | undefined | '') => {
    for (const row of rows) {
      const found = row && read(row);
      if (found) return found;
    }
    return null;
  };
  return {
    time: first((row) => plain(row['SUBMISSION TIME']) || (plain(row.DATE) && plain(row.TIME))),
    place: first((row) => pointIn(row.COORDINATES) ?? pointIn(row['SUBMISSION LOCATION']) ?? pointIn(row['SUBMITTION LOCATION']) ?? pointIn(row.LOCATION)),
  };
}

/** When and from where the client's form was sent, by their list of filings (supp_form_gps). `day`: when the form was filed. */
export async function filingOnRecord(prisma: PrismaService, number: string, day: string | null): Promise<Pick<Filing, 'day' | 'time' | 'place'>> {
  const rows = await prisma.$queryRaw<Array<{ day: string | null; time: string | null; lat: string | null; lng: string | null }>>`
    SELECT payload->>'submission_date' AS day, payload->>'submission_time' AS time, payload->>'latitude' AS lat, payload->>'longitude' AS lng
    FROM "HandoffRecord" WHERE dataset = 'supp_form_gps' AND payload->>'submission_number' = ${number}`;
  // Short numbers ("00013") repeat across forms: only the one form of that day counts.
  const [own, ...rest] = rows.filter((row) => number.includes('-') || row.day === day);
  if (!own || rest.some((row) => row.time !== own.time || row.lat !== own.lat || row.lng !== own.lng)) return { time: null, place: null };
  return { day: own.day, time: own.time || null, place: placeOf(own.lat, own.lng) };
}

/** The same in words, for the pages of an incident, a stop card and an audit. */
export async function sentOnRecord(prisma: PrismaService, number: string, day: string | null = null) {
  const { place, ...sent } = await filingOnRecord(prisma, number, day);
  return { day: sent.day ?? null, time: sent.time ?? null, gps: place ? `${place.lat}, ${place.lng}` : null };
}
