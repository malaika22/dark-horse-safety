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
  /** Who filled it in: MENTOR rates the SSE, SSE rates the mentor. */
  submitter: string;
  sseRating: number | null;
  mentorRating: number | null;
};

const rating = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** "LAST, FIRST" payroll key, else the name as written → "F. LAST". */
export function personShort(key: string, raw: unknown) {
  const [last, first] = key.includes(',') ? key.split(',').map((s) => s.trim()) : ['', ''];
  const parts = key.includes(',') ? [first, last] : String(raw ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length || !parts[0]) return '—';
  return parts.length === 1 ? parts[0].toUpperCase() : `${parts[0][0]}. ${parts[parts.length - 1]}`.toUpperCase();
}

export function toSseForm(id: string, p: Record<string, unknown>): SseForm {
  const sseKey = String(p.sse_person_key ?? '');
  const mentorKey = String(p.mentor_person_key ?? '');
  return {
    id,
    date: String(p.submission_date ?? '').slice(0, 10),
    sseKey,
    mentorKey,
    sse: personShort(sseKey, p.sse_name),
    mentor: personShort(mentorKey, p.mentor_name),
    submitter: String(p.role_of_submitter ?? '').toUpperCase(),
    sseRating: rating(p.overall_rating_sse),
    mentorRating: rating(p.overall_rating_mentor),
  };
}

/** Rating forms, newest first; with a payroll name, only the forms that person is the SSE or the mentor on. */
export async function loadSseForms(prisma: PrismaService, payrollName?: string): Promise<SseForm[]> {
  const rows = await prisma.handoffRecord.findMany({
    where: {
      dataset: 'supp_sse_mentor_ratings',
      ...(payrollName
        ? { OR: [{ payload: { path: ['sse_person_key'], equals: payrollName } }, { payload: { path: ['mentor_person_key'], equals: payrollName } }] }
        : {}),
    },
    select: { id: true, payload: true },
    take: 2000,
  });
  return rows
    .map((r) => toSseForm(r.id, r.payload as Record<string, unknown>))
    .sort((a, b) => b.date.localeCompare(a.date));
}

const avg = (values: Array<number | null>) => {
  const list = values.filter((v): v is number => v != null);
  return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;
};

/** The SSE programme screen from the rating forms, for when no pairings have been set up in the app. */
export function sseProgrammeFromForms(forms: SseForm[], weekStart: string) {
  const pairs = new Map<string, SseForm[]>();
  for (const f of forms) {
    const key = `${f.mentorKey || f.mentor}|${f.sseKey || f.sse}`;
    pairs.set(key, [...(pairs.get(key) ?? []), f]);
  }
  const mentors = new Map<string, SseForm[]>();
  for (const f of forms) if (f.mentor !== '—') mentors.set(f.mentor, [...(mentors.get(f.mentor) ?? []), f]);
  // Mentor-filled forms rate the SSE; SSE-filled forms rate the mentor.
  const ofSse = forms.filter((f) => f.submitter === 'MENTOR');
  const oldest = forms[forms.length - 1]?.date;
  const latest = forms[0]?.date;
  return {
    kpis: {
      activePairings: pairs.size,
      pairingsLabel: 'Mentor-SSE pairs on rating forms',
      evaluationsThisWeek: String(forms.filter((f) => f.date >= weekStart).length),
      missingLabel: latest ? `Latest form ${latest}` : 'No forms on file',
      sseEvaluations: forms.length,
      cycleLabel: latest ? `${oldest} – ${latest}` : '—',
    },
    widgets: {
      pairings: [...pairs.values()].map((list) => ({
        id: list[0].id,
        label: `${list[0].mentor} <-> ${list[0].sse}`,
        status: `${list.length} form${list.length === 1 ? '' : 's'} · latest ${list[0].date}`,
        action: '',
      })),
      evaluationsDue: {
        completed: ofSse.length,
        total: ofSse.length,
        summaryLabel: 'SSE evaluations on file',
        pendingLabel: 'Latest evaluations',
        rows: ofSse.slice(0, 10).map((f) => ({ id: f.id, label: `${f.sse} — ${f.date}`, status: 'SUBMITTED' })),
      },
      mentorScorecard: [...mentors.entries()].map(([name, list]) => {
        const score = avg(list.map((f) => f.sseRating));
        return { id: list[0].id, label: `${name} · ${list.length} form${list.length === 1 ? '' : 's'}`, status: score == null ? 'No overall rating' : `Avg SSE overall rating ${score}`, action: '' };
      }),
      graduation: [] as Array<{ id: string; name: string; label: string; action: string }>,
      decisions: [] as Array<{ id: string; label: string; detail?: string | null; action: string }>,
      feedback: forms
        .filter((f) => f.submitter === 'SSE')
        .map((f) => ({ id: f.id, label: `${f.sse} rates ${f.mentor}`, status: f.mentorRating == null ? f.date : `Overall ${f.mentorRating} · ${f.date}`, action: '' })),
    },
  };
}
