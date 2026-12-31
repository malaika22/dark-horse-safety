import { Prisma } from '@prisma/client';

/**
 * What a form made from a ready template (ready-form-templates.ts) is, by its code, which never changes whatever an admin
 * calls the form. A template's code with an edition and a stamp ("SF-READY-JSA-V2-MK3F9A1C") is a form made from it, so
 * every copy and every renamed form keeps its kind; a template's code alone is one of the first five, which a data step
 * put in the database (edition 1).
 */
type Kind = {
  /** Kept with each filing in the words the client's own forms have: the job's Safety forms tab, the compliance packet and the phone go by it. */
  meta: { kind: 'JSA' | 'PERMIT' | 'AIR' | 'SITE' | 'ASSET' | 'CALIBRATION' | 'OTHER'; permitType?: string };
  /** The kind of the client's filings it stands with in the list of filed forms (safety/forms/filed-list KINDS). */
  filed: string;
};

const permit = (permitType: string): Kind => ({ meta: { kind: 'PERMIT', permitType }, filed: 'permit-to-work' });

export const READY_KINDS = {
  'SF-READY-JSA': { meta: { kind: 'JSA' }, filed: 'job-safety-analysis' },
  'SF-READY-PTW': permit('PERMIT_TO_WORK'),
  'SF-READY-PTW-HOT-WORK': permit('HOT_WORK_PERMIT'),
  'SF-READY-PTW-CONFINED-SPACE': permit('CONFINED_SPACE_PERMIT'),
  'SF-READY-PTW-RESCUE-PLAN': permit('ON_SITE_RESCUE_PLAN'),
  'SF-READY-AIR-QUALITY': { meta: { kind: 'AIR' }, filed: 'gas-sampling' },
  'SF-READY-NOISE': { meta: { kind: 'AIR' }, filed: 'noise-exposure' },
  'SF-READY-EXTINGUISHER': { meta: { kind: 'SITE' }, filed: 'fire-extinguisher' },
  'SF-READY-CUSTOMER-OWNED': { meta: { kind: 'SITE' }, filed: 'customer-equipment' },
  'SF-READY-RIG-INSPECTION': { meta: { kind: 'SITE' }, filed: 'rig-inspection' },
  'SF-READY-CALIBRATION': { meta: { kind: 'CALIBRATION' }, filed: 'calibration-report' },
  'SF-READY-RENTAL': { meta: { kind: 'ASSET' }, filed: 'rental-equipment' },
  // The client's stop cards and investigations are not among a job's forms, so these have no group of their own there.
  'SF-READY-BBS': { meta: { kind: 'OTHER' }, filed: 'bbs-stop-card' },
  'SF-READY-INCIDENT': { meta: { kind: 'OTHER' }, filed: 'incident-investigation' },
} satisfies Record<string, Kind>;
export type ReadyFormCode = keyof typeof READY_KINDS;

/**
 * The phone app's own versions of the approved papers, which a data step puts in the database as drafts
 * (scripts/field-forms.cjs). Each is of the kind of the template it stands beside. `differs`: how, in one sentence for the
 * admin who chooses. SF-FIELD-VENDOR-PO is of no kind: no form makes a purchase order.
 */
const FIELD_FORMS: Record<string, { template: ReadyFormCode; differs: string } | undefined> = {
  'SF-FIELD-CUSTOMER-EQUIPMENT': { template: 'SF-READY-CUSTOMER-OWNED', differs: 'one piece of equipment per form, not 12 lines, and it asks for the company and work number' },
  'SF-FIELD-NOISE': { template: 'SF-READY-NOISE', differs: '10 lines of readings, not 4, and it asks for the company and work number' },
  'SF-FIELD-RENTAL-EQUIPMENT': { template: 'SF-READY-RENTAL', differs: 'one asset per form, not 16 lines, and it asks for the company and work number' },
  'SF-FIELD-MONITOR-INSPECTION': { template: 'SF-READY-CALIBRATION', differs: '10 monitors, not 4, without the gas levels; the customer has to sign, and it asks for the company and work number' },
  'SF-FIELD-GAS-SAMPLING': { template: 'SF-READY-AIR-QUALITY', differs: '10 lines of readings, not 12, without location photos, and it asks for the company and work number' },
  'SF-FIELD-BBS-STOP-CARD': { template: 'SF-READY-BBS', differs: '19 of the 21 points, all of them required, and it asks for the company' },
  'SF-FIELD-FIRE-EXTINGUISHER': { template: 'SF-READY-EXTINGUISHER', differs: 'one extinguisher per form, not 30 lines, and it asks for the company and work number' },
  'SF-FIELD-INCIDENT': { template: 'SF-READY-INCIDENT', differs: 'two more incident types; the supervisor has to sign, and it asks for the client' },
  'SF-FIELD-AXIS-RIG': { template: 'SF-READY-RIG-INSPECTION', differs: 'pictures are required on every line, someone has to sign as approved by, and it does not ask for the inspection date or the operator' },
};
export const READY_FILING_KINDS = [...new Set(Object.values<Kind>(READY_KINDS).map(({ meta }) => meta.kind))];

const STAMP = '-V[0-9]+-[0-9A-Z]+$';

/** The template a form was made from and its edition, or the one it is another version of; null for any other form. */
export function readyTemplateOf(code: string): { template: ReadyFormCode; edition: number } | { template: ReadyFormCode; differs: string } | null {
  if (Object.hasOwn(FIELD_FORMS, code)) return FIELD_FORMS[code]!;
  const template = code.replace(new RegExp(STAMP), '');
  if (!Object.hasOwn(READY_KINDS, template)) return null;
  return { template: template as ReadyFormCode, edition: Number(/-V(\d+)-[0-9A-Z]+$/.exec(code)?.[1] ?? 1) };
}

/** The code of a new form made from a template. */
export const readyFormCode = (template: ReadyFormCode, edition: number) => `${template}-V${edition}-${Date.now().toString(36).toUpperCase()}`;

/** Added to a filing's `meta`; nothing for any other form. */
export const readyFormKind = (code: string): Partial<Kind['meta']> => {
  const made = readyTemplateOf(code);
  return made ? READY_KINDS[made.template].meta : {};
};

/** SQL: the client's kind of the filings of a form made from a template; null for any other form. */
export const readyFiledKind = (code: Prisma.Sql) => Prisma.sql`CASE regexp_replace(${code}, ${STAMP}, '') ${Prisma.join(
  [
    ...Object.entries(READY_KINDS).map(([template, { filed }]) => Prisma.sql`WHEN ${template} THEN ${filed}`),
    ...Object.entries(FIELD_FORMS).map(([own, version]) => Prisma.sql`WHEN ${own} THEN ${READY_KINDS[version!.template].filed}`),
  ],
  ' ',
)} END`;
