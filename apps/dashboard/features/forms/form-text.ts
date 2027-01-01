import { nameCase, personCase, plainText } from "@dark-horse-safety/ui";
import type { FiledForm, FormAnswer, FormProblem } from "@/lib/forms-api";

// The client's forms are printed and mostly filled in with capitals. This writes them in normal letters for the screen
// and for print; the stored answers stay as they are.

/** Names in the printed text of the forms. */
const PRINTED = ["Dark Horse Safety", "Hunt Energy Services", "Hunt", "Texas", "New Mexico"];

/** "V2.0" as people say it. */
export const versionName = (version: string) => version.replace(/^V(\d+)(?:\.0)?$/i, "Version $1");

const capitalFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const formText = (text: string, names: readonly string[] = []) => capitalFirst(plainText(text, [...PRINTED, ...names]));
/** "Permit · CONFINED SPACE PERMIT": our word and the client's, each in its own case. */
export const formName = (text: string, names: readonly string[] = []) =>
  text.split(" · ").map((part) => formText(part, names)).join(" · ");

/** Asks for a person. */
const PERSON = /\bNAME\b|SUPERVISOR|\bREP\b|CONTACT|TECHNICIAN|ENTRANT|RESCUE TECH|EMPLOYEE AUDITED|APPROVED BY|\bPIC\b/i;
/** Asks for a company, a place or a brand; some of these ask for a person too, and then short initials ("XTO") matter more. */
const PLACE = /COMPANY(?! REP| HSE)|CUSTOMER|OPERATOR|LOCATION|\bSITE\b|\bRIG\b|HOSPITAL|^POLICE$|^FIRE$|^EMS$|EMERGENCY PHONE|BRAND|\bMAKE\b/i;
/** Asks for a number that can be letters only. */
const CODE = /SERIAL|MODEL|\bLOT\b|NUMBER|#/i;
const ASKS = /\?|^(?:ARE|DO|DOES|HAS|HAVE|IS|I)\b/i;

export function answerText(question: string, text: string, names: readonly string[] = []): string {
  const said = text.trim();
  if (/^(?:TRUE|YES)$/i.test(said)) return "Yes";
  if (/^(?:FALSE|NO)$/i.test(said)) return "No";
  if (/^N\/?A$/i.test(said)) return "N/A";
  if (ASKS.test(question)) return formText(text, names);
  if (PLACE.test(question) && text.length <= 80) return nameCase(text);
  if (PERSON.test(question) && text.length <= 80) return personCase(text);
  if (CODE.test(question) && !/\s/.test(said) && !/^(?:NONE|UNKNOWN|MISSING)$/.test(said)) return text;
  return plainText(text, [...PRINTED, ...names]);
}

/** A place is named by a person, by "question: answer", or by the item's own words. */
const placeText = (kind: FormProblem["kind"], label: string, names: readonly string[]) =>
  kind === "SIGNATURE" || kind === "NO" ? personCase(label) : kind === "GAS" ? label : formText(label, names);

/** The form as it is shown. */
export function plainForm(form: FiledForm): FiledForm {
  const people = form.sections.flatMap(({ table }) => {
    const column = table?.columns.findIndex(({ question }) => /^NAME\b(?!.*COMPANY)/i.test(question)) ?? -1;
    return column < 0 ? [] : table!.rows.map((row) => row[column]?.text ?? "");
  });
  const names = [
    ...[form.links.customer?.name, form.location].map((name) => nameCase(name ?? "")),
    ...[form.filedBy?.name, ...people].map((name) => personCase(name ?? "")),
  ].filter((name) => name.trim().includes(" "));
  const text = (value: string) => formText(value, names);
  const answer = <T extends FormAnswer>(item: T, question: string): T => (item.text ? { ...item, text: answerText(question, item.text, names) } : item);
  return {
    ...form,
    name: formName(form.name, names),
    location: form.location && nameCase(form.location),
    filedBy: form.filedBy && { ...form.filedBy, name: personCase(form.filedBy.name) },
    links: { ...form.links, customer: form.links.customer && { ...form.links.customer, name: nameCase(form.links.customer.name) } },
    summary: form.summary.map(({ label, value }) => ({ label, value: text(value) })),
    problems: form.problems.map((problem) => ({ ...problem, places: problem.places.map((place) => ({ ...place, label: placeText(problem.kind, place.label, names) })) })),
    sections: form.sections.map((section) => ({
      ...section,
      title: text(section.title),
      items: section.items.map((item) => ({ ...answer(item, item.question), question: text(item.question), signer: item.signer && personCase(item.signer) })),
      table: section.table && {
        columns: section.table.columns.map((column) => ({ ...column, question: text(column.question) })),
        rows: section.table.rows.map((row) => row.map((cell, index) => answer(cell, section.table!.columns[index]!.question))),
      },
      blank: section.blank.map(text),
      notHeld: section.notHeld.map(text),
    })),
    unused: form.unused.map(text),
    changes: form.changes?.map((change) => ({
      ...change,
      section: text(change.section),
      question: text(change.question),
      before: answer(change.before, change.question),
      after: answer(change.after, change.question),
    })) ?? null,
  };
}
