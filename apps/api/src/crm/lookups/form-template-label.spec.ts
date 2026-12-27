import { formTemplateLabel } from './lookups.service';

describe('formTemplateLabel', () => {
  it('turns stored form names into readable labels', () => {
    expect(formTemplateLabel('CONFINED_SPACE_PERMIT')).toBe('Confined Space Permit');
    expect(formTemplateLabel('Job Safety Analysis (GoCanvas)')).toBe('Job Safety Analysis');
    expect(formTemplateLabel('LOTO_PERMIT')).toBe('LOTO Permit');
  });
});
