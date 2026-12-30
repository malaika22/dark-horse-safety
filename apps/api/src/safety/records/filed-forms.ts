import { Injectable } from '@nestjs/common';
import { ExportService } from '../../common/services/export.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { customerIdsByName, employeeIdsByName } from '../../fleet/common/record-links';
import { recordFormId } from '../../forms/form-records';
import { PrismaService } from '../../prisma/prisma.service';
import type { FiledFormsQueryDto, FormDue, FormKind, FormProblem } from './filed-forms.dto';
import { permitWindow, type PermitRecord } from './permits.data';
import { addDays, today } from './safety-input';
import { appForms } from './safety-live.sync';
import { withForms } from './safety-ops.service';
import type { ComplianceDoc } from './safety-records.data';
import { safetyDocuments } from './safety-records.service';

/** One filed form on the list, whatever it came from. */
export type FiledRow = {
  kind: FormKind;
  number: string;
  /** The form's own name: "HOT WORK PERMIT", "AIR QUALITY TESTING". */
  type: string;
  status: string;
  wo: string;
  customer: string;
  person: string;
  /** YYYY-MM-DD. */
  date: string;
  /** "AT 08:30 AM", when the form has it. */
  time: string;
  location: string;
  /** What the work or the permit is for. */
  job: string;
  /** The date on the form that comes first, as written there; how long a permit holds. */
  expiry: string;
  /** The same as a day or an instant, to sort on; '' when it can't be read. */
  expiryAt: string;
  /** "EXPIRES IN 3H 10M", on a permit in its last 24 hours. */
  expiresIn: string;
  /** Counted on JSAs only. */
  hazards: number;
  reviewer: string;
  reviewerMeta: string;
  source: string;
  gps: string;
  problems: FormProblem[];
  due: FormDue[];
  /** A form filed in the app. */
  submissionId?: string;
  /** Other words people search it by: "PTW", "P. LEE". Not sent. */
  words: string;
};

const none = (value: string | null | undefined) => (value === '—' ? '' : (value ?? '').trim());
const nameOf = (type: string) => type.replace(/_/g, ' ').trim().toUpperCase();
const KIND_OF = { JSA: 'jsa', PTW: 'permit', OTHER: 'other' } as const;

function fromPermit(row: PermitRecord, now: number): FiledRow {
  const { active, expiring, expiresIn } = permitWindow(row, now);
  return {
    kind: KIND_OF[row.type],
    number: row.id,
    type: nameOf(row.form || (row.type === 'PTW' ? 'PERMIT TO WORK' : 'JOB SAFETY ANALYSIS')),
    status: row.status,
    wo: none(row.wo),
    customer: none(row.customer),
    person: none(row.person || row.technician),
    date: row.dateOn,
    time: row.submittedMeta,
    location: none(row.location),
    job: none(row.job),
    expiry: row.expiry,
    expiryAt: row.expiresAt ?? '',
    expiresIn,
    hazards: row.hazards,
    reviewer: none(row.reviewer),
    reviewerMeta: row.reviewerMeta,
    source: row.source === 'handoff' ? 'CLIENT FORM' : row.source === 'mobile' ? 'PHONE APP' : 'STARTED IN THE OFFICE',
    gps: '',
    problems: [
      ...(['IN QUEUE', 'PENDING'].includes(row.status) ? (['waiting'] as const) : []),
      ...(row.status === 'NOT COMPLETED' ? (['not-completed'] as const) : []),
    ],
    due: [...(active ? (['active'] as const) : []), ...(expiring ? (['ending'] as const) : [])],
    submissionId: row.submissionId,
    words: `${row.type} ${row.submittedBy}`,
  };
}

function fromDocument(row: ComplianceDoc, day: string): FiledRow {
  const on = row.expiresOn ?? '';
  const within = (days: number) => on >= day && on <= addDays(day, days);
  return {
    kind: row.kind,
    number: row.id,
    type: nameOf(row.documentType),
    status: row.status,
    wo: none(row.woNumber),
    customer: none(row.customer),
    person: none(row.technician),
    date: row.submittedAt,
    time: '',
    location: '',
    job: '',
    expiry: row.expiresAt ?? '',
    expiryAt: on,
    expiresIn: '',
    hazards: 0,
    reviewer: '',
    reviewerMeta: '',
    source: row.source ?? '',
    gps: row.gps ?? '',
    problems: [
      ...(row.status === 'ACTION NEEDED' ? (['action'] as const) : []),
      ...(on && on <= addDays(day, 30) ? (['expiring'] as const) : []),
      ...(row.mismatch ? (['mismatch'] as const) : []),
    ],
    due: !on ? [] : on < day ? ['expired'] : (['30', '60', '90'] as const).filter((days) => within(Number(days))),
    words: row.documentType,
  };
}

