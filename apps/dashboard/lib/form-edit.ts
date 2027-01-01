import type { SafetyFormField as Field, SafetyFormSection as Section } from "./safety-api";

// Changing a form in the builder: every step takes the sections and gives back new ones. No React, no network.
//
// Lines of one group are numbered in the id, "crew__2__name", and in the text, "2. Name" (the phone has no repeating lines).
// The builder shows the question of the first line; a change, move, copy or deletion goes to the same question on every line.

const CHOICES = ["DROPDOWN", "SINGLE_CHOICE", "MULTIPLE_CHOICES"];
export const hasChoices = ({ type }: Pick<Field, "type">) => CHOICES.includes(type);

/** What a question can be, in plain words. The types the app can't set up (picture, link, sum, repeated answer) are left out. */
export const QUESTION_KINDS = [
  { id: "TEXT", label: "Text" },
  { id: "NUMBER", label: "Number" },
  { id: "YES_NO", label: "Yes / No" },
  { id: "SINGLE_CHOICE", label: "Choose one" },
  { id: "MULTIPLE_CHOICES", label: "Choose any" },
  { id: "DROPDOWN", label: "Choose one from a list" },
  { id: "CHECKBOX", label: "Tick box" },
  { id: "PHOTO", label: "Photo" },
  { id: "SIGNATURE", label: "Signature" },
  { id: "DATE", label: "Date" },
  { id: "TIME", label: "Time" },
  { id: "STATIC_TEXT", label: "Words to read" },
  { id: "GPS", label: "Where the phone is" },
  { id: "DRAWING", label: "Drawing" },
  { id: "RATING", label: "Rating (a number)" },
  { id: "BARCODE", label: "Barcode" },
] as const;
const OTHER_KINDS: Record<string, string> = { STATIC_IMAGE: "Picture to look at", LINK: "Link", MIRROR: "Repeats another answer", CALCULATOR: "Calculation", BOOLEAN: "Tick box", SELECT: "Choose one from a list" };

const yesNo = (options: string[] = []) => options.length === 2 && options.map((option) => option.trim().toUpperCase()).join("/") === "YES/NO";
export const kindOf = ({ type, options }: Field): string => (type === "SINGLE_CHOICE" && yesNo(options) ? "YES_NO" : type);
export const kindLabel = (kind: string) => QUESTION_KINDS.find(({ id }) => id === kind)?.label ?? OTHER_KINDS[kind] ?? kind;

/** The choices stay when the type is no longer a choice, until the form is saved: the way back loses nothing. */
export function kindPatch(field: Field, kind: string): Partial<Field> {
  if (kind === "YES_NO") return { type: "SINGLE_CHOICE", options: ["YES", "NO"] };
  const type = kind as Field["type"];
  if (!hasChoices({ type })) return { type };
  const options = field.options ?? [];
  // With only Yes and No it would still be a Yes / No question: an empty line to write the next choice on.
  return { type, options: kind === "SINGLE_CHOICE" && yesNo(options) ? [...options, ""] : options.length ? options : [""] };
}

/** "crew__2__name" → the group, the line and the question on it. */
export function lineOf(id: string) {
  const [, group, number, question] = /^(.+?)__(\d+)__(.+)$/.exec(id) ?? [];
  return group && question ? { group, number: Number(number), question } : null;
}
const column = (id: string) => {
  const line = lineOf(id);
  return line ? `${line.group}__#__${line.question}` : id;
};
const sameQuestion = (a: string, b: string) => column(a) === column(b);

/** The questions of a section as the builder lists them: of a group, those of its first line. */
export const shownFields = (section: Section) => {
  const seen = new Set<string>();
  return section.fields.filter(({ id }) => !seen.has(column(id)) && seen.add(column(id)));
};
/** The question that stands for this one in the builder. */
export const shownAs = (sections: Section[], id: string) => sections.flatMap(({ fields }) => fields).find((field) => sameQuestion(field.id, id))?.id ?? null;

/** How many lines each group of a section has, groups of one line left out. */
export function groupsOf(section: Section) {
  const lines = new Map<string, number>();
  for (const { id } of section.fields) {
    const line = lineOf(id);
    if (line) lines.set(line.group, Math.max(line.number, lines.get(line.group) ?? 0));
  }
  return [...lines].flatMap(([group, count]) => (count > 1 ? [{ group, count }] : []));
}

/** The text without the number of its line. */
export function questionText({ id, label }: Pick<Field, "id" | "label">) {
  const line = lineOf(id);
  return line && label.startsWith(`${line.number}.`) ? label.slice(`${line.number}.`.length).replace(/^ /, "") : label;
}
export const isRequired = (field: Field) => Boolean(field.required || field.validation?.requiredInLine);

