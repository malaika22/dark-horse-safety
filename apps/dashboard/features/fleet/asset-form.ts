import type { FiledForm } from "@/lib/forms-api";

export type ItemOnForm = { href: string; code: string; name: string; result: string; failed: boolean };

/**
 * The client's inspection form as one item's page needs it: the other items on it (the ones that did not pass first),
 * and the rest of the form without that list, its problems pointing at the right sections.
 */
export function splitAssetForm(form: FiledForm, inspectionId: string): { others: ItemOnForm[]; rest: FiledForm } {
  const at = form.sections.findIndex(({ table }) => table?.rows[0]?.[0]?.href?.startsWith("/fleet/inspections/"));
  if (at < 0) return { others: [], rest: form };
  const others = form.sections[at]!.table!.rows
    .map(([asset, name, result]) => ({ href: asset!.href ?? "", code: asset!.text ?? "", name: name?.text ?? "", result: result?.text ?? "", failed: Boolean(result?.problem) }))
    .filter((item) => item.href !== `/fleet/inspections/${inspectionId}`)
    .sort((a, b) => Number(b.failed) - Number(a.failed));
  const problems = form.problems
    .map((problem) => ({
      ...problem,
      places: problem.places.filter(({ section }) => section !== at).map((place) => ({ ...place, section: place.section > at ? place.section - 1 : place.section })),
    }))
    .filter(({ places }) => places.length);
  return { others, rest: { ...form, problems, sections: form.sections.filter((_, index) => index !== at) } };
}

/** "Respiratory · Facepiece – Medium (Scott)" is a kind and a name. A few assets are only listed by their number. */
export function itemName(label: string | null | undefined, code: string): { name: string; kind: string | null } {
  const parts = (label ?? "").split(" · ").map((part) => part.trim()).filter(Boolean);
  const name = parts.pop();
  return { name: name || code, kind: parts.join(" · ") || null };
}

/** "4 years 5 months overdue" said as a date: "Was due Jul 31, 2022, 4 years 5 months ago". */
export function dueText(date: string, words: string): string {
  return words.endsWith(" overdue") ? `Was due ${date}, ${words.replace(/ overdue$/, " ago")}` : words === "Due today" ? words : `Due ${date}, ${words.replace(/^Due /, "")}`;
}
