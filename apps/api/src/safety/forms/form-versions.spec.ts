import { nextVersion, sameForm, versionChanges } from './form-versions';

const form = (title: string, ...fields: object[]) => ({ title, definition: [{ id: 's', title: 'Start', fields }] });
const crew = { id: 'crew', type: 'TEXT', label: 'Crew', required: true };
const gas = { id: 'gas', type: 'DROPDOWN', label: 'Gas test', options: ['OK', 'NOT OK'] };

describe('form versions', () => {
  it('count up from the highest one', () => {
    expect(nextVersion([])).toBe('V1.0');
    expect(nextVersion(['V1.0', 'V3.2', 'draft'])).toBe('V4.0');
  });

  it('are the same form when only the order of the stored keys differs', () => {
    expect(sameForm(form('JSA', crew), form('JSA', { required: true, label: 'Crew', type: 'TEXT', id: 'crew' }))).toBe(true);
    expect(sameForm(form('JSA', crew), form('JSA 2', crew))).toBe(false);
    expect(versionChanges(form('JSA', crew), form('JSA', { ...crew }))).toEqual([]);
  });

  it('say in words what a technician would notice', () => {
    expect(versionChanges(form('JSA', crew, gas), form('Site JSA', { ...gas, options: ['OK'], required: true }, { id: 'h2s', type: 'NUMBER', label: 'H2S' }))).toEqual([
      'Renamed from “JSA” to “Site JSA”', '“Gas test” is now required', '“Gas test” has other choices', 'Question “H2S” added', 'Question “Crew” removed',
    ]);
    expect(versionChanges(form('JSA', crew, gas), form('JSA', gas, { ...crew, label: 'Crew members', type: 'NUMBER', visibleWhen: { field: 'gas', equals: 'OK' } }))).toEqual([
      'Question “Crew” now reads “Crew members”', '“Crew members” is answered in another way', 'When “Crew members” is asked changed', 'The questions are in another order',
    ]);
    const two = { title: 'JSA', definition: [{ id: 's', title: 'Begin', fields: [crew] }, { id: 't', title: 'End', fields: [] }] };
    expect(versionChanges(form('JSA', crew), two)).toEqual(['Section “Start” is now “Begin”', 'Section “End” added']);
    expect(versionChanges(form('JSA', crew), form('JSA', { ...crew, placeholder: 'Names' }))).toEqual(['Small changes to how it looks']);
  });
});
