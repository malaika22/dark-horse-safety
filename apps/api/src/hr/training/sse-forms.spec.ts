import { personShort, sseProgrammeFromForms, toSseForm, unkeyedNames } from './sse-forms';

describe('sse forms', () => {
  it('shortens payroll keys and raw names', () => {
    expect(personShort('LEE, ANN', 'whatever')).toBe('A. LEE');
    expect(personShort('', 'Bo Ray')).toBe('B. RAY');
    expect(personShort('', '')).toBe('—');
  });

  it('builds the programme from rating forms', () => {
    const forms = [
      toSseForm('3', { submission_date: '2026-12-22', sse_person_key: 'LEE, ANN', mentor_person_key: 'RAY, BO', role_of_submitter: 'MENTOR', overall_rating_sse: '80' }),
      toSseForm('2', { submission_date: '2026-11-02', sse_person_key: 'LEE, ANN', mentor_person_key: 'RAY, BO', role_of_submitter: 'SSE', overall_rating_mentor: '9' }),
      toSseForm('1', { submission_date: '2026-10-01', sse_person_key: 'KIM, JO', mentor_person_key: 'RAY, BO', role_of_submitter: 'MENTOR', overall_rating_sse: '60' }),
    ];
    const { kpis, widgets } = sseProgrammeFromForms(forms, '2026-12-21');
    expect(kpis).toMatchObject({ activePairings: 2, evaluationsThisWeek: '1', sseEvaluations: 3, cycleLabel: '2026-10-01 – 2026-12-22' });
    expect(widgets.pairings[0]).toMatchObject({ label: 'B. RAY <-> A. LEE', status: '2 forms · latest 2026-12-22', action: '' });
    expect(widgets.evaluationsDue).toMatchObject({ completed: 2, total: 2 });
    expect(widgets.mentorScorecard).toEqual([{ id: '3', label: 'B. RAY · 3 forms', status: 'Avg SSE overall rating 70', action: '' }]);
    expect(widgets.feedback).toEqual([{ id: '2', label: 'A. LEE rates B. RAY', status: 'Overall 9 · 2026-11-02', action: '' }]);
  });

  it("reads the mentor's own form: NAME is the mentor, SSE NAME the SSE", () => {
    const keyOf = (raw: string) => (raw === 'Ann Lee' ? 'LEE, ANN' : '');
    const form = toSseForm(
      '4',
      { role_of_submitter: 'MENTOR', sse_person_key: 'RAY, BO', employee_name: 'Bo Ray', mentor_name: '', fields: { NAME: 'Bo Ray', 'SSE NAME': 'Ann Lee' } },
      keyOf,
    );
    expect(form).toMatchObject({ sseKey: 'LEE, ANN', mentorKey: 'RAY, BO', sse: 'A. LEE', mentor: 'B. RAY' });
    // An SSE's form keeps its keys; a typed mentor name is looked up.
    expect(toSseForm('5', { role_of_submitter: 'SSE', sse_person_key: 'LEE, ANN', mentor_name: 'Jo Kim' }, () => 'KIM, JO')).toMatchObject({ mentorKey: 'KIM, JO', mentor: 'J. KIM' });
    expect(unkeyedNames({ mentor_name: 'Jo Kim', fields: { 'SSE NAME': 'Ann Lee' } })).toEqual(['Ann Lee', 'Jo Kim']);
  });
});