/** Every filed safety form: the client's and the app's JSAs and permits, their compliance documents, and any other form filed in the app. */
export function filedRows(permits: PermitRecord[], documents: ComplianceDoc[], now = new Date()): FiledRow[] {
  const day = today(now);
  return [...permits.map((row) => fromPermit(row, now.getTime())), ...documents.map((row) => fromDocument(row, day))];
}

/** What can be picked from a list. Everything a row counts under for it. */
const CHOICES = {
  kind: (row: FiledRow): string[] => [row.kind],
  type: (row: FiledRow): string[] => [row.type],
  status: (row: FiledRow): string[] => [row.status],
  problem: (row: FiledRow): string[] => row.problems,
  due: (row: FiledRow): string[] => row.due,
  // A form without one can still be found: "—".
  customer: (row: FiledRow): string[] => [row.customer || '—'],
  // The client's forms spell one person in capitals and in small letters.
  person: (row: FiledRow): string[] => [row.person.toUpperCase() || '—'],
  reviewer: (row: FiledRow): string[] => (row.reviewer ? [row.reviewer] : []),
};
type Choice = keyof typeof CHOICES;
const NAMES = Object.keys(CHOICES) as Choice[];

const SORTS: Record<string, (row: FiledRow) => string> = {
  date: (row) => row.date,
  expiry: (row) => row.expiryAt,
  customer: (row) => row.customer.toUpperCase(),
  status: (row) => row.status,
  type: (row) => row.type,
  id: (row) => row.number,
};

/** The rows a request asks for, sorted, and how many each other choice would give with the rest of the filters. */
export function pickRows(all: FiledRow[], query: Omit<FiledFormsQueryDto, 'page' | 'pageSize'>) {
  const q = (query.q ?? '').trim().toLowerCase();
  const asked: Partial<Record<Choice, string[]>> = {
    kind: query.kind?.split(','),
    type: query.type ? [nameOf(query.type)] : undefined,
    status: query.status ? [query.status] : undefined,
    problem: query.problem ? [query.problem] : undefined,
    due: query.due ? [query.due] : undefined,
    customer: query.customer ? [query.customer] : undefined,
    person: query.person ? [query.person.toUpperCase()] : undefined,
    reviewer: query.reviewer ? [query.reviewer] : undefined,
  };
  const counts = Object.fromEntries(NAMES.map((name) => [name, new Map<string, number>()])) as Record<Choice, Map<string, number>>;
  const rows: FiledRow[] = [];
  for (const row of all) {
    if (query.from && row.date < query.from) continue;
    if (query.to && row.date > query.to) continue;
    if (query.wo && (row.wo || '—') !== query.wo) continue;
    if (q && ![row.number, row.wo, row.type, row.status, row.customer, row.person, row.location, row.job, row.reviewer, row.source, row.words].join(' ').toLowerCase().includes(q)) continue;
    const failed = NAMES.filter((name) => asked[name] && !CHOICES[name](row).some((value) => asked[name]!.includes(value)));
    if (!failed.length) rows.push(row);
    // A choice counts the rows that every other filter lets through.
    if (failed.length > 1) continue;
    for (const name of failed.length ? failed : NAMES) for (const value of CHOICES[name](row)) counts[name].set(value, (counts[name].get(value) ?? 0) + 1);
  }
  const by = SORTS[query.sort ?? ''] ?? SORTS.date;
  const dir = query.direction === 'asc' ? 1 : -1;
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  rows.sort((a, b) => {
    // Forms without a date that can be read stay last either way.
    if (by === SORTS.expiry && !a.expiryAt !== !b.expiryAt) return a.expiryAt ? -1 : 1;
    return dir * (order(by(a), by(b)) || order(a.number, b.number) || order(a.kind, b.kind));
  });
  const choices = Object.fromEntries(
    NAMES.map((name) => [name, [...counts[name]].map(([value, n]) => ({ value, label: value, n })).sort((a, b) => order(a.label.toUpperCase(), b.label.toUpperCase()))]),
  ) as Record<Choice, Array<{ value: string; label: string; n: number }>>;
  return { rows, choices };
}

/**
 * Safety & Compliance -> Safety Forms. The client's forms are the ones the safety screens keep in memory without their
 * answers (safety-live.sync), so a page reads no form; the app's are read from the database each time.
 */
@Injectable()
export class FiledFormsService {
  constructor(private readonly prisma: PrismaService) {}

