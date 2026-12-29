const PHONE =
  /(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
/** "103.1234567" is a longitude: no area code starts with 0 or 1. */
const POSITION = /^[01]\d\d\.\d{7}$/;

const last4 = (value: string) => `•••• ${value.replace(/\D/g, '').slice(-4)}`;

/** Restricted: phone numbers in free text show their last 4 ("•••• 2512") unless an admin reveals them. */
export function maskPhones(value: string) {
  return value.replace(PHONE, (m) => (POSITION.test(m) ? m : last4(m)));
}

/** A contact answer ("J. DOE 555-0100"): any number of 7 digits or more is a phone here. 911 stays readable. */
export function maskContact(value: string) {
  return maskPhones(value).replace(
    /(?<!\d|•••• )\+?\(?\d[\d\s().-]{5,}\d/g,
    (m) => (m.replace(/\D/g, '').length >= 7 ? last4(m) : m),
  );
}

const CONTACT_LABEL =
  /PHONE|CONTACT|SUPERVISOR|HOSPITAL|\bREP\b|^(EMS|FIRE|POLICE)$|NON-EMERGENCY/i;
// Checked on the client's forms: 10-digit answers to these are serials, form numbers and positions, never phones.
const NUMBER_LABEL =
  /\bGPS\b|COORDINATES|LATITUDE|LONGITUDE|SUBMISSION (LOCATION|NUMBER)|SERIAL|\bTANK\b|\bMODEL\b|\bLOT\b|\bBRAND\b|\bIDENTIFIER\b|EXTINGUISHER|\bDOC(UMENT(ATION)?)?\b|\bASSET\b|\b(WO|JOB|FORM) NUMBER\b|\bID\b/i;

/** One form answer with its phone numbers masked; what counts as a phone depends on the question. */
export function maskAnswer(label: string, value: string) {
  // A picture or signature link; its value id can have a phone's 11 digits.
  if (/^(https?:\/\/|\/uploads\/)\S+$/i.test(value)) return value;
  if (CONTACT_LABEL.test(label)) return maskContact(value);
  if (NUMBER_LABEL.test(label))
    return value.replace(PHONE, (m) => (m.includes('(') ? last4(m) : m));
  return maskPhones(value);
}

type FormAnswers = {
  fields: Array<{ label: string; value: string }>;
  sections: Array<{ title: string; items: Array<{ title: string; note: string; status: string }> }>;
  signoffs: Array<{ name: string; role: string; meta: string; status: string }>;
};

/** A copy of a form's answers with every phone number masked. */
export function maskFormAnswers<T extends FormAnswers>(form: T): T {
  return {
    ...form,
    fields: form.fields.map((f) => ({
      ...f,
      value: maskAnswer(f.label, f.value),
    })),
    sections: form.sections.map((s) => ({
      ...s,
      items: s.items.map((i) => ({
        ...i,
        title: maskPhones(i.title),
        note: maskPhones(i.note),
      })),
    })),
    signoffs: form.signoffs.map((p) => ({
      ...p,
      name: maskPhones(p.name),
      role: maskPhones(p.role),
      meta: maskPhones(p.meta),
    })),
  };
}
