import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ExportService } from '../../common/services/export.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { customerIdsByName, employeeIdsByName } from '../../fleet/common/record-links';
import { recordFormId } from '../../forms/form-records';
import { PrismaService } from '../../prisma/prisma.service';
import type { FiledFormsQueryDto, FormDue, FormKind, FormProblem } from './filed-forms.dto';
import { documentFiling, nameOf, permitFiling, type Filing } from './form-filings';
import { permitWindow } from './permits.data';
import { addDays, today } from './safety-input';
import { appForms, type FormTotals } from './safety-live.sync';
import { withForms } from './safety-ops.service';
import { safetyDocuments } from './safety-records.service';

/** One filed form on the list, whatever it came from. */
type FiledRow = Filing & { problems: FormProblem[]; due: FormDue[] };
type Query = Omit<FiledFormsQueryDto, 'page' | 'pageSize'>;

const DOCUMENTS = ['air', 'site', 'submittal'];

/** What can be picked from a list: the value a row has for it, or the values. */
const CHOICES = {
  kind: Prisma.sql`kind`,
  type: Prisma.sql`type`,
  status: Prisma.sql`status`,
  problem: Prisma.sql`unnest(problems)`,
  due: Prisma.sql`unnest(due)`,
  // A form without one can still be found: "—".
  customer: Prisma.sql`COALESCE(NULLIF(customer, ''), '—')`,
  // The client's forms spell one person in capitals and in small letters.
  person: Prisma.sql`COALESCE(NULLIF(upper(person), ''), '—')`,
  reviewer: Prisma.sql`reviewer`,
};
type Choice = keyof typeof CHOICES;
const NAMES = Object.keys(CHOICES) as Choice[];

const SORTS = new Map([
  ['date', Prisma.sql`date`],
  ['expiry', Prisma.sql`"expiryAt"`],
  ['customer', Prisma.sql`upper(customer)`],
  ['status', Prisma.sql`status`],
  ['type', Prisma.sql`type`],
  ['id', Prisma.sql`number`],
]);

/** The order of every screen on every database: by character, not by the words of a language. */
function orderOf({ sort, direction }: Query) {
  const by = SORTS.get(sort ?? '') ?? SORTS.get('date')!;
  const dir = direction === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  // Forms without a date that can be read stay last either way.
  return Prisma.sql`${sort === 'expiry' ? Prisma.sql`"expiryAt" = '',` : Prisma.empty} ${by} COLLATE "C" ${dir}, number COLLATE "C" ${dir}, kind COLLATE "C" ${dir}`;
}

const SUMMARY = Prisma.sql`json_build_object(
  'all', count(*),
  'waiting', count(*) FILTER (WHERE 'waiting' = ANY(problems)),
  'action', count(*) FILTER (WHERE 'action' = ANY(problems)),
  'expired', count(*) FILTER (WHERE 'expired' = ANY(due)),
  'dueSoon', count(*) FILTER (WHERE '30' = ANY(due)),
  'noJob', count(*) FILTER (WHERE mismatch AND wo = ''),
  'unknownJob', count(*) FILTER (WHERE mismatch AND wo <> ''),
  'notCompleted', count(*) FILTER (WHERE 'not-completed' = ANY(problems)))`;
type Summary = Record<'all' | 'waiting' | 'action' | 'expired' | 'dueSoon' | 'noJob' | 'unknownJob' | 'notCompleted', number>;

/** SQL: the filters a form does not pass, by name; "rows": the search, the job and the dates, which have no list to pick from. */
function missedBy(query: Query) {
  const q = (query.q ?? '').trim().toLowerCase();
  const where: Prisma.Sql[] = [];
  if (query.from) where.push(Prisma.sql`date >= ${query.from}`);
  if (query.to) where.push(Prisma.sql`date <= ${query.to}`);
  if (query.wo) where.push(Prisma.sql`COALESCE(NULLIF(wo, ''), '—') = ${query.wo}`);
  if (q) where.push(Prisma.sql`position(${q} IN lower(concat_ws(' ', number, wo, type, status, customer, person, location, job, reviewer, source, words))) > 0`);
  const passes: Partial<Record<Choice, Prisma.Sql | ''>> = {
    kind: query.kind && Prisma.sql`kind = ANY(${query.kind.split(',')})`,
    type: query.type && Prisma.sql`type = ${nameOf(query.type)}`,
    status: query.status && Prisma.sql`status = ${query.status}`,
    problem: query.problem && Prisma.sql`${query.problem} = ANY(problems)`,
    due: query.due && Prisma.sql`${query.due} = ANY(due)`,
    customer: query.customer && Prisma.sql`${CHOICES.customer} = ${query.customer}`,
    person: query.person && Prisma.sql`${CHOICES.person} = ${query.person.toUpperCase()}`,
    reviewer: query.reviewer && Prisma.sql`reviewer = ${query.reviewer}`,
  };
  const missed = [
    ...(where.length ? [Prisma.sql`CASE WHEN NOT (${Prisma.join(where, ' AND ')}) THEN 'rows' END`] : []),
    ...NAMES.filter((name) => passes[name]).map((name) => Prisma.sql`CASE WHEN NOT (${passes[name]}) THEN ${name} END`),
  ];
  return missed.length ? Prisma.sql`array_remove(ARRAY[${Prisma.join(missed)}], NULL)` : Prisma.sql`'{}'::text[]`;
}

