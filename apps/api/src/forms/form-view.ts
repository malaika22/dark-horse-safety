import type { MobileDefinition, MobileField } from '../mobile/mobile-form-schema';
import type {
  FormLayout,
  LayoutQuestion,
  LayoutSection,
  QuestionKind,
} from './form-layouts';
import { PERMIT_FACTS, isFilingFact, isNeverShown, type Filing } from './filing-facts';

/** A picture on the form. No url: the form names a picture the client's files don't hold. */
export type FormPhoto = { url: string | null };
export type FormAnswer = {
  text: string | null;
  photos: FormPhoto[];
  /** This answer is one of the form's problems (form-checks). */
  problem?: true;
  /** The page of the thing the answer names. */
  href?: string;
};
export type FormItem = FormAnswer & {
  question: string;
  kind: QuestionKind;
  /** A No in a list of hazards, folded behind one line (form-checks foldsNo). */
  folded?: true;
  /** Signatures: who signed, when the form says so. */
  signer?: string | null;
};
export type FormSection = {
  title: string;
  /** Safety section that is normally filled in and has no answer at all. */
  nothing?: true;
  items: FormItem[];
  table?: {
    /** expected: a blank cell here is something to see, on a safety table. */
    columns: Array<{ question: string; kind: QuestionKind; expected?: true }>;
    rows: FormAnswer[][];
  };
  /** Questions left blank, folded behind one line. */
  blank: string[];
  /** Questions whose answers are not in the client's files we hold: not the same as left blank. */
  notHeld: string[];
};
export type FormBody = {
  sections: FormSection[];
  /** Parts of the form this one had no use for (hot work, on a confined space permit). */
  unused: string[];
};
/** A form's answers: question -> answer, and the rows of each repeating group. */
export type FormAnswers = {
  header: Record<string, string>;
  rows: Record<string, Array<Record<string, string>>>;
  other: Array<{ question: string; text: string }>;
};

const text = (value: unknown): string =>
  typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
const PICTURE = /https?:\/\/\S*gocanvas\.com\/values\/(\d+)\S*/gi;

/** The client's supplement rows: one per line of a repeating group, the plain answers repeated or on the first only. */
export function answersFromRows(
  layout: FormLayout,
  rows: Array<{ source_row?: number; fields?: Record<string, unknown> }>,
): FormAnswers {
  const groupOf = new Map<string, string | null>();
  for (const section of layout.sections)
    for (const { q } of section.questions) groupOf.set(q, section.group);
  const answers: FormAnswers = { header: {}, rows: {}, other: [] };
  const other = new Map<string, Set<string>>();
  const sorted = [...rows].sort(
    (a, b) => (a.source_row ?? 0) - (b.source_row ?? 0),
  );
  for (const { fields = {} } of sorted) {
    const lines: Record<string, Record<string, string>> = {};
    for (const [q, raw] of Object.entries(fields)) {
      const value = text(raw);
      if (!value) continue;
      const group = groupOf.get(q);
      if (group) (lines[group] ??= {})[q] = value;
      else if (group === null) answers.header[q] ??= value;
      if (group === undefined || (group === null && answers.header[q] !== value))
        other.set(q, (other.get(q) ?? new Set()).add(value));
    }
    for (const [group, line] of Object.entries(lines))
      (answers.rows[group] ??= []).push(line);
  }
  for (const [question, values] of other)
    for (const value of values) answers.other.push({ question, text: value });
  return answers;
}

