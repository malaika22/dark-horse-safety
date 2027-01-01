import { answerOf, type FormAnswer, type FormBody, type FormItem, type FormSection } from './form-view';
import type { QuestionKind } from './form-layouts';

/**
 * Client forms that are not form submissions in the app: air reports, site and asset inspections, audits, submittals,
 * calibration reports and SSE rating forms. Each is read from the client's own record into the same sections as a JSA or permit. These records
 * keep the answers, not the whole form, so nothing here is ever called left blank.
 */
export const RECORD_KINDS = ['air', 'site', 'audit', 'submittal', 'calibration', 'asset', 'sse'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

/** The id such a form is opened with, on the job page and at /forms/<id>: its kind and the client's number. */
export const recordFormId = (kind: RecordKind, ref: string) => `${kind}~${ref}`;
export function parseRecordId(id: string): { kind: RecordKind; ref: string } | null {
  const at = id.indexOf('~');
  const kind = RECORD_KINDS.find((one) => one === id.slice(0, at));
  return kind && id.length > at + 1 ? { kind, ref: id.slice(at + 1) } : null;
}

export type ClientRecord = Record<string, unknown>;
type Pictures = Map<string, string>;

const isRecord = (value: unknown): value is ClientRecord => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);
const words = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(words).filter(Boolean).join('\n');
  if (typeof value === 'boolean') return value ? 'YES' : 'NO';
  const text = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  return text.replace(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/, '$2/$3/$1');
};

const LABELS: Record<string, string> = {
  o2_pct: 'O2 (%)', lel_pct: 'LEL (%)', h2s_ppm: 'H2S (PPM)', co_ppm: 'CO (PPM)', benzene_ppm: 'BENZENE (PPM)', norm_ur_hr: 'NORM (uR/Hr)',
  dba: 'NOISE (dBA)', h2s: 'H2S', serial: 'SERIAL #', six_year_date: '6 YEAR DATE', pictures_for_referance: 'PICTURES FOR REFERENCE',
  spervisor_signature: 'SUPERVISOR SIGNATURE', photos: 'PICTURES', lel_methane: 'LEL / METHANE', cal_gas_lot_number: 'CAL GAS LOT',
  cal_gas_expiry_date: 'CAL GAS EXPIRES', asset_on_location_raw: 'ASSET ON LOCATION', pass_fail: 'PASS OR FAIL', wo_number: 'WORK ORDER',
};
const labelOf = (key: string) => LABELS[key] ?? key.replace(/_/g, ' ').trim().toUpperCase();
const kindOf = (key: string, value: string): QuestionKind =>
  /gocanvas\.com\/values\//i.test(value) ? (/signature/i.test(key) ? 'signature' : 'photo') : /^(?:YES|NO)$/i.test(value) ? 'yesno' : 'text';

function itemsOf(from: ClientRecord, pictures: Pictures, signer: string | null = null, keys = Object.keys(from)): FormItem[] {
  return keys.flatMap((key) => {
    const value = words(from[key]);
    if (!value) return [];
    const kind = kindOf(key, value);
    return [{
      question: labelOf(key),
      kind,
      ...answerOf(value, pictures),
      ...(kind === 'signature' ? { signer: /tech|employee/i.test(key) ? signer : null } : {}),
    }];
  });
}

// What says which line it is comes first, pictures last.
const FIRST = ['testing_time', 'sample_location', 'location', 'check', 'asset_number', 'serial', 'device_serial', 'description', 'BRAND', 'brand', 'size', 'agent', 'condition', 'pass_fail', 'o2_pct', 'lel_pct', 'h2s_ppm', 'co_ppm'];
const place = (key: string) => (FIRST.includes(key) ? FIRST.indexOf(key) : key === 'photos' ? 99 : 50);

