import { DISPLAY_ONLY, MOBILE_FIELD_TYPES, storedSections } from '../../mobile/mobile-form-schema';

type Field = { id?: string; type?: string; label?: string; options?: string[]; value?: unknown; visibleWhen?: { field?: string; equals?: unknown } | null };
type Section = { id?: string; title?: string; fields?: Field[] };
const CHOICES = ['DROPDOWN', 'SINGLE_CHOICE', 'MULTIPLE_CHOICES'];
/** Read as another type by the phone schema (normalizeDefinition). */
const ALSO_KNOWN = ['BOOLEAN', 'SELECT'];

/**
 * Shown, not answered, and nothing to show without the field's `value` (`defaultValue` on the phone): the picture or page
 * to open, the sum, the question to repeat. The builder has no box for any of them.
 */
const NEEDS_VALUE: Record<string, string> = {
  STATIC_IMAGE: 'is a picture to look at, but has no picture.',
  LINK: 'is a link, but has no web address to open.',
  MIRROR: 'repeats the answer of another question, but does not say which.',
  CALCULATOR: 'is a calculation, but does not say what to calculate.',
};
const isAddress = (value: unknown) => typeof value === 'string' && /^https?:\/\/\S+$/i.test(value.trim());
const lacksValue = (type: string, value: unknown) => type in NEEDS_VALUE && !(type === 'STATIC_IMAGE' || type === 'LINK' ? isAddress(value) : value != null && value !== '');

/** One thing that keeps the phone from using a form, and where: the section, and the question when it is about one. */
export type PhoneProblem = { message: string; sectionKey?: string; fieldKey?: string };

// Questions that are still being written come in as they are on the screen, so nothing about their shape is taken for granted.
const objects = <T extends object>(list: unknown): T[] => (Array.isArray(list) ? list.filter((one): one is T => Boolean(one) && typeof one === 'object') : []);
const short = (text: unknown, max: number) => {
  const one = (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};
const typeOf = ({ type }: Field) => String(type ?? 'TEXT').toUpperCase();

/** Every question with its place. A question without text is known by its number and its section. */
function questionsOf(definition: unknown) {
  return objects<Section>(storedSections(definition)).flatMap((section, at) => {
    const inSection = short(section.title, 40) ? `in the section "${short(section.title, 40)}"` : `in section ${at + 1}`;
    return objects<Field>(section.fields).map((field, index) => {
      const name = short(field.label, 80);
      return { field, name: name ? `"${name}"` : `Question ${index + 1} ${inSection}`, blank: !name, sectionKey: section.id, fieldKey: field.id };
    });
  });
}
type Question = ReturnType<typeof questionsOf>[number];
const about = ({ sectionKey, fieldKey }: Question, message: string): PhoneProblem => ({ message, sectionKey, fieldKey });

/** The questions that wait for an answer nobody can give any more, each with why. */
const waitForever = (questions: Question[]) =>
  questions.flatMap((question) => {
    const { visibleWhen } = question.field;
    if (!visibleWhen) return [];
    const other = questions.find(({ field }) => field.id && field.id === visibleWhen.field);
    if (!other) return [about(question, `${question.name} is only asked after an answer to a question that is not on the form any more. Put that question back, or remove this one too.`)];
    if (other.field.options?.length && !other.field.options.includes(String(visibleWhen.equals)))
      return [about(question, `${question.name} is only asked when ${other.name} is answered "${String(visibleWhen.equals)}", and that is not one of its choices any more.`)];
    return [];
  });

/** A question that would never be asked, and nobody would notice: a save that makes one is refused. */
export const neverAsked = (definition: unknown): string | null => waitForever(questionsOf(definition))[0]?.message ?? null;

/** The phone compares the answer itself (validateValues), and these never equal what the question waits for. */
const neverEqual = (questions: Question[]) =>
  questions.flatMap((question) => {
    const { visibleWhen } = question.field;
    const other = visibleWhen && questions.find(({ field }) => field.id && field.id === visibleWhen.field);
    if (!other) return [];
    const type = typeOf(other.field);
    const only = `${question.name} is only asked after an answer to ${other.name}`;
    if (DISPLAY_ONLY.has(type)) return [about(question, `${only}, and that one takes no answer.`)];
    if (type === 'MULTIPLE_CHOICES') return [about(question, `${only}, where more than one choice can be picked. Use a question with one choice.`)];
    if ((type === 'CHECKBOX' || type === 'BOOLEAN') && typeof visibleWhen.equals !== 'boolean')
      return [about(question, `${only}, and that is a tick box: it is ticked or not, never "${String(visibleWhen.equals)}".`)];
    return [];
  });

/** Everything that keeps the phone from using this form, in words; empty when it can go on the phones. Pure: no database. */
export function phoneProblems(definition: unknown): PhoneProblem[] {
  const questions = questionsOf(definition);
  if (!questions.length) return [{ message: 'This form has no questions yet. Add at least one.' }];
  const sections = objects<Section>(storedSections(definition));
  const untitled = sections.flatMap((section, at) => (short(section.title, 40) ? [] : [{ message: `Section ${at + 1} has no name.`, sectionKey: section.id }]));
  const seen = new Set<string>();
  const wrong = questions.flatMap((question) => {
    const { field, name, blank } = question;
    const type = typeOf(field);
    const twice = field.id && seen.has(field.id);
    if (field.id) seen.add(field.id);
    return [
      blank && `${name} has no text.`,
      !field.id && `${name} has no id. Remove it and add it again.`,
      twice && `${name} shares its id with another question, so their answers would overwrite each other. Remove it and add it again.`,
      !([...MOBILE_FIELD_TYPES, ...ALSO_KNOWN] as string[]).includes(type) && `${name} is of a type the phone app does not know (${type}).`,
      CHOICES.includes(type) && !(Array.isArray(field.options) && field.options.some((option) => short(option, 80))) && `${name} is a list without choices.`,
      lacksValue(type, field.value) && `${name} ${NEEDS_VALUE[type]}`,
    ].flatMap((message) => (message ? [about(question, message)] : []));
  });
  return [...untitled, ...wrong, ...waitForever(questions), ...neverEqual(questions)];
}
