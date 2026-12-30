import type { PrismaService } from '../../prisma/prisma.service';

/** One SSE / mentor rating form from the client's supplement (`supp_sse_mentor_ratings`). */
export type SseForm = {
  id: string;
  date: string;
  /** Payroll names ("LAST, FIRST"); empty when the form's name had no payroll match. */
  sseKey: string;
  mentorKey: string;
  sse: string;
  mentor: string;
  /** Who filled it in: MENTOR rates the SSE, SSE rates the mentor, blank = the older onboarding form. */
  submitter: string;
  sseRating: number | null;
  mentorRating: number | null;
  /** The client's submission number, e.g. "2026 42000012-SS". */
  number: string;
  /** Onboarding forms only. */
  hireDate: string;
  years: string;
  comments: string;
  /** Employee ids of the payroll keys, when an employee has that payroll name. */
  sseEmployeeId?: string | null;
  mentorEmployeeId?: string | null;
};

/** Overall rating scales: the mentor rates the SSE on 13 items, the SSE rates the mentor on 14 (0-10 each). */
export const SSE_RATING_MAX = 130;
export const MENTOR_RATING_MAX = 140;

const rating = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** "LAST, FIRST" payroll key, else the name as written → "F. LAST". */
export function personShort(key: string, raw: unknown) {
  const [last, first] = key.includes(',') ? key.split(',').map((s) => s.trim()) : ['', ''];
  const parts = key.includes(',') ? [first, last] : String(raw ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length || !parts[0]) return '—';
  return parts.length === 1 ? parts[0].toUpperCase() : `${parts[0][0]}. ${parts[parts.length - 1]}`.toUpperCase();
}

const fieldsOf = (p: Record<string, unknown>) =>
  (p.fields && typeof p.fields === 'object' ? p.fields : {}) as Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

/** Raw names on a form that have no payroll key yet (looked up in the person name map by `loadSseForms`). */
export function unkeyedNames(p: Record<string, unknown>) {
  const sseName = text(fieldsOf(p)['SSE NAME']);
  return [sseName, p.mentor_person_key ? '' : text(p.mentor_name)].filter(Boolean);
}

/**
 * `keyOf` gives the payroll key for a raw name ('' when none). On the mentor's form ("ARE YOU THE MENTOR OR SSE?"
 * = MENTOR) NAME is the mentor who filled it in and SSE NAME is the SSE; the import read NAME as the SSE.
 */
export function toSseForm(id: string, p: Record<string, unknown>, keyOf: (raw: string) => string = () => ''): SseForm {
  const sseName = text(fieldsOf(p)['SSE NAME']);
  const mentorForm = String(p.role_of_submitter ?? '').toUpperCase() === 'MENTOR' && Boolean(sseName);
  const mentorRaw = mentorForm ? text(p.mentor_name) || text(fieldsOf(p).NAME) || text(p.employee_name) : text(p.mentor_name);
  const sseKey = mentorForm ? keyOf(sseName) : String(p.sse_person_key ?? '');
  const mentorKey = String(p.mentor_person_key || (mentorForm ? p.sse_person_key : '') || '') || keyOf(mentorRaw);
  return {
    id,
    date: String(p.submission_date ?? '').slice(0, 10),
    sseKey,
    mentorKey,
    sse: personShort(sseKey, mentorForm ? sseName : p.sse_name),
    mentor: personShort(mentorKey, mentorRaw),
    submitter: String(p.role_of_submitter ?? '').toUpperCase(),
    sseRating: rating(p.overall_rating_sse),
    mentorRating: rating(p.overall_rating_mentor),
    number: text(p.submission_number),
    hireDate: text(p.hire_date).slice(0, 10),
    years: text(p.years_oilfield_experience),
    comments: text(fieldsOf(p).COMMENTS),
  };
}

/** Rating forms, newest first; with a payroll name, only the forms that person is the SSE or the mentor on. */
export async function loadSseForms(prisma: PrismaService, payrollName?: string): Promise<SseForm[]> {
  // A small sheet (79 forms): read it whole, since a person's name can sit unkeyed in SSE NAME / MENTOR NAME.
  const rows = await prisma.handoffRecord.findMany({
    where: { dataset: 'supp_sse_mentor_ratings' },
    select: { id: true, payload: true },
    take: 2000,
  });
  const names = [...new Set(rows.flatMap((r) => unkeyedNames(r.payload as Record<string, unknown>)).map((n) => n.toLowerCase()))];
  const keys = new Map<string, string>();
  if (names.length) {
    const found = await prisma.$queryRaw<Array<{ name: string; key: string }>>`
      SELECT lower("recordKey") AS name, min(payload->>'employee_key') AS key FROM "HandoffRecord"
      WHERE dataset = 'person_name_map' AND lower("recordKey") = ANY(${names}) AND COALESCE(payload->>'employee_key', '') <> ''
      GROUP BY 1 HAVING count(DISTINCT payload->>'employee_key') = 1`;
    for (const row of found) keys.set(row.name, row.key);
  }
  const forms = rows
    .map((r) => toSseForm(r.id, r.payload as Record<string, unknown>, (raw) => keys.get(raw.toLowerCase()) ?? ''))
    .filter((f) => !payrollName || f.sseKey === payrollName || f.mentorKey === payrollName)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  // Payroll keys are the payroll employees' display names: link a form's people to their employee pages.
  const payrollKeys = [...new Set(forms.flatMap((f) => [f.sseKey, f.mentorKey]).filter(Boolean))];
  if (payrollKeys.length) {
    const people = await prisma.employee.findMany({
      where: { displayName: { in: payrollKeys }, code: { startsWith: 'PAY-' }, archivedAt: null },
      select: { id: true, displayName: true },
    });
    const idOf = new Map(people.map((e) => [e.displayName ?? '', e.id]));
    for (const f of forms) {
      f.sseEmployeeId = idOf.get(f.sseKey) ?? null;
      f.mentorEmployeeId = idOf.get(f.mentorKey) ?? null;
    }
  }
  return forms;
}

