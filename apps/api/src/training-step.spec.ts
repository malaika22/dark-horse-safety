// eslint-disable-next-line @typescript-eslint/no-require-imports
const { clientResult, topicCodeOf, wantedFrom, wantedFor } = require('../scripts/v8-steps/training.cjs');

describe('training results step', () => {
  it("maps the client's status to status, verification and score", () => {
    expect(clientResult({ status: 'FAIL' })).toEqual({ status: 'FAILED', verification: 'REJECTED', score: 'FAIL' });
    expect(clientResult({ status: 'PASS' })).toMatchObject({ status: 'COMPLETE', score: 'PASS' });
    expect(clientResult({ status: 'ROSTERED' })).toMatchObject({ status: 'PENDING', verification: 'PENDING' });
    expect(clientResult({ status: 'REPORTED_MISSING_OR_NOT_CURRENT_AT_CHECK' })).toMatchObject({ status: 'NEEDS_REVIEW' });
    expect(clientResult({ status: 'OVERALL RATING 123', cert_name: 'SSE EVALUATION BY MENTOR' }).score).toBe('123/130');
    expect(clientResult({ status: 'OVERALL RATING 133', cert_name: 'SSE PROGRAM — MENTOR EVALUATION SUBMITTED BY SSE' }).score).toBe('133/140');
  });

  it('tells people apart on a roster with mixed results', () => {
    const cert = (status: string) => ({ status, submission_number: '2026 1-FT', cert_name: 'FIT TEST', date_completed: '2026-01-02' });
    const people = [
      { payroll_name: 'LEE, ANN', employee_name: 'ann lee', certifications: [cert('PASS')] },
      { employee_name: 'bo ray', certifications: [cert('FAIL')] },
    ];
    const wanted = wantedFrom(people);
    const topicCode = topicCodeOf(cert('PASS'));
    expect(wantedFor({ topicCode, displayName: 'LEE, ANN' }, wanted)).toMatchObject({ score: 'PASS', submissionNumber: '2026 1-FT' });
    expect(wantedFor({ topicCode, displayName: 'bo ray' }, wanted)).toMatchObject({ status: 'FAILED' });
    expect(wantedFor({ topicCode, displayName: 'someone else' }, wanted)).toBeNull();
  });
});