/** Lines as a table of the columns that have an answer on some line. */
function tableOf(lines: ClientRecord[], pictures: Pictures, skip: string[] = []): FormSection['table'] {
  // A reading that is not a number ("OL") is kept apart in the client's file, under the same name.
  const flat = lines.map(({ non_numeric_values: typed, ...line }) => ({
    ...line,
    ...Object.fromEntries(Object.entries(isRecord(typed) ? typed : {}).filter(([key]) => !words(line[key]))),
  })) as ClientRecord[];
  const keys = [...new Set(flat.flatMap((line) => Object.keys(line)))]
    .filter((key) => !skip.includes(key) && flat.some((line) => words(line[key])))
    .sort((a, b) => place(a) - place(b));
  if (!keys.length) return undefined;
  return {
    columns: keys.map((key) => ({ question: labelOf(key), kind: kindOf(key, flat.map((line) => words(line[key])).find(Boolean) ?? '') })),
    rows: flat.map((line) => keys.map((key) => answerOf(words(line[key]), pictures))),
  };
}

const section = (title: string, items: FormItem[], table?: FormSection['table']): FormSection[] =>
  items.length || table ? [{ title, items, ...(table ? { table } : {}), blank: [], notHeld: [] }] : [];
const body = (...sections: FormSection[][]): FormBody => ({ sections: sections.flat(), unused: [] });
/** What was typed as the work number, when it is no job's number: the top of the form has no job to show then. */
const typedWorkNumber = (row: ClientRecord): FormItem[] =>
  words(row.wo_number) || !words(row.wo_reference_raw) ? [] : [{ question: 'WORK NUMBER', kind: 'text', text: words(row.wo_reference_raw), photos: [] }];
const splitItems = (items: FormItem[]) => {
  const at = (kind: QuestionKind) => items.filter((item) => item.kind === kind);
  return { answers: items.filter((item) => item.kind !== 'photo' && item.kind !== 'signature'), photos: at('photo'), signed: at('signature') };
};

export function airBody(row: ClientRecord, pictures: Pictures): FormBody {
  const signer = words(row.technician) || null;
  const { answers, photos, signed } = splitItems(itemsOf(isRecord(row.other_fields) ? row.other_fields : {}, pictures, signer));
  const equipment = Array.isArray(row.equipment) ? row.equipment : [];
  const readings = records(row.readings);
  const tubes = readings.filter((line) => line.reading_kind === 'detector_tube');
  const meters = readings.filter((line) => line.reading_kind !== 'detector_tube');
  return body(
    section('Job details', [
      ...typedWorkNumber(row),
      ...itemsOf(row, pictures, signer, ['company', 'contact']),
      ...answers,
    ]),
    section('Gas readings', [], tableOf(meters.filter((line) => line.reading_kind !== 'noise'), pictures, ['reading_kind'])),
    section('Tube readings', [], tableOf(tubes, pictures, ['reading_kind'])),
    section('Noise readings', [], tableOf(meters.filter((line) => line.reading_kind === 'noise'), pictures, ['reading_kind'])),
    section(
      'Equipment used',
      [
        ...itemsOf(row, pictures, signer, ['equipment_inspected_and_calibrated']),
        ...(equipment.some((one) => !isRecord(one)) ? itemsOf({ equipment: equipment.filter((one) => !isRecord(one)) }, pictures) : []),
      ],
      tableOf(records(equipment), pictures),
    ),
    section('End of the job', [...itemsOf(row, pictures, signer, ['comments']), ...photos, ...signed]),
  );
}

const ITEM_TYPES: Array<[type: string, title: string]> = [
  ['fire_extinguisher', 'Fire extinguishers'], ['gas_monitor', 'Gas monitors'], ['breathing_air_cylinder', 'Breathing air cylinders'],
  ['breathing_air_equipment', 'Breathing air equipment'], ['cascade_cylinder', 'Cascade cylinders'], ['respirator', 'Respirators'],
];