/** The older permits: the answers under short keys, a list per repeating group. */
export function answersFromPermit(
  layout: FormLayout,
  values: Record<string, unknown>,
): FormAnswers {
  const answers: FormAnswers = { header: {}, rows: {}, other: [] };
  const known = new Set(PERMIT_FACTS);
  const pick = (section: LayoutSection, from: Record<string, unknown>, used: Set<string>) => {
    const line: Record<string, string> = {};
    for (const { q, keys = [] } of section.questions)
      for (const key of keys) {
        used.add(key);
        const value = text(from[key]);
        if (value) line[q] = line[q] ? `${line[q]}\n${value}` : value;
      }
    return line;
  };
  const rest = (from: Record<string, unknown>, used: Set<string>, of = '') => {
    for (const [key, value] of Object.entries(from))
      if (!used.has(key) && text(value))
        answers.other.push({ question: `${of}${key.replace(/_/g, ' ').toUpperCase()}`, text: text(value) });
  };
  for (const section of layout.sections) {
    if (!section.group) {
      Object.assign(answers.header, pick(section, values, known));
      continue;
    }
    const list = section.key ? values[section.key] : null;
    if (!section.key || !Array.isArray(list)) continue;
    known.add(section.key);
    for (const item of list as Array<Record<string, unknown>>) {
      const used = new Set<string>();
      const line = pick(section, item, used);
      if (Object.keys(line).length) (answers.rows[section.group] ??= []).push(line);
      rest(item, used, `${section.title.toUpperCase()}: `);
    }
  }
  rest(values, known);
  return answers;
}

/** The text of an answer, and its pictures by the client's value number. */
export function answerOf(value: string | undefined, pictures: Map<string, string>): FormAnswer {
  if (!value) return { text: null, photos: [] };
  const photos = [...value.matchAll(PICTURE)].map((match) => ({ url: pictures.get(match[1]) ?? null }));
  return { text: (photos.length ? value.replace(PICTURE, '').trim() : value) || null, photos };
}

const has = (header: Record<string, string>, [question, answer]: [string, string]) =>
  answer.split('|').some((one) => (header[question] ?? '').toUpperCase().includes(one));

/**
 * The form as it was filled in: its sections in order, each question with its answer. `day`: the day it was filed;
 * `filing`: what the top of the form says, so the answers don't say it again.
 */
export function formBody(
  layout: FormLayout,
  answers: FormAnswers,
  day: string | null,
  pictures: Map<string, string>,
  signerOf: (question: string) => string | null = () => null,
  filing: Filing = { day },
): FormBody {
  const header = Object.fromEntries(Object.entries(answers.header).filter(([question, value]) => !isFilingFact(question, value, filing)));
  const other = answers.other.filter(({ question, text: value }) => !isFilingFact(question, value, filing));
  const body: FormBody = { sections: [], unused: [] };
  const asked = (q: LayoutQuestion) =>
    !q.inHeader &&
    (!day || ((!q.from || day >= q.from) && (!q.to || day <= q.to))) &&
    (!q.askedWhen || has(header, q.askedWhen));

  for (const layoutSection of layout.sections) {
    const { title, group, safety } = layoutSection;
    const questions = layoutSection.questions.filter(({ q }) => (group ? !isNeverShown(q) : header[q] || !isFilingFact(q, answers.header[q], filing)));
    const rows = group ? (answers.rows[group] ?? []) : [];
    const filled = (q: LayoutQuestion) => (group ? rows.some((row) => row[q.q]) : Boolean(header[q.q]));
    const section: FormSection = { title, items: [], blank: [], notHeld: [] };
    const used = questions.some(filled);
    const needed = layoutSection.when ? has(header, layoutSection.when) : Boolean(layoutSection.normal);
    const columns: LayoutQuestion[] = [];
    for (const q of questions) {
      const answered = filled(q);
      if (!answered && !asked(q)) continue;
      if (!answered && q.notLoaded) {
        if (q.normal || q.askedWhen) section.notHeld.push(q.label);
        continue;
      }
      if (!answered && !(safety && used && q.normal)) section.blank.push(q.label);
      else if (group) columns.push(q);
      else
        section.items.push({
          question: q.label,
          kind: q.kind,
          ...answerOf(header[q.q], pictures),
          ...(q.kind === 'signature' ? { signer: signerOf(q.q) } : {}),
        });
    }
    if (columns.length)
      section.table = {
        // Pictures last, so the words of a row stay together.
        columns: columns
          .sort((a, b) => Number(isPicture(a.kind)) - Number(isPicture(b.kind)))
          .map((q) => ({ question: q.label, kind: q.kind, ...(safety && q.normal ? { expected: true as const } : {}) })),
        rows: rows.map((row) => columns.map((q) => answerOf(row[q.q], pictures))),
      };
    if (!used && section.blank.length) {
      if (!needed) {
        body.unused.push(title);
        if (!section.notHeld.length) continue;
        section.blank = [];
      } else if (safety) section.nothing = true;
    }
    if (section.items.length || section.table || section.blank.length || section.notHeld.length)
      body.sections.push(section);
  }
  // Nothing the client sent is dropped: an answer no layout knows still shows.
  if (other.length)
    body.sections.push({
      title: 'Other answers',
      items: other.map(({ question, text: value }) => ({ question, kind: 'text', ...answerOf(value, pictures) })),
      blank: [],
      notHeld: [],
    });
  return body;
}

