import type { PrismaService } from '../../prisma/prisma.service';

/** One line of the client's old time correction forms, as the export gives it. */
export type FormRow = {
  id: string;
  name: string;
  day: string | null;
  clockIn: string | null;
  clockOut: string | null;
  reason: string | null;
  number: string | null;
  lat: string | null;
  lon: string | null;
};
export type NameMatch = { alias: string; id: string; name: string };

export type CorrectionForm = {
  id: string;
  /** The person's own name when it is one employee, else the name on the form. */
  person: { id: string | null; name: string };
  day: string | null;
  clockIn: string | null;
  clockOut: string | null;
  reason: string | null;
  number: string | null;
  gps: { lat: number; lon: number } | null;
};

const text = (value: string | null) => value?.trim() || null;
const key = (name: string) => name.trim().toLowerCase();

/** What was typed only to get past the reason box: ".", "-", "N/A". */
const typedReason = (value: string | null) => {
  const reason = text(value);
  return reason && !/^(n\/?a|none|[^a-z0-9]*)$/i.test(reason) ? reason : null;
};

/** A position on the map; 0, 0 is a phone that gave none. */
export function gpsOf(lat: string | null, lon: string | null) {
  const [a, b] = [Number(text(lat) ?? NaN), Number(text(lon) ?? NaN)];
  return Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a !== 0 || b !== 0)
    ? { lat: a, lon: b }
    : null;
}

/** The employee behind each name written on the forms; a name that could be two people is nobody. */
export function peopleByName(matches: NameMatch[]) {
  const found = new Map<string, NameMatch | null>();
  for (const match of matches) {
    const known = found.get(key(match.alias));
    if (known === undefined) found.set(key(match.alias), match);
    else if (known && known.id !== match.id) found.set(key(match.alias), null);
  }
  return (name: string) => {
    const match = found.get(key(name));
    return match ? { id: match.id, name: match.name } : null;
  };
}

/** The forms as the screens show them, newest day first; one without a day comes last. */
export function toForms(
  rows: FormRow[],
  matches: NameMatch[],
): CorrectionForm[] {
  const personOf = peopleByName(matches);
  return rows
    .map((row) => ({
      id: row.id,
      person: personOf(row.name) ?? { id: null, name: row.name.trim() },
      day: text(row.day),
      clockIn: text(row.clockIn),
      clockOut: text(row.clockOut),
      reason: typedReason(row.reason),
      number: text(row.number),
      gps: gpsOf(row.lat, row.lon),
    }))
    .sort(
      (a, b) =>
        (b.day ?? '').localeCompare(a.day ?? '') || a.id.localeCompare(b.id),
    );
}

/** What `tech` holds for a form: the employee, else the name on it. */
export const personValue = (form: CorrectionForm) =>
  form.person.id ?? `name:${key(form.person.name)}`;

export type FormFilters = { q?: string; tech?: string; year?: string };

export function filterForms(
  forms: CorrectionForm[],
  { q, tech, year }: FormFilters,
) {
  const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return forms.filter((form) => {
    if (tech && personValue(form) !== tech) return false;
    if (year && form.day?.slice(0, 4) !== year) return false;
    const all = [form.person.name, form.reason, form.number, form.day]
      .join(' ')
      .toLowerCase();
    return words.every((word) => all.includes(word));
  });
}

/** Each person and year with how many forms the other filters leave. */
export function formChoices(forms: CorrectionForm[], filters: FormFilters) {
  const count = (
    list: CorrectionForm[],
    of: (form: CorrectionForm) => [string, string] | null,
  ) => {
    const found = new Map<
      string,
      { value: string; label: string; n: number }
    >();
    for (const form of list) {
      const choice = of(form);
      if (!choice) continue;
      const known = found.get(choice[0]);
      if (known) known.n += 1;
      else found.set(choice[0], { value: choice[0], label: choice[1], n: 1 });
    }
    return [...found.values()];
  };
  return {
    tech: count(filterForms(forms, { ...filters, tech: '' }), (form) => [
      personValue(form),
      form.person.name,
    ]).sort((a, b) => a.label.localeCompare(b.label)),
    year: count(filterForms(forms, { ...filters, year: '' }), (form) =>
      form.day ? [form.day.slice(0, 4), form.day.slice(0, 4)] : null,
    ).sort((a, b) => b.value.localeCompare(a.value)),
  };
}

// shortcut: all ~1,600 forms are read for each list (the client's history does not grow); page in SQL if that changes.
export async function loadForms(prisma: PrismaService) {
  const [rows, matches] = await Promise.all([
    prisma.$queryRaw<FormRow[]>`
      SELECT id, payload->>'employee_name' name, payload->>'date' "day", payload->>'requested_clock_in' "clockIn",
             payload->>'requested_clock_out' "clockOut", payload->>'reason' reason, payload->>'submission_number' number,
             payload->>'gps_lat' lat, payload->>'gps_lon' lon
      FROM "HandoffRecord" WHERE dataset = 'time_correction' AND payload->>'employee_name' IS NOT NULL`,
    // The client's own list of spellings gives the payroll name; the employee page files these forms the same way.
    prisma.$queryRaw<NameMatch[]>`
      SELECT DISTINCT lower(trim(m."recordKey")) alias, e.id, e."displayName" name
      FROM "HandoffRecord" m
      JOIN "Employee" e ON e."displayName" = COALESCE(m.payload->>'employee_key', m.payload->>'adp_name') AND e."archivedAt" IS NULL
      WHERE m.dataset IN ('person_name_map', 'payroll_name_alias')
        AND lower(trim(m."recordKey")) IN (SELECT lower(trim(payload->>'employee_name')) FROM "HandoffRecord" WHERE dataset = 'time_correction')`,
  ]);
  return toForms(rows, matches);
}