export function siteBody(row: ClientRecord, pictures: Pictures): FormBody {
  const signer = words(row.technician) || null;
  const { answers, photos, signed } = splitItems(itemsOf(isRecord(row.other_fields) ? row.other_fields : {}, pictures, signer));
  const calibration = ['LOT NUMBER', 'EXPIRATION DATE', 'OXYGEN', 'CARBON MONOXIDE', 'HYDROGEN SULFIDE', 'METHANE', 'NITROGEN', 'TEMPERATURE'];
  const gas = answers.filter((item) => calibration.includes(item.question));
  const lines = records(row.items);
  const known = ITEM_TYPES.map(([type]) => type);
  return body(
    section('Job details', [
      ...typedWorkNumber(row),
      ...itemsOf(row, pictures, signer, ['customer', 'inspection_date', 'rig_number', 'job_number', 'contact', 'approved_by']),
    ]),
    ...ITEM_TYPES.map(([type, title]) => section(title, [], tableOf(lines.filter((line) => line.item_type === type), pictures, ['item_type']))),
    section('Other equipment', [], tableOf(lines.filter((line) => !known.includes(words(line.item_type))), pictures, ['item_type'])),
    section('Calibration gas', gas),
    section('Other checks', answers.filter((item) => !gas.includes(item))),
    section('End of the job', [...itemsOf(row, pictures, signer, ['comments']), ...photos, ...signed]),
  );
}

export function auditBody(row: ClientRecord, pictures: Pictures): FormBody {
  const { answers, photos, signed } = splitItems(itemsOf(isRecord(row.form_fields) ? row.form_fields : {}, pictures));
  const issues = Array.isArray(row.issues) ? row.issues : [];
  return body(
    section('Audit details', [
      ...typedWorkNumber(row),
      ...itemsOf(row, pictures, null, ['company_audited', 'employee_audited', 'employee_name', 'asset_on_location_raw', 'status']).filter(
        (item, i, all) => all.findIndex((other) => other.text === item.text) === i,
      ),
      ...answers,
    ]),
    section('Issues found', issues.some((one) => !isRecord(one)) ? itemsOf({ issues }, pictures) : [], tableOf(records(issues), pictures)),
    section(
      'Questions',
      records(row.findings).flatMap((line) => {
        const question = words(line.question);
        const answer = words(line.answer);
        return question && answer ? [{ question, kind: kindOf('', answer), ...answerOf(answer, pictures) }] : [];
      }),
    ),
    // Each check asks its own questions, so one table of them all would be mostly empty.
    ...records(row.equipment_checks).map(({ check, ...line }) => section(words(check) || 'Equipment check', itemsOf(line, pictures))),
    section('End of the audit', [...itemsOf(row, pictures, null, ['comments']), ...photos, ...signed]),
  );
}

/** A photographed paper form: its pages are the answers. `pages`: the addresses of its stored pictures. */
export function submittalBody(row: ClientRecord, pages: string[]): FormBody {
  const fields = isRecord(row.fields) ? row.fields : {};
  return body(
    section('Document', [
      ...itemsOf(fields, new Map(), null, ['DOCUMENTATION TYPE', 'COMMENTS']),
      ...(pages.length ? [{ question: 'PAGES', kind: 'photo' as const, text: null, photos: pages.map((url) => ({ url })) }] : []),
    ]),
  );
}

/** Who the equipment was for, as typed: the top of the form shows the customer of the job instead when there is one. */
const companyOf = (company: string | null): FormItem[] => (company ? [{ question: 'COMPANY NAME', kind: 'text', text: company, photos: [] }] : []);

export function calibrationBody(lines: ClientRecord[], company: string | null = null): FormBody {
  const shared = ['cal_gas_lot_number', 'cal_gas_expiry_date'].filter((key) => new Set(lines.map((line) => words(line[key]))).size === 1);
  const rows = lines.map(({ fields, ...line }) => ({
    ...Object.fromEntries(
      ['asset_number', 'device_serial', 'pass_fail', 'oxygen', 'lel_methane', 'h2s', 'carbon_monoxide', 'cal_gas_lot_number', 'cal_gas_expiry_date']
        .filter((key) => !shared.includes(key))
        .map((key) => [key, line[key]]),
    ),
    BRAND: isRecord(fields) ? fields.BRAND : null,
  }));
  return body(section('Job details', companyOf(company)), section('Calibration gas', itemsOf(lines[0] ?? {}, new Map(), null, shared)), section('Devices', [], tableOf(rows, new Map())));
}

