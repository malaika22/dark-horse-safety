export type FormField = { label: string; value: string };
export type FormSection =
  | { kind: 'fields'; title?: string; columns?: 2 | 3; fields: FormField[] }
  | { kind: 'table'; title?: string; columns: string[]; rows: string[][] }
  | { kind: 'pictures'; title?: string; urls: string[] }
  | { kind: 'signature'; name: string; role: string; extra?: FormField[] }
  | { kind: 'checks'; title: string; columns: Array<{ title: string; status?: string; items: string[] }> }
  | { kind: 'note'; label: string; value: string };

export type FormDocument = {
  id: string;
  title: string;
  kicker: string;
  sections: FormSection[];
  /** The form has a page of its own: /forms/<formId>. */
  formId?: string;
};

function fields(title: string | undefined, items: FormField[], columns: 2 | 3 = 3): FormSection {
  return { kind: 'fields', title, columns, fields: items };
}

export function documentFromSubmission(
  row: { formType: string; formNumber: string; customer: string; submittedBy: string; submittedLabel: string; review: string },
  extra: FormField[] = [],
): FormDocument {
  return {
    id: row.formNumber.toLowerCase(),
    title: row.formType,
    kicker: `${row.formNumber} · ${row.submittedLabel}`,
    sections: [
      fields(undefined, [
        { label: 'FORM #', value: row.formNumber },
        { label: 'SUBMITTED', value: row.submittedLabel },
        { label: 'REVIEW', value: row.review },
        { label: 'CUSTOMER', value: row.customer },
        { label: 'SUBMITTED BY', value: row.submittedBy },
        ...extra,
      ]),
      // No signature was captured with these records: the submitter is listed above, not drawn as a signature.
    ],
  };
}

export function scalarFields(source: unknown): FormField[] {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return [];
  return Object.entries(source as Record<string, unknown>)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .slice(0, 18)
    .map(([label, value]) => ({
      label: label.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim().toUpperCase(),
      value: String(value),
    }));
}

export function emptyFormDocument(id: string): FormDocument {
  const title = decodeURIComponent(id).replace(/-/g, ' ').toUpperCase();
  return {
    id,
    title,
    kicker: 'NOT ON FILE',
    sections: [{ kind: 'note', label: 'STATUS', value: 'NO FILED SUBMISSION MATCHES THIS FORM NUMBER.' }],
  };
}