/** The one answer a whole section waits for. */
export function sectionCondition({ fields }: Section) {
  const [first] = fields;
  return fields.length > 1 && first?.visibleWhen && fields.every(({ visibleWhen }) => JSON.stringify(visibleWhen) === JSON.stringify(first.visibleWhen)) ? first.visibleWhen : null;
}

const mapFields = (sections: Section[], change: (field: Field) => Field) => sections.map((section) => ({ ...section, fields: section.fields.map(change) }));
const mapSection = (sections: Section[], id: string, change: (section: Section) => Section) => sections.map((section) => (section.id === id ? change(section) : section));

/** A condition on a question of the same group means the same line. */
function onLine(when: Field["visibleWhen"], id: string) {
  const [line, other] = [lineOf(id), when && lineOf(when.field)];
  return when && line && other?.group === line.group ? { ...when, field: `${line.group}__${line.number}__${other.question}` } : when;
}

/** Changes one question, on every line of its group. `label` comes without the number of the line; `visibleWhen: null` asks it always. */
export function updateQuestion(sections: Section[], id: string, { label, required, visibleWhen, ...rest }: Partial<Field>): Section[] {
  const first = sections.flatMap(({ fields }) => fields).find((field) => field.id === id);
  const numbered = first && (!first.label || questionText(first) !== first.label);
  return mapFields(sections, (field) => {
    if (!sameQuestion(field.id, id)) return field;
    const line = lineOf(field.id);
    const next: Field = { ...field, ...rest };
    if (label !== undefined) next.label = line && numbered && label.trim() ? `${line.number}. ${label}` : label;
    if (visibleWhen) next.visibleWhen = onLine(visibleWhen, field.id);
    else if (visibleWhen === null) delete next.visibleWhen;
    if (required !== undefined) {
      // Only the first line can be required; another one is, once it is started.
      if (field.id === id || !line) next.required = required;
      const { requiredInLine: _, ...validation } = field.validation ?? {};
      if (line && field.id !== id && required) next.validation = { ...validation, requiredInLine: true };
      else if (Object.keys(validation).length) next.validation = validation;
      else delete next.validation;
    }
    return next;
  });
}

/** The questions that are only asked after an answer to one of these (`equals`: that answer), named once for a group. */
export function waitingFor(sections: Section[], ids: string[], equals?: unknown) {
  const on = new Set(ids);
  const waiting = sections.flatMap((section) => section.fields).filter(({ id, visibleWhen }) => visibleWhen && on.has(visibleWhen.field) && !on.has(id) && (equals === undefined || visibleWhen.equals === equals));
  return waiting.filter((field, at) => waiting.findIndex((one) => sameQuestion(one.id, field.id)) === at);
}
const withoutWaiting = (sections: Section[], ids: string[], equals?: unknown) => {
  const on = new Set(ids);
  return mapFields(sections, (field) => {
    if (!field.visibleWhen || !on.has(field.visibleWhen.field) || (equals !== undefined && field.visibleWhen.equals !== equals)) return field;
    const { visibleWhen: _, ...rest } = field;
    return rest;
  });
};
/** Every line of a question. */
export const allLines = (sections: Section[], id: string) => sections.flatMap(({ fields }) => fields.filter((field) => sameQuestion(field.id, id)).map((field) => field.id));

/** What waited for a question that goes is always asked from then on: it could never be asked otherwise. */
export function removeQuestion(sections: Section[], id: string) {
  const gone = allLines(sections, id);
  return withoutWaiting(sections.map((section) => ({ ...section, fields: section.fields.filter((field) => !gone.includes(field.id)) })), gone);
}
export function removeSection(sections: Section[], id: string) {
  const gone = sections.find((section) => section.id === id)?.fields.map((field) => field.id) ?? [];
  return withoutWaiting(sections.filter((section) => section.id !== id), gone);
}

/** Writing a choice in another way takes the questions along that wait for it. */
export function renameChoice(sections: Section[], id: string, at: number, text: string) {
  const options = sections.flatMap(({ fields }) => fields).find((field) => field.id === id)?.options ?? [];
  const before = options[at];
  const next = updateQuestion(sections, id, { options: options.map((option, index) => (index === at ? text : option)) });
  if (!before || options.filter((option) => option === before).length > 1) return next;
  const on = new Set(allLines(sections, id));
  return mapFields(next, (field) => (field.visibleWhen && on.has(field.visibleWhen.field) && field.visibleWhen.equals === before ? { ...field, visibleWhen: { ...field.visibleWhen, equals: text } } : field));
}
export function removeChoice(sections: Section[], id: string, at: number) {
  const options = sections.flatMap(({ fields }) => fields).find((field) => field.id === id)?.options ?? [];
  const next = updateQuestion(sections, id, { options: options.filter((_, index) => index !== at) });
  return options[at] ? withoutWaiting(next, allLines(sections, id), options[at]) : next;
}