const WHO = ['ARE YOU THE MENTOR OR SSE?', 'NAME', 'EMPLOYEE NAME', 'SSE NAME', 'MENTOR NAME', 'HIRE DATE', 'YEARS OF OILFIELD EXPERIENCE'];
/** The sheet has two overall ratings: the second, of the mentor, came out of the export with ".1". */
const OVERALL = ['OVERALL RATING', 'OVERALL RATING.1'];
const SIGNED = ['SIGNATURE', 'MENTOR SIGNATURE'];

/** A new employee (SSE) and their mentor rate each other, 0 to 10 an item; the older onboarding form asks yes or no. */
export function sseBody(row: ClientRecord, pictures: Pictures): FormBody {
  const fields = isRecord(row.fields) ? row.fields : {};
  const signer = words(fields.NAME) || words(fields['MENTOR NAME']) || null;
  const rated = Object.keys(fields).filter((key) => ![...WHO, ...OVERALL, ...SIGNED, 'COMMENTS'].includes(key) && !key.startsWith('SUBMISSION '));
  const ratings = (title: string, keys: string[], overall: string) => {
    const items = [...itemsOf(fields, pictures, null, keys), ...itemsOf(fields, pictures, null, [overall]).map((item) => ({ ...item, question: 'OVERALL RATING' }))];
    return section(items.some((item) => /^\d+$/.test(item.text ?? '')) ? `${title}, 0 to 10 each` : title, items);
  };
  return body(
    section('About this form', itemsOf(fields, pictures, null, WHO)),
    ratings('Rating of the new employee (SSE)', rated.filter((key) => key.startsWith('SSE ')), OVERALL[0]),
    ratings('Rating of the mentor', rated.filter((key) => !key.startsWith('SSE ')), OVERALL[1]),
    section('Comments and signature', itemsOf(fields, pictures, null, ['COMMENTS', ...SIGNED]).map((item) => (item.kind === 'signature' ? { ...item, signer } : item))),
  );
}

const ASSET_TITLES: Record<string, string> = { Lines: 'Equipment on the form', 'More details': 'Pictures and comments' };

/** `href`: its page, when that is not the inspection's. */
export type InspectedAsset = { id: string; assetCode: string; assetLabel: string; result: string; flags: unknown; href?: string };

/** The assets on one inspection form, with the client's own word for the state of each, and the answers of the form. */
export function assetBody(assets: InspectedAsset[], answers: FormSection[], title = 'Assets inspected', company: string | null = null): FormBody {
  const cell = (value: string, href?: string): FormAnswer => ({ text: value || null, photos: [], ...(href ? { href } : {}) });
  const result = ({ flags, result }: InspectedAsset) => (isRecord(flags) && words(flags.clientResult)) || result.replace(/_/g, ' ');
  return body(
    section(title, companyOf(company), assets.length
      ? {
          columns: [{ question: 'ASSET', kind: 'text' }, { question: 'DESCRIPTION', kind: 'text' }, { question: 'RESULT', kind: 'choice' }],
          rows: assets.map((asset) => [cell(asset.assetCode, asset.href ?? `/fleet/inspections/${asset.id}`), cell(asset.assetLabel), cell(result(asset))]),
        }
      : undefined),
    // The packed answers leave out the asset number, condition and signature, so an empty question says nothing here.
    answers.flatMap(({ title, items, table }) => {
      // A line that is only a picture reads better as a row of pictures than as a table.
      const pictures = table?.columns.every((column) => column.kind === 'photo') ? table.rows.flat().flatMap((cell) => cell.photos) : null;
      return section(
        ASSET_TITLES[title] ?? title,
        pictures ? [...items, { question: 'PICTURES', kind: 'photo', text: null, photos: pictures }] : items,
        pictures ? undefined : table,
      );
    }),
  );
}