const isPicture = (kind: QuestionKind) => kind === 'photo' || kind === 'signature';

const APP_KINDS: Record<string, QuestionKind> = {
  CHECKBOX: 'yesno', NUMBER: 'number', RATING: 'number', DATE: 'date', TIME: 'time', DROPDOWN: 'choice',
  SINGLE_CHOICE: 'choice', MULTIPLE_CHOICES: 'choice', GPS: 'gps', PHOTO: 'photo', DRAWING: 'photo', SIGNATURE: 'signature',
};

/** An answer from the phone app in words; a file as its address. */
function show(value: unknown): string {
  if (Array.isArray(value)) return value.map(show).filter(Boolean).join('\n');
  if (typeof value === 'boolean') return value ? 'YES' : 'NO';
  if (value && typeof value === 'object')
    return Object.entries(value).map(([key, item]) => [key, show(item)]).filter(([, item]) => item).map((pair) => pair.join(': ')).join('\n');
  return text(value);
}
const appAnswer = (field: Pick<MobileField, 'collectsFile'>, answer: string): FormAnswer =>
  field.collectsFile && answer
    ? { text: null, photos: answer.split('\n').map((url) => ({ url })) }
    : { text: answer || null, photos: [] };

/** A question asked once per line ("crew__2__name", asked as "2. NAME"): the phone has no repeating groups. */
const LINE = /^(.+?)__(\d+)__(.+)$/;
const lineOf = ({ key, label }: MobileField) => {
  const match = LINE.exec(key);
  return match && { group: match[1], line: Number(match[2]), column: match[3], question: (label || key).replace(/^\d+\.\s*/, '') };
};
const hidden = ({ visibleWhen }: MobileField, values: Record<string, unknown>) =>
  Boolean(visibleWhen) && values[visibleWhen!.field] !== visibleWhen!.equals;

/** The numbered questions of one section as the table they are, its empty lines left out; the questions nobody answered apart. */
function lineTable(fields: MobileField[], values: Record<string, unknown>): { table?: FormSection['table']; blank: string[] } {
  const columns = new Map<string, { question: string; kind: QuestionKind; collectsFile: boolean; required: boolean }>();
  const rows = new Map<number, Map<string, string>>();
  for (const field of fields) {
    const { line, column, question } = lineOf(field)!;
    const answer = show(values[field.key]);
    if (!answer && hidden(field, values)) continue;
    const known = columns.get(column);
    if (known) known.required ||= field.required;
    else columns.set(column, { question, kind: APP_KINDS[field.type] ?? 'text', collectsFile: field.collectsFile, required: field.required });
    if (answer) rows.set(line, (rows.get(line) ?? new Map<string, string>()).set(column, answer));
  }
  const lines = [...rows].sort(([a], [b]) => a - b).map(([, line]) => line);
  const asked = [...columns];
  // A column nobody filled in is only shown when the form requires it.
  const shown = asked
    .filter(([key, { required }]) => lines.length && (required || lines.some((line) => line.has(key))))
    .sort(([, a], [, b]) => Number(isPicture(a.kind)) - Number(isPicture(b.kind)));
  return {
    blank: asked.filter((column) => !shown.includes(column)).map(([, { question }]) => question),
    ...(shown.length
      ? {
          table: {
            columns: shown.map(([, { question, kind, required }]) => ({ question, kind, ...(required ? { expected: true as const } : {}) })),
            rows: lines.map((line) => shown.map(([key, column]) => appAnswer(column, line.get(key) ?? ''))),
          },
        }
      : {}),
  };
}

/** One round of a form filed in the app: the form as it was, the answers and the signature. */
export type AppRound = { definition: MobileDefinition; values: Record<string, unknown>; signatureUrl?: string | null };
export type FormChange = { section: string; question: string; kind: QuestionKind; before: FormAnswer; after: FormAnswer };

