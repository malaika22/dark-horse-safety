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
    expect(kpis).toMatchObject({ activePairings: 2, evaluationsThisWeek: '1', sseEvaluations: 3, pairingsLabel: 'On rating forms 2026-10-01 – 2026-12-22', cycleLabel: '2 by mentors · 1 by SSEs · 0 onboarding' });
    expect(widgets.pairings[0]).toMatchObject({ label: 'B. RAY <-> A. LEE', status: '2 forms · latest 2026-12-22', action: '' });
    expect(widgets.evaluationsDue).toMatchObject({ completed: 2, total: 2 });
    expect(widgets.evaluationsDue.rows[0]).toMatchObject({ label: 'A. LEE — 2026-12-22', detail: 'Overall 80/130 by B. RAY' });
    expect(widgets.mentorScorecard).toEqual([{ id: '3', label: 'B. RAY · 3 forms', status: 'SSEs rate them 9/140 avg · Rates SSEs 70/130 avg', action: '', employeeId: null }]);
    expect(widgets.feedback).toEqual([{ id: '2', label: 'A. LEE rates B. RAY', status: 'Overall 9/140 · 2026-11-02', action: '', detail: null, employeeId: null }]);
  });

  it('keeps a pair together when one form names the mentor without a payroll match', () => {
    const forms = [
      toSseForm('2', { submission_date: '2026-11-02', sse_person_key: 'LEE, ANN', mentor_person_key: 'RAY, BO', role_of_submitter: 'SSE' }),
      toSseForm('1', { submission_date: '2026-10-01', sse_person_key: 'LEE, ANN', mentor_name: 'Bo Ray', role_of_submitter: 'SSE', fields: { COMMENTS: 'Great' } }),
      toSseForm('0', { submission_date: '2023-02-23', sse_name: 'Jo Kim', mentor_name: 'Bo Ray', hire_date: '2023-02-20', years_oilfield_experience: '5' }),
    ];
    const { kpis, widgets } = sseProgrammeFromForms(forms, '2026-12-21');
    expect(kpis.activePairings).toBe(2);
    expect(widgets.pairings[0].status).toBe('2 forms · latest 2026-11-02');
    expect(widgets.feedback[1].detail).toBe('“Great”');
    expect(widgets.onboarding).toEqual([expect.objectContaining({ label: 'J. KIM · mentor B. RAY', status: 'Hired 2023-02-20 · Oilfield experience: 5 · Form 2023-02-23' })]);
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