const swap = <T,>(list: T[], a: number, b: number) => {
  const next = list.slice();
  [next[a], next[b]] = [next[b]!, next[a]!];
  return next;
};
/** One step up (-1) or down (1). Null when there is nowhere to go. */
export function moveSection(sections: Section[], id: string, step: -1 | 1) {
  const at = sections.findIndex((section) => section.id === id);
  return at < 0 || !sections[at + step] ? null : swap(sections, at, at + step);
}

/** One step up or down: within its group on every line; past the edge of a group, the whole group goes with it. */
export function moveQuestion(sections: Section[], id: string, step: -1 | 1) {
  const section = sections.find(({ fields }) => fields.some((field) => field.id === id));
  if (!section) return null;
  const shown = shownFields(section);
  const at = shown.findIndex((field) => field.id === id);
  const other = shown[at + step];
  if (at < 0 || !other) return null;
  const [mine, theirs] = [lineOf(id), lineOf(other.id)];
  let fields = section.fields;
  if (mine && mine.group === theirs?.group) {
    for (const { id: one } of section.fields) {
      const line = lineOf(one);
      if (!line || !sameQuestion(one, id)) continue;
      const [from, to] = [one, `${line.group}__${line.number}__${theirs.question}`].map((key) => fields.findIndex((field) => field.id === key));
      if (from! >= 0 && to! >= 0) fields = swap(fields, from!, to!);
    }
  } else {
    const block = (key: string) => lineOf(key)?.group ?? key;
    const blocks = [...new Set(fields.map((field) => block(field.id)))];
    const from = blocks.indexOf(block(id));
    fields = swap(blocks, from, from + step).flatMap((name) => section.fields.filter((field) => block(field.id) === name));
  }
  return mapSection(sections, section.id, (one) => ({ ...one, fields }));
}

/** `key`: the new part of the id, without "__". */
export function copyQuestion(sections: Section[], id: string, key: string) {
  const named = (one: string) => {
    const line = lineOf(one);
    return line ? `${line.group}__${line.number}__${key}` : key;
  };
  return {
    id: named(id),
    sections: sections.map((section) => ({ ...section, fields: section.fields.flatMap((field) => (sameQuestion(field.id, id) ? [field, { ...field, id: named(field.id) }] : [field])) })),
  };
}

/** In a section that waits for one answer, a new question waits for it too. */
export function addQuestion(sections: Section[], sectionId: string, kind: string, key: string) {
  return mapSection(sections, sectionId, (section) => {
    const when = sectionCondition(section);
    const field = { id: key, type: "TEXT", label: "", ...(when && { visibleWhen: when }) } as Field;
    return { ...section, fields: [...section.fields, { ...field, ...kindPatch(field, kind) }] };
  });
}

/**
 * What can decide whether a question is asked: an earlier one with one fixed answer, or a tick box that is ticked (one nobody
 * touched is no answer). Questions on the lines of a group only decide about their own line.
 */
export function conditionsFor(sections: Section[], id: string) {
  const all = sections.flatMap(({ fields }) => fields);
  const group = lineOf(id)?.group;
  return all.slice(0, Math.max(0, all.findIndex((field) => field.id === id))).flatMap((field) => {
    const line = lineOf(field.id);
    if (line && (line.group !== group || line.number !== lineOf(id)!.number)) return [];
    const answers: Array<string | boolean> = field.type === "CHECKBOX" ? [true] : field.type === "SINGLE_CHOICE" || field.type === "DROPDOWN" ? (field.options ?? []).filter((option) => option.trim()) : [];
    return answers.length ? [{ field, answers }] : [];
  });
}

/** As it is stored: without the empty lines of a list of choices, and without choices on a question that has none any more. */
export const forSaving = (sections: Section[]): Section[] =>
  mapFields(sections, (field) => {
    const next = { ...field };
    if (hasChoices(field)) next.options = (field.options ?? []).map((option) => option.trim()).filter(Boolean);
    else if (field.options?.length) delete next.options;
    if (typeof field.visibleWhen?.equals === "string") next.visibleWhen = { ...field.visibleWhen, equals: field.visibleWhen.equals.trim() };
    return next;
  });

/** Where to put the cursor to fix what is wrong with a question. */
export const fixPart = (field: Field): "text" | "choices" | "when" =>
  !questionText(field).trim() ? "text" : hasChoices(field) && !field.options?.some((option) => option.trim()) ? "choices" : field.visibleWhen ? "when" : "text";
