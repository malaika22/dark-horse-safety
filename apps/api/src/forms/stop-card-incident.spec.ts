import type { LinkedPhoto } from '../common/r2-media';
import { ADMIN_ONLY } from '../safety/records/safety-input';
import { formProblems } from './form-checks';
import { bbsBody, incidentBody, incidentFor } from './form-records';
import type { FormBody } from './form-view';

const picture = (columnName: string, kind: string, url = columnName): LinkedPhoto => ({ url, kind, columnName, formName: null });
const shown = ({ sections }: FormBody) =>
  Object.fromEntries(sections.map(({ title, items }) => [title, items.map(({ question, text, photos }) => `${question}: ${text ?? photos.map(({ url }) => url).join(', ')}`)]));

describe('a stop card of the client', () => {
  const card = { job_type: 'Maintenance', observation_type: 'COACHING', at_risk_items: ['PROPER PPE', 'EYE / HEAD'], safe_item_count: 19, comments: 'QA COMMENT', observer: 'PAT EXAMPLE', classification: 'AT-RISK' };

  it('names the points at risk, which are its problems, and counts the safe ones', () => {
    const body = bbsBody(card, [picture('PICTURE', 'photo/attachment'), picture('EMPLOYEE SIGNATURE', 'signature')]);
    expect(shown(body)).toEqual({
      'Job site information': ['JOB TYPE: Maintenance', 'TYPE OF OBSERVATION: COACHING'],
      Scorecard: ['PROPER PPE: AT RISK', 'EYE / HEAD: AT RISK', expect.stringMatching(/^MARKED SAFE: 19 of 21 points\./)],
      'Employee acknowledgement': ['COMMENTS: QA COMMENT', 'PICTURE: PICTURE', 'EMPLOYEE SIGNATURE: EMPLOYEE SIGNATURE'],
    });
    expect(body.sections[2].items[2].signer).toBe('PAT EXAMPLE');
    expect(formProblems(body.sections).map(({ text, places }) => [text, places.length])).toEqual([['2 points marked At risk', 2]]);
  });

  it('has no problem when everything was safe, and leaves out what is empty or only a sign', () => {
    const body = bbsBody({ ...card, at_risk_items: [], safe_item_count: 21, comments: ' . ', job_type: '' }, []);
    expect(shown(body)).toEqual({ 'Job site information': ['TYPE OF OBSERVATION: COACHING'], Scorecard: [expect.stringMatching(/^MARKED SAFE: All 21 points\./)] });
    expect(formProblems(body.sections)).toEqual([]);
  });
});

describe('an incident of the client', () => {
  const report = {
    source_form: 'ACCIDENT INVESTIGATION', incident_type: 'EMPLOYEE INJURY / ILLNESS', incident_date: '2025-02-01', reported_date: '2025-02-03', employee_name: 'PAT EXAMPLE',
    description: 'Pat  Example slipped', body_parts_injured: 'HAND', employee_hospitalized: true, equipment_involved: '.', root_cause: 'ICE', corrective_actions: 'SALT', investigator: 'Pat Example',
    supervisor: 'SAM SAMPLE', near_miss: null, qa_flags: ['sparse_record_needs_review'],
  };
  const pictures = [picture('SUPERVISOR SIGNATURE', 'signature'), picture('PICTURE #2', 'photo/attachment'), picture('PICTURE #1', 'photo/attachment')];
  const everyone = { privacy: false };

  it("has the answers under the form's questions, for an admin", () => {
    const body = incidentBody(incidentFor(report, { ...everyone, admin: true }), pictures);
    expect(shown(body)).toEqual({
      'Incident information': ['INCIDENT DATE: 02/01/2025', 'INCIDENT TYPE: EMPLOYEE INJURY / ILLNESS'],
      'General information': [
        'DESCRIPTION OF THE INCIDENT: Pat  Example slipped', 'WAS THE EMPLOYEE TAKEN TO THE HOSPITAL?: YES', 'WHICH BODY PARTS WERE INJURED: HAND',
        'LIST THE ROOT CAUSE OF THE ACCIDENT / INCIDENT: ICE', 'ACTIONS RECOMMENDED OR TO BE TAKEN TO PREVENT RECURRENCE: SALT',
      ],
      Pictures: ['PICTURES: PICTURE #1, PICTURE #2'],
      Signatures: ['INVESTIGATOR NAME: Pat Example', 'SUPERVISOR NAME: SAM SAMPLE', 'SUPERVISOR SIGNATURE: SUPERVISOR SIGNATURE'],
    });
    expect(body.sections[1].items[1].problem).toBe(true);
    expect(body.sections[3].items[2].signer).toBe('SAM SAMPLE');
    expect(incidentBody({ ...report, supervisor: '.' }, pictures).sections[3].items.map(({ signer }) => signer ?? null)).toEqual([null, null]);
  });

  it('keeps what happened and the injury from everyone else, and the actions of an injury', () => {
    const general = (type: string) => incidentBody(incidentFor({ ...report, incident_type: type }, { ...everyone, admin: false }), []).sections[1].items.map(({ text }) => text);
    expect(general('EMPLOYEE INJURY / ILLNESS')).toEqual([ADMIN_ONLY, ADMIN_ONLY, ADMIN_ONLY, 'ICE', ADMIN_ONLY]);
    expect(general('PROPERTY DAMAGE / THEFT')).toEqual([ADMIN_ONLY, ADMIN_ONLY, ADMIN_ONLY, 'ICE', 'SALT']);
  });

  it('names the employee of a privacy case to nobody', () => {
    const row = incidentFor(report, { admin: true, privacy: true });
    expect([row.employee_name, row.investigator, row.description]).toEqual(['PRIVACY CASE', 'PRIVACY CASE', 'PRIVACY CASE slipped']);
    expect(JSON.stringify(row)).not.toMatch(/pat\s+example/i);
  });

  it('asks for the employee only on the form that is not from the form system', () => {
    const first = (source_form: string) => shown(incidentBody({ ...report, source_form }, []))['Incident information'];
    expect(first('Field Incident Report Form')).toContain('EMPLOYEE NAME: PAT EXAMPLE');
    expect(first('ACCIDENT INVESTIGATION').join()).not.toMatch(/EMPLOYEE NAME/);
  });
});