  private async rows() {
    return filedRows(withForms(await appForms(this.prisma)), safetyDocuments());
  }

  async list({ page: askedPage, pageSize: size, ...query }: FiledFormsQueryDto) {
    const { page, pageSize, skip, take } = parsePage(askedPage, size);
    const all = await this.rows();
    const { rows, choices } = pickRows(all, query);
    const count = (test: (row: FiledRow) => boolean) => all.reduce((n, row) => n + Number(test(row)), 0);
    return {
      data: {
        ...paginate(await this.linked(rows.slice(skip, skip + take)), rows.length, page, pageSize),
        choices,
        /** Whatever the filters. */
        summary: {
          all: all.length,
          waiting: count((row) => row.problems.includes('waiting')),
          action: count((row) => row.problems.includes('action')),
          expired: count((row) => row.due.includes('expired')),
          dueSoon: count((row) => row.due.includes('30')),
          noJob: count((row) => row.problems.includes('mismatch') && !row.wo),
          unknownJob: count((row) => row.problems.includes('mismatch') && Boolean(row.wo)),
          notCompleted: count((row) => row.problems.includes('not-completed')),
        },
      },
    };
  }

  /** The list with its filters, whole. */
  async export(query: FiledFormsQueryDto) {
    const { rows } = pickRows(await this.rows(), query);
    const column = (header: string, value: (row: FiledRow) => string | number) => ({ key: header, header, value });
    const csv = new ExportService().toCsv(rows, [
      column('Form #', (row) => row.number),
      column('Kind', (row) => KIND_WORDS[row.kind]),
      column('Form', (row) => row.type),
      column('Date', (row) => row.date),
      column('Time', (row) => row.time.replace(/^AT /, '')),
      column('WO', (row) => row.wo),
      column('Customer', (row) => row.customer),
      column('Technician', (row) => row.person),
      column('Location', (row) => row.location),
      column('Work', (row) => row.job),
      column('Source', (row) => row.source),
      column('Status', (row) => row.status),
      column('WO mismatch', (row) => (row.problems.includes('mismatch') ? 'YES' : 'NO')),
      column('Earliest expiry / due', (row) => row.expiry),
      column('Hazards', (row) => (row.kind === 'jsa' ? row.hazards : '')),
      column('Reviewer', (row) => row.reviewer),
      column('Reviewer is', (row) => row.reviewerMeta),
      column('GPS', (row) => row.gps),
    ]);
    return { data: { csv, filename: `safety-forms-${today()}.csv` } };
  }

  /** One page of rows with the pages of what they name, and where each form opens. */
  private async linked(rows: FiledRow[]) {
    const numbers = rows.filter((row) => row.source === 'CLIENT FORM' && (row.kind === 'jsa' || row.kind === 'permit')).map((row) => row.number);
    const [jobs, customers, people, submissions] = await Promise.all([
      this.prisma.workOrder.findMany({ where: { code: { in: [...new Set(rows.map((row) => row.wo).filter(Boolean))] }, archivedAt: null }, select: { id: true, code: true } }),
      customerIdsByName(this.prisma, rows.map((row) => row.customer)),
      employeeIdsByName(this.prisma, rows.map((row) => row.person)),
      this.prisma.safetyFormSubmission.findMany({ where: { submissionNumber: { in: numbers }, form: { code: { startsWith: 'SF-HANDOFF-' } } }, select: { id: true, submissionNumber: true } }),
    ]);
    const jobIds = new Map(jobs.map((job) => [job.code, job.id]));
    const link = (ids: Map<string, string>, name: string) => (name ? { id: ids.get(name.toLowerCase()) ?? null, name } : null);
    return rows.map(({ submissionId, wo, person, customer, words: _words, ...row }) => {
      const filed = submissions.filter((one) => one.submissionNumber === row.number);
      const formId = row.kind === 'air' || row.kind === 'site' || row.kind === 'submittal' ? recordFormId(row.kind, row.number) : (submissionId ?? (filed.length === 1 ? filed[0].id : null));
      return {
        ...row,
        workOrder: wo ? { id: jobIds.get(wo) ?? null, code: wo } : null,
        customer: link(customers, customer),
        person: link(people, person),
        // A review started here has no form; a number two forms share lets the reader choose. Both are on the review page.
        href: formId ? `/forms/${encodeURIComponent(formId)}` : `/safety/permits/${encodeURIComponent(row.number)}`,
      };
    });
  }
}

const KIND_WORDS: Record<FormKind, string> = { jsa: 'JSA', permit: 'Permit', air: 'Air report', site: 'Equipment inspection', submittal: 'Document submittal', other: 'Other form' };