/** Safety & Compliance -> Safety Forms: the client's forms (FormFiling) with the app's as they are now, in one query. */
@Injectable()
export class FiledFormsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * SQL: every filed safety form (`filed`) with its problems, how its date stands and the filters it misses. What was filed
   * or changed in the app goes in as JSON, and stands in the place of the client's form with the same number.
   */
  private async filed(now: Date, query: Query = {}) {
    const permits = withForms(await appForms(this.prisma)).map(permitFiling);
    const documents = safetyDocuments().map(documentFiling);
    const numbers = (rows: Filing[]) => rows.map((row) => row.number);
    const day = today(now);
    const columns = Prisma.sql`kind, number, type, status, wo, customer, person, date, time, location, job, expiry, "expiryAt", hazards, reviewer, "reviewerMeta", source, gps, mismatch, words`;
    return Prisma.sql`given AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify([...permits, ...documents])}::jsonb) AS g(kind text, number text, type text, status text, wo text,
          customer text, person text, date text, time text, location text, job text, expiry text, "expiryAt" text, hazards int, reviewer text,
          "reviewerMeta" text, source text, gps text, mismatch boolean, words text, "submissionId" text)
      ),
      -- A permit holds until an instant ("2026-09-26T01:30:00.000Z"), a document until a day.
      filed AS MATERIALIZED (SELECT *, ${missedBy(query)} AS missed FROM (
        SELECT *,
          array_remove(ARRAY[
            CASE WHEN status IN ('IN QUEUE', 'PENDING') THEN 'waiting' END,
            CASE WHEN status = 'NOT COMPLETED' THEN 'not-completed' END,
            CASE WHEN status = 'ACTION NEEDED' THEN 'action' END,
            CASE WHEN is_day AND "expiryAt" <= ${addDays(day, 30)} THEN 'expiring' END,
            CASE WHEN mismatch THEN 'mismatch' END], NULL) AS problems,
          array_remove(CASE
            WHEN is_day THEN ARRAY[
              CASE WHEN "expiryAt" < ${day} THEN 'expired' END,
              CASE WHEN "expiryAt" BETWEEN ${day} AND ${addDays(day, 30)} THEN '30' END,
              CASE WHEN "expiryAt" BETWEEN ${day} AND ${addDays(day, 60)} THEN '60' END,
              CASE WHEN "expiryAt" BETWEEN ${day} AND ${addDays(day, 90)} THEN '90' END]
            WHEN "expiryAt" > ${now.toISOString()} AND status <> 'REJECTED' THEN ARRAY[
              'active', CASE WHEN "expiryAt" <= ${new Date(now.getTime() + 24 * 3_600_000).toISOString()} THEN 'ending' END]
            ELSE '{}' END, NULL) AS due
        FROM (
          SELECT *, "expiryAt" <> '' AND "expiryAt" NOT LIKE '%T%' AS is_day FROM (
            SELECT ${columns}, NULL AS "submissionId" FROM "FormFiling"
            WHERE NOT (number = ANY(${numbers(permits)}) AND kind <> ALL(${DOCUMENTS})) AND NOT (number = ANY(${numbers(documents)}) AND kind = ANY(${DOCUMENTS}))
            UNION ALL SELECT ${columns}, "submissionId" FROM given
          ) every_one
        ) dated
      ) standing)`;
  }

  async list({ page: askedPage, pageSize: size, ...query }: FiledFormsQueryDto) {
    const { page, pageSize, skip, take } = parsePage(askedPage, size);
    const now = new Date();
    const [found] = await this.prisma.$queryRaw<Array<{ total: number; rows: FiledRow[]; choices: Array<{ name: Choice; value: string; n: number }>; summary: Summary }>>`
      WITH ${await this.filed(now, query)}
      SELECT (SELECT count(*)::int FROM filed WHERE missed = '{}') AS total,
        (SELECT COALESCE(json_agg(page), '[]') FROM (SELECT * FROM filed WHERE missed = '{}' ORDER BY ${orderOf(query)} LIMIT ${take} OFFSET ${skip}) page) AS rows,
        -- A choice counts the rows that every other filter lets through.
        (SELECT COALESCE(json_agg(c), '[]') FROM (${Prisma.join(
          NAMES.map((name) => Prisma.sql`SELECT ${name} AS name, value, count(*) AS n FROM (SELECT ${CHOICES[name]} AS value FROM filed WHERE missed <@ ARRAY[${name}]) one WHERE value <> '' GROUP BY value`),
          ' UNION ALL ',
        )}) c) AS choices,
        (SELECT ${SUMMARY} FROM filed) AS summary`;
    const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const choicesOf = (name: Choice) =>
      found.choices
        .filter((one) => one.name === name)
        .map(({ value, n }) => ({ value, label: value, n }))
        .sort((a, b) => order(a.label.toUpperCase(), b.label.toUpperCase()) || order(a.label, b.label));
    return {
      data: {
        ...paginate(await this.linked(found.rows, now.getTime()), found.total, page, pageSize),
        choices: Object.fromEntries(NAMES.map((name) => [name, choicesOf(name)])) as Record<Choice, ReturnType<typeof choicesOf>>,
        /** Whatever the filters. */
        summary: found.summary,
      },
    };
  }

  /** What the safety dashboard says of the list. */
  async totals(now = new Date()): Promise<FormTotals> {
    const [row] = await this.prisma.$queryRaw<FormTotals[]>`
      WITH ${await this.filed(now)}
      SELECT (count(*) FILTER (WHERE status = 'REJECTED'))::int AS rejected, (count(*) FILTER (WHERE 'expiring' = ANY(problems)))::int AS expiring,
        (count(*) FILTER (WHERE mismatch))::int AS mismatch FROM filed`;
    return row;
  }

  /** The list with its filters, whole. */
  async export(query: FiledFormsQueryDto) {
    const rows = await this.prisma.$queryRaw<FiledRow[]>`WITH ${await this.filed(new Date(), query)} SELECT * FROM filed WHERE missed = '{}' ORDER BY ${orderOf(query)}`;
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
  private async linked(rows: FiledRow[], now: number) {
    const numbers = rows.filter((row) => row.source === 'CLIENT FORM' && (row.kind === 'jsa' || row.kind === 'permit')).map((row) => row.number);
    const [jobs, customers, people, submissions] = await Promise.all([
      this.prisma.workOrder.findMany({ where: { code: { in: [...new Set(rows.map((row) => row.wo).filter(Boolean))] }, archivedAt: null }, select: { id: true, code: true } }),
      customerIdsByName(this.prisma, rows.map((row) => row.customer)),
      employeeIdsByName(this.prisma, rows.map((row) => row.person)),
      this.prisma.safetyFormSubmission.findMany({ where: { submissionNumber: { in: numbers }, form: { code: { startsWith: 'SF-HANDOFF-' } } }, select: { id: true, submissionNumber: true } }),
    ]);
    const jobIds = new Map(jobs.map((job) => [job.code, job.id]));
    const link = (ids: Map<string, string>, name: string) => (name ? { id: ids.get(name.toLowerCase()) ?? null, name } : null);
    return rows.map((row) => {
      const filed = submissions.filter((one) => one.submissionNumber === row.number);
      const formId = row.submissionId ?? (row.kind === 'air' || row.kind === 'site' || row.kind === 'submittal' ? recordFormId(row.kind, row.number) : filed.length === 1 ? filed[0].id : null);
      return {
        kind: row.kind,
        number: row.number,
        type: row.type,
        status: row.status,
        date: row.date,
        time: row.time,
        location: row.location,
        job: row.job,
        expiry: row.expiry,
        expiryAt: row.expiryAt,
        // "EXPIRES IN 3H 10M", on a permit in its last 24 hours.
        expiresIn: row.due.includes('ending') ? permitWindow({ status: row.status, expiresAt: row.expiryAt }, now).expiresIn : '',
        hazards: row.hazards,
        reviewer: row.reviewer,
        reviewerMeta: row.reviewerMeta,
        source: row.source,
        gps: row.gps,
        problems: row.problems,
        due: row.due,
        workOrder: row.wo ? { id: jobIds.get(row.wo) ?? null, code: row.wo } : null,
        customer: link(customers, row.customer),
        person: link(people, row.person),
        // A review started here has no form; a number two forms share lets the reader choose. Both are on the review page.
        href: formId ? `/forms/${encodeURIComponent(formId)}` : `/safety/permits/${encodeURIComponent(row.number)}`,
      };
    });
  }
}

const KIND_WORDS: Record<FormKind, string> = { jsa: 'JSA', permit: 'Permit', air: 'Air report', site: 'Equipment inspection', submittal: 'Document submittal', calibration: 'Calibration report', rental: 'Rental report', 'stop-card': 'Stop card', incident: 'Incident report', other: 'Other form' };
