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
    const view = sseProgrammeFromForms(forms, '2026-12-21');
    expect(view.thisWeek).toBe(1);
    // Every form is a row of its own, whoever filled it in.
    expect(view.forms.map(({ id, by, rating, ratingMax }) => [id, by, rating, ratingMax])).toEqual([
      ['3', 'MENTOR', 80, 130],
      ['2', 'SSE', 9, 140],
      ['1', 'MENTOR', 60, 130],
    ]);
    expect(view.pairs).toHaveLength(2);
    expect(view.pairs[0]).toMatchObject({ mentor: 'B. RAY', sse: 'A. LEE', forms: 2, latest: '2026-12-22' });
    expect(view.mentors).toEqual([{ id: '3', name: 'B. RAY', employeeId: null, forms: 3, rated: 9, rates: 70 }]);
    // Without a manager's rights: the same forms, pairs and mentors, but no rating.
    const operator = sseProgrammeFromForms(forms, '2026-12-21', false);
    expect([operator.forms.length, operator.pairs.length, operator.mentors.length]).toEqual([3, 2, 1]);
    expect([...operator.forms.map((f) => f.rating), operator.mentors[0].rated, operator.mentors[0].rates]).toEqual([null, null, null, null, null]);
  });

  it('keeps a pair together when one form names the mentor without a payroll match', () => {
    const forms = [
      toSseForm('2', { submission_date: '2026-11-02', sse_person_key: 'LEE, ANN', mentor_person_key: 'RAY, BO', role_of_submitter: 'SSE' }),
      toSseForm('1', { submission_date: '2026-10-01', sse_person_key: 'LEE, ANN', mentor_name: 'Bo Ray', role_of_submitter: 'SSE', fields: { COMMENTS: 'Great' } }),
      toSseForm('0', { submission_date: '2023-02-23', sse_name: 'Jo Kim', mentor_name: 'Bo Ray', hire_date: '2023-02-20', years_oilfield_experience: '5' }),
    ];
    const view = sseProgrammeFromForms(forms, '2026-12-21');
    expect(view.pairs.map((pair) => [pair.forms, pair.latest])).toEqual([[2, '2026-11-02'], [1, '2023-02-23']]);
    expect(view.forms[1].comments).toBe('Great');
    expect(view.forms[2]).toMatchObject({ by: 'ONBOARDING', sse: 'J. KIM', mentor: 'B. RAY', hireDate: '2023-02-20', years: '5', rating: null });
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
