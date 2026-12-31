import { isFilingFact } from '../../forms/filing-facts';
import { splitQuoteContact } from './quote-contact.util';

/**
 * One row of the client's CUSTOMER QUOTE form (supp_customer_quotes), a row per line. The quote's own answers, COMMENTS
 * among them, repeat on every row; ADDITIONAL INFORMATION is about its own line.
 */
export type QuoteFormRow = { fields: Record<string, unknown>; /** When it was filed: the day at the top of the quote. */ day?: string | null };

const LINE_FIELDS = [
  'PRODUCT OR SERVICE DESCRIPTION',
  'QUANTITY',
  'PRICE',
  'TOTAL',
  'ADDITIONAL INFORMATION',
];
const LABELS: Record<string, string> = {
  'CUSTOMER NAME': 'Customer',
  DATE: 'Date',
  SALESPERSON: 'Salesperson',
  'CONTACT NAME & PHONE NUMBER': 'Contact name & phone number',
  'EMAIL ADDRESS': 'Email address',
  'JOB INFORMATION (IF APPLICABLE)': 'Job information',
  COMMENTS: 'Comments',
  'TOTAL.1': 'Quote total',
};

const text = (value: unknown) =>
  (typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '') || null;
const number = (value: unknown) => {
  const raw = text(value);
  const n = raw ? Number(raw.replace(/[^0-9.-]/g, '')) : NaN;
  return Number.isFinite(n) ? n : null;
};

export type QuoteFormLine = {
  item: string;
  quantity: string | null;
  price: string | null;
  total: string | null;
  information: string | null;
};

export type QuoteForm = {
  /** The quote's own answers as typed, in the form's order. */
  answers: { label: string; value: string }[];
  contact: {
    typed: string | null;
    name: string | null;
    phone: string | null;
    email: string | null;
  };
  salesperson: string | null;
  jobInformation: string | null;
  comments: string | null;
  lines: QuoteFormLine[];
};

/** The answers of one client quote; `rows` in the order they were on the form. Null for a quote made in the app. */
export function readQuoteForm(rows: QuoteFormRow[]): QuoteForm | null {
  if (!rows.length) return null;
  const first = (field: string) =>
    rows.map((r) => text(r.fields[field])).find(Boolean) ?? null;
  const known = Object.keys(LABELS);
  const others = [
    ...new Set(rows.flatMap((r) => Object.keys(r.fields))),
  ].filter((f) => !known.includes(f) && !LINE_FIELDS.includes(f));
  const contact = first('CONTACT NAME & PHONE NUMBER');
  const split = splitQuoteContact(contact);
  const email = first('EMAIL ADDRESS');
  return {
    answers: [...known, ...others].flatMap((field) => {
      const value = first(field);
      return value && !isFilingFact(field, value, { day: rows[0].day }) ? [{ label: LABELS[field] ?? field, value }] : [];
    }),
    contact: {
      typed: contact,
      name: split.name,
      phone: split.phone,
      email: email?.includes('@') ? email : split.email,
    },
    salesperson: first('SALESPERSON'),
    jobInformation: first('JOB INFORMATION (IF APPLICABLE)'),
    comments: first('COMMENTS'),
    lines: rows.map(({ fields }) => ({
      item: text(fields['PRODUCT OR SERVICE DESCRIPTION']) ?? '',
      quantity: text(fields.QUANTITY),
      price: text(fields.PRICE),
      total: text(fields.TOTAL),
      information: text(fields['ADDITIONAL INFORMATION']),
    })),
  };
}

type StoredLine = { item: string; quantity: unknown; rate: unknown };
const lineKey = (item: string, quantity: number, rate: number) =>
  `${item.replace(/\s+/g, ' ').trim().toUpperCase()}|${quantity}|${rate}`;

/**
 * What the form says about each stored line: its own note, and whether a quantity and price were typed at all (the
 * import stored 1 and 0 for blanks). Found by item, quantity and price, so a note never moves to another line.
 */
export function formLineDetails(lines: StoredLine[], form: QuoteForm | null) {
  const unused = (form?.lines ?? []).map((line) => ({
    line,
    key: lineKey(
      line.item || '—',
      number(line.quantity) ?? 1,
      number(line.price) ?? 0,
    ),
  }));
  return lines.map((stored) => {
    const at = unused.findIndex(
      (u) =>
        u.key ===
        lineKey(stored.item, Number(stored.quantity), Number(stored.rate)),
    );
    const line = at < 0 ? null : unused.splice(at, 1)[0].line;
    return {
      note: line?.information ?? null,
      quantityTyped: !line || number(line.quantity) !== null,
      priceTyped: !line || number(line.price) !== null,
    };
  });
}

/** The import put the form's answers into the notes; what is left was written in the app. */
export function notesBeyondForm(notes: string | null, form: QuoteForm | null) {
  if (!notes?.trim() || !form) return notes?.trim() || null;
  const { typed } = form.contact;
  const imported = new Set(
    [
      form.salesperson && `Salesperson: ${form.salesperson}`,
      typed && `Contact: ${typed}`,
      ...form.answers
        .filter((a) => a.label === LABELS['EMAIL ADDRESS'])
        .map((a) => `Email: ${a.value}`),
      form.jobInformation && `Job: ${form.jobInformation}`,
      form.comments,
      ...form.lines.map((l) => l.information),
    ]
      .filter((s): s is string => Boolean(s))
      .flatMap((s) => s.split('\n'))
      .map((s) => s.trim()),
  );
  const own = notes.split('\n').filter((line) => !imported.has(line.trim()));
  return own.join('\n').trim() || null;
}

/** Notes for a new draft copied from a client quote: what the customer may read first, the contact for the office only. */
export function draftNotes(form: QuoteForm, own: string | null) {
  const perLine = form.lines.flatMap((l) =>
    l.information ? [`${l.item}: ${l.information}`] : [],
  );
  const contact = [form.contact.typed, form.contact.email]
    .filter(Boolean)
    .join(', ');
  return (
    [
      form.jobInformation,
      form.comments,
      ...perLine,
      ...(own && !own.startsWith('[') ? [own] : []),
      contact && `[INTERNAL] Contact on the first quote: ${contact}`,
    ]
      .filter(Boolean)
      .join('\n') || null
  );
}
