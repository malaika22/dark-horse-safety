import { normalizeDefinition, type MobileField } from '../../mobile/mobile-form-schema';

/** "V2.0" after "V1.0": one more than the highest the form ever had. */
export function nextVersion(versions: string[]) {
  const numbers = versions.map((version) => Number(/^V(\d+)/i.exec(version)?.[1] ?? 0));
  return `V${Math.max(0, ...numbers) + 1}.0`;
}

/** The same JSON, whatever order the database gave its keys in. */
const ordered = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(ordered)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, ordered(one)]))
      : value;
const same = (a: unknown, b: unknown) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

type Asked = { title: string; definition: unknown };
/** Whether a technician would get the same form: its name and everything the phone reads of it. */
export const sameForm = (a: Asked, b: Asked) => a.title === b.title && same(normalizeDefinition(a.definition), normalizeDefinition(b.definition));

const short = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim();
  return `“${one.length > 80 ? `${one.slice(0, 79)}…` : one}”`;
};

/** What a technician notices between two versions of a form, in words. Questions are told apart by their id. */
export function versionChanges(before: Asked, after: Asked): string[] {
  const [old, now] = [before, after].map(({ definition }) => normalizeDefinition(definition).sections);
  const [was, is] = [old, now].map((sections) => new Map(sections.flatMap(({ fields }) => fields.map((field): [string, MobileField] => [field.key, field]))));
  const lines: string[] = [];
  if (before.title !== after.title) lines.push(`Renamed from ${short(before.title)} to ${short(after.title)}`);
  for (const section of now) {
    const earlier = old.find(({ key }) => key === section.key);
    if (!earlier) lines.push(`Section ${short(section.title)} added`);
    else if (earlier.title !== section.title) lines.push(`Section ${short(earlier.title)} is now ${short(section.title)}`);
  }
  for (const section of old) if (!now.some(({ key }) => key === section.key)) lines.push(`Section ${short(section.title)} removed`);
  for (const [key, field] of is) {
    const earlier = was.get(key);
    const name = short(field.label);
    if (!earlier) {
      lines.push(`Question ${name} added`);
      continue;
    }
    if (earlier.label !== field.label) lines.push(`Question ${short(earlier.label)} now reads ${name}`);
    if (earlier.type !== field.type) lines.push(`${name} is answered in another way`);
    if (earlier.required !== field.required) lines.push(`${name} is ${field.required ? 'now required' : 'no longer required'}`);
    if (!same(earlier.options, field.options)) lines.push(`${name} has other choices`);
    if (!same(earlier.visibleWhen, field.visibleWhen)) lines.push(field.visibleWhen ? `When ${name} is asked changed` : `${name} is now always asked`);
    if (!same(earlier.validation, field.validation)) lines.push(`The limits of ${name} changed`);
  }
  for (const [key, field] of was) if (!is.has(key)) lines.push(`Question ${short(field.label)} removed`);
  const order = (fields: Map<string, MobileField>, others: Map<string, MobileField>) => [...fields.keys()].filter((key) => others.has(key));
  if (!same(order(was, is), order(is, was))) lines.push('The questions are in another order');
  return lines.length || sameForm(before, after) ? lines : ['Small changes to how it looks'];
}
