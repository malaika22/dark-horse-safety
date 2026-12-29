import { MOBILE_FIELD_TYPES, storedSections } from '../../mobile/mobile-form-schema';

type Field = { id?: string; type?: string; label?: string; options?: string[]; visibleWhen?: { field?: string; equals?: unknown } | null };
const CHOICES = ['DROPDOWN', 'SINGLE_CHOICE', 'MULTIPLE_CHOICES'];
/** Read as another type by the phone schema (normalizeDefinition). */
const ALSO_KNOWN = ['BOOLEAN', 'SELECT'];

const fieldsOf = (definition: unknown) => (storedSections(definition) as Array<{ fields?: Field[] }>).flatMap((section) => section.fields ?? []);
const nameOf = ({ label, id }: Field) => {
  const name = (label ?? '').replace(/\s+/g, ' ').trim() || id || 'without a name';
  return `"${name.length > 80 ? `${name.slice(0, 79)}…` : name}"`;
};

/** A question that waits for an answer nobody can give any more would never be asked, and nobody would notice. */
export function neverAsked(definition: unknown): string | null {
  const fields = fieldsOf(definition);
  const byId = new Map(fields.map((field) => [field.id, field]));
  for (const field of fields) {
    const { visibleWhen } = field;
    if (!visibleWhen) continue;
    const other = visibleWhen.field ? byId.get(visibleWhen.field) : undefined;
    if (!other) return `The question ${nameOf(field)} is only asked after an answer to a question that is not on the form any more. Put that question back, or remove this one too.`;
    if (other.options?.length && !other.options.includes(String(visibleWhen.equals)))
      return `The question ${nameOf(field)} is only asked when ${nameOf(other)} is answered "${String(visibleWhen.equals)}", and that is not one of its choices any more.`;
  }
  return null;
}

/** Why technicians could not fill this form in, in words; null when it can go on the phones. */
export function notPublishable(definition: unknown): string | null {
  const fields = fieldsOf(definition);
  if (!fields.length) return 'This form has no questions yet. Add at least one before you publish it.';
  const seen = new Set<string>();
  for (const field of fields) {
    if (!field.id) return `The question ${nameOf(field)} has no id. Remove it and add it again.`;
    if (seen.has(field.id)) return `Two questions share one id, so their answers would overwrite each other. Remove ${nameOf(field)} and add it again.`;
    seen.add(field.id);
    const type = String(field.type ?? 'TEXT').toUpperCase();
    if (!([...MOBILE_FIELD_TYPES, ...ALSO_KNOWN] as string[]).includes(type)) return `The phone app does not know the type of ${nameOf(field)} (${type}).`;
    if (CHOICES.includes(type) && !field.options?.length) return `The question ${nameOf(field)} has no choices yet.`;
  }
  return neverAsked(definition);
}