const avg = (values: Array<number | null>) => {
  const list = values.filter((v): v is number => v != null);
  return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;
};

/**
 * Short name → the one payroll key seen with it on other forms ('' when none or several), so a form whose name
 * had no payroll match joins the pair that the same person's keyed forms are in.
 */
function keyByShortName(forms: SseForm[], pick: (f: SseForm) => [string, string]) {
  const seen = new Map<string, Set<string>>();
  for (const f of forms) {
    const [short, key] = pick(f);
    if (key) seen.set(short, (seen.get(short) ?? new Set<string>()).add(key));
  }
  return (short: string) => {
    const set = seen.get(short);
    return set?.size === 1 ? [...set][0] : '';
  };
}

/** Ratings and comments about a person are for admins and supervisors only: the forms without them. */
export const withoutRatings = (forms: SseForm[]) =>
  forms.map((f): SseForm => ({ ...f, comments: '', sseRating: null, mentorRating: null }));

/** Who filled a form in: MENTOR rates the SSE, SSE rates the mentor, the older forms without a role are onboarding forms. */
const filledInBy = (f: SseForm) => (f.submitter === 'MENTOR' || f.submitter === 'SSE' ? f.submitter : 'ONBOARDING');

export type SsePair = {
  id: string;
  mentor: string;
  mentorId: string | null;
  sse: string;
  sseId: string | null;
  forms: number;
  latest: string | null;
  /** Only for a pairing set up in the app. */
  app?: { since: string; status: string; evaluation: string | null; graduation: string; decision: string | null; updated: string };
};

/** The client's rating forms, the mentor / SSE pairs on them and each mentor's average ratings; `manager` false leaves out ratings and comments. */
export function sseProgrammeFromForms(allForms: SseForm[], weekStart: string, manager = true) {
  const forms = manager ? allForms : withoutRatings(allForms);
  const mentorKeyOf = keyByShortName(forms, (f) => [f.mentor, f.mentorKey]);
  const sseKeyOf = keyByShortName(forms, (f) => [f.sse, f.sseKey]);
  const pairs = new Map<string, SseForm[]>();
  for (const f of forms) {
    const key = `${f.mentorKey || mentorKeyOf(f.mentor) || f.mentor}|${f.sseKey || sseKeyOf(f.sse) || f.sse}`;
    pairs.set(key, [...(pairs.get(key) ?? []), f]);
  }
  const mentors = new Map<string, SseForm[]>();
  for (const f of forms) if (f.mentor !== '—') mentors.set(f.mentor, [...(mentors.get(f.mentor) ?? []), f]);
  const mentorId = (list: SseForm[]) => list.find((f) => f.mentorEmployeeId)?.mentorEmployeeId ?? null;
  return {
    thisWeek: forms.filter((f) => f.date >= weekStart).length,
    forms: forms.map((f) => {
      const by = filledInBy(f);
      return {
        id: f.id,
        number: f.number,
        date: f.date,
        by,
        sse: f.sse,
        sseId: f.sseEmployeeId ?? null,
        mentor: f.mentor,
        mentorId: f.mentorEmployeeId ?? null,
        rating: by === 'SSE' ? f.mentorRating : f.sseRating,
        ratingMax: by === 'SSE' ? MENTOR_RATING_MAX : SSE_RATING_MAX,
        comments: f.comments,
        hireDate: f.hireDate,
        years: f.years,
      };
    }),
    pairs: [...pairs.values()].map(
      (list): SsePair => ({
        id: list[0].id,
        mentor: list[0].mentor,
        mentorId: mentorId(list),
        sse: list[0].sse,
        sseId: list.find((f) => f.sseEmployeeId)?.sseEmployeeId ?? null,
        forms: list.length,
        latest: list[0].date,
      }),
    ),
    mentors: [...mentors.entries()].map(([name, list]) => ({
      id: list[0].id,
      name,
      employeeId: mentorId(list),
      forms: list.length,
      /** Averages: how SSEs rate this mentor (of 140), and how the mentor rates SSEs (of 130). */
      rated: avg(list.filter((f) => f.submitter === 'SSE').map((f) => f.mentorRating)),
      rates: avg(list.filter((f) => f.submitter === 'MENTOR').map((f) => f.sseRating)),
    })),
  };
}
