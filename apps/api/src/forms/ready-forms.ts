/**
 * What the ready-made safety forms are (scripts/ready-forms.cjs), by the code that never changes, whatever an admin
 * calls the form. Kept with each filing in the words the client's own JSAs and permits have, so the job's Safety forms
 * tab, the compliance packet and the phone put them with those and not under other forms.
 */
const KINDS: Record<string, { kind: 'JSA' | 'PERMIT'; permitType?: string }> = {
  'SF-READY-JSA': { kind: 'JSA' },
  'SF-READY-PTW': { kind: 'PERMIT', permitType: 'PERMIT_TO_WORK' },
  'SF-READY-PTW-HOT-WORK': { kind: 'PERMIT', permitType: 'HOT_WORK_PERMIT' },
  'SF-READY-PTW-CONFINED-SPACE': { kind: 'PERMIT', permitType: 'CONFINED_SPACE_PERMIT' },
  'SF-READY-PTW-RESCUE-PLAN': { kind: 'PERMIT', permitType: 'ON_SITE_RESCUE_PLAN' },
};

/** Added to a filing's `meta`; nothing for any other form. */
export const readyFormKind = (code: string) => KINDS[code] ?? {};