/** The first answer to one of these questions of a form filed in the app; '' when it was not asked or not answered. */
export function appAnswerTo({ definition, values }: Pick<AppRound, 'definition' | 'values'>, questions: string[]): string {
  const fields = definition.sections.flatMap((section) => section.fields);
  for (const { key, label } of fields) {
    const answer = questions.includes(label) ? show(values[key]) : '';
    if (answer) return answer;
  }
  return '';
}

/** The answers that are not the same in the two rounds, in the order of the form. */
export function formChanges(before: AppRound, after: AppRound): FormChange[] {
  const asked = new Map<string, { section: string; question: string; type: string; collectsFile: boolean }>();
  const ask = (key: string, field: { section: string; question: string; type: string; collectsFile: boolean }) => {
    if (!asked.has(key)) asked.set(key, field);
  };
  for (const { definition } of [after, before])
    for (const part of definition.sections)
      for (const { key, label, type, collectsFile, displayOnly } of part.fields)
        if (!displayOnly) ask(key, { section: part.title || 'Details', question: label || key, type, collectsFile });
  for (const { values } of [after, before])
    for (const key of Object.keys(values)) ask(key, { section: 'Other answers', question: key, type: 'TEXT', collectsFile: false });
  const changes: FormChange[] = [];
  const compare = (field: { section: string; question: string; type: string; collectsFile: boolean }, old: string, now: string) => {
    if (old === now) return;
    const { section, question, type } = field;
    changes.push({ section, question, kind: APP_KINDS[type] ?? 'text', before: appAnswer(field, old), after: appAnswer(field, now) });
  };
  for (const [key, field] of asked) compare(field, show(before.values[key]), show(after.values[key]));
  compare({ section: 'Signature', question: 'Signature', type: 'SIGNATURE', collectsFile: true }, before.signatureUrl ?? '', after.signatureUrl ?? '');
  return changes;
}

/** Signatures of a person other than the one who sent the form: the form does not say who. */
const SOMEONE_ELSE = /CUSTOMER|COMPANY REP|APPROVED BY|SUPERVISOR|INVESTIGATOR|TRANSLATOR|TECHNICIAN #[2-9]/i;

/** A form filed in the phone app, read by the version of the form it was filled in on. */
export function appFormBody(definition: MobileDefinition, values: Record<string, unknown>, signer: string | null, filing: Filing = {}): FormBody {
  const known = new Set<string>();
  const sections = definition.sections.map((part) => {
    const section: FormSection = { title: part.title || 'Details', items: [], blank: [], notHeld: [] };
    // One table per section; the lines of a second group, if an admin mixed them, stay single questions.
    const group = part.fields.map(lineOf).find(Boolean)?.group;
    const inTable = (field: MobileField) => group !== undefined && !field.displayOnly && lineOf(field)?.group === group;
    for (const field of part.fields) {
      known.add(field.key);
      const value = values[field.key];
      if (field.displayOnly || inTable(field)) continue;
      const answer = show(value);
      if (isFilingFact(field.label || field.key, answer, filing)) continue;
      if (!answer) {
        if (hidden(field, values)) continue;
        if (!field.required) {
          section.blank.push(field.label || field.key);
          continue;
        }
      }
      const kind = APP_KINDS[field.type] ?? 'text';
      section.items.push({
        question: field.label || field.key,
        kind,
        ...appAnswer(field, answer),
        ...(kind === 'signature' ? { signer: SOMEONE_ELSE.test(field.label) ? null : signer } : {}),
      });
    }
    if (group !== undefined) {
      const { table, blank } = lineTable(part.fields.filter(inTable), values);
      if (table) section.table = table;
      section.blank.push(...blank);
    }
    return section;
  });
  const other = Object.entries(values).filter(([key, value]) => !known.has(key) && show(value) && !isFilingFact(key, show(value), filing));
  if (other.length)
    sections.push({
      title: 'Other answers',
      items: other.map(([key, value]) => ({ question: key, kind: 'text', text: show(value), photos: [] })),
      blank: [],
      notHeld: [],
    });
  return { sections: sections.filter((s) => s.items.length || s.table || s.blank.length), unused: [] };
}
