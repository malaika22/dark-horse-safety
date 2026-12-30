import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { paginate, parsePage } from '../common/utils/pagination.util';
import { PrismaService } from '../prisma/prisma.service';
import type { OverrideLogQueryDto } from './dto/settings.dto';

/** What was let past, as the page's filter names it. One override can be of several kinds: a person and a truck. */
export const OVERRIDE_KINDS = {
  PERSON: 'Person',
  TRUCK: 'Truck',
  EQUIPMENT: 'Equipment',
  FORM: 'Form',
  QUOTE: 'Quote',
  PO: 'Customer PO',
  CUSTOMER: 'Customer',
  CONFLICT: 'Earlier conflict',
} as const;
export type OverrideKind = keyof typeof OVERRIDE_KINDS;

type Row = {
  id: string;
  at: Date;
  action: string;
  type: string;
  recordId: string;
  passed: string;
  kinds: OverrideKind[];
  fields: { technician?: string; employeeId?: string; day?: string; asset?: string; code?: string } | null;
  reason: string;
  by: string;
  jobCode: string | null;
  quoteId: string | null;
  quote: string | null;
  customerId: string | null;
  customer: string | null;
};
type Link = { label: string; href: string | null };

/**
 * Every rule a manager let something past, read from the history. Each one is one event of the job (or the
 * calibration); the lines the person and the truck get beside it (EMPLOYEE, TRUCK) are the same override and stay out.
 * "blocks" holds the ids of the checks ("TIME_OFF:<id>"), so the kind comes from the event itself.
 * shortcut: reads all WORK_ORDER events of the period; past a few 100,000 of them give RecordEvent an index on (action, createdAt).
 */
const LOG = Prisma.sql`
  SELECT e.id, e."createdAt" AS at, e.action, e."recordType" AS type, e."recordId", e.new AS fields, e.reason, e."userName" AS by,
         w.code AS "jobCode", q.id AS "quoteId", e.new->>'quote' AS quote, c.id AS "customerId", c.name AS customer,
         CASE e.action
           WHEN 'START_ALLOWED' THEN 'Not sent in before the work: ' || COALESCE(e.new->>'forms', 'a form') || '.'
           WHEN 'MADE_FROM_QUOTE' THEN COALESCE(e.old->>'conflict', 'The quote was not ready to become a job.')
           ELSE e.old->>'conflict'
         END AS passed,
         CASE
           WHEN e.action = 'START_ALLOWED' THEN ARRAY['FORM']
           WHEN e.action = 'MADE_FROM_QUOTE' THEN ARRAY['QUOTE']
           WHEN e."recordType" = 'CALIBRATION' THEN ARRAY['EQUIPMENT']
           -- One from before the checks were kept: only its words are known.
           WHEN e.new->'blocks' IS NULL THEN ARRAY['CONFLICT']
           ELSE array_remove(ARRAY[
             CASE WHEN (e.new->'blocks')::text ~ '"(PERSON|TIME_OFF|ON_LEAVE|OTHER_JOB|CERTIFICATE|CERTIFICATES_NEEDED):' THEN 'PERSON' END,
             CASE WHEN (e.new->'blocks')::text ~ '"(TRUCK_EQUIPMENT|TRUCK_CALIBRATION|EQUIPMENT_NEEDED):' THEN 'EQUIPMENT' END,
             CASE WHEN (e.new->'blocks')::text ~ '"FORMS_BEFORE_WORK:' THEN 'FORM' END,
             CASE WHEN (e.new->'blocks')::text ~ '"CUSTOMER_PO:' THEN 'PO' END,
             CASE WHEN (e.new->'blocks')::text ~ '"CUSTOMER:' THEN 'CUSTOMER' END,
             -- Everything else is about the truck itself.
             CASE WHEN (e.new->'blocks')::text ~ '"(?!PERSON:|TIME_OFF:|ON_LEAVE:|OTHER_JOB:|CERTIFICATE:|CERTIFICATES_NEEDED:|TRUCK_EQUIPMENT:|TRUCK_CALIBRATION:|EQUIPMENT_NEEDED:|FORMS_BEFORE_WORK:|CUSTOMER_PO:|CUSTOMER:)[A-Z_]+:' THEN 'TRUCK' END
           ], NULL)
         END AS kinds
  FROM "RecordEvent" e
  LEFT JOIN "WorkOrder" w ON e."recordType" = 'WORK_ORDER' AND w.id = e."recordId"
  LEFT JOIN "Quote" q ON e.action = 'MADE_FROM_QUOTE' AND q."quoteNumber" = e.new->>'quote'
  LEFT JOIN "Customer" c ON c.id = COALESCE(q."customerId", e.new->>'customerId')
  WHERE e.reason IS NOT NULL
    AND ((e."recordType" IN ('WORK_ORDER', 'CALIBRATION') AND e.action = 'OVERRIDE' AND e.old->>'conflict' IS NOT NULL)
      OR (e."recordType" = 'WORK_ORDER' AND e.action IN ('START_ALLOWED', 'MADE_FROM_QUOTE')))`;

/** "Q. TECH" on 2027-03-05: the row as the page shows it. */
export function overrideRow({ type, action, fields, ...row }: Row) {
  const job: Link | null = type === 'WORK_ORDER' ? { label: row.jobCode ?? 'Deleted job', href: row.jobCode && `/operations/work-orders/${row.recordId}` } : null;
  const quote: Link | null = action === 'MADE_FROM_QUOTE' ? { label: row.quote ?? 'Quote', href: row.quoteId && `/crm/quotes/${row.quoteId}` } : null;
  const calibration: Link | null = type === 'CALIBRATION' && fields?.code ? { label: fields.code, href: `/fleet/calibration/${fields.code}` } : null;
  const about: Link | null = fields?.technician
    ? { label: fields.technician, href: fields.employeeId ? `/hr/employees/${fields.employeeId}` : null }
    : fields?.asset
      ? { label: fields.asset, href: `/fleet/assets/${encodeURIComponent(fields.asset)}` }
      : row.customer
        ? { label: row.customer, href: `/crm/accounts/${row.customerId}` }
        : null;
  return {
    id: row.id,
    at: row.at.toISOString(),
    passed: row.passed,
    kinds: row.kinds.map((value) => ({ value, label: OVERRIDE_KINDS[value] })),
    record: (quote ?? job ?? calibration)!,
    /** The job a quote became. */
    alsoOn: quote ? job : null,
    about,
    /** The yard day the person was put on the job for. */
    day: fields?.day ?? null,
    reason: row.reason,
    by: row.by,
  };
}

/** Settings → Override Log. */
@Injectable()
export class OverrideLogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: OverrideLogQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const q = query.q?.trim().toLowerCase();
    const since = query.days ? new Date(Date.now() - query.days * 86_400_000).toISOString() : null;
    const found = Prisma.sql`
      FROM (${LOG}) log
      WHERE ${since ? Prisma.sql`at >= (${since}::timestamptz AT TIME ZONE 'UTC')` : Prisma.sql`TRUE`}
        AND ${q ? Prisma.sql`position(${q} IN lower(concat_ws(' ', passed, reason, by, "jobCode", quote, customer, fields->>'technician', fields->>'asset', fields->>'code'))) > 0` : Prisma.sql`TRUE`}`;
    const ofKind = query.kind ? Prisma.sql`AND ${query.kind} = ANY(kinds)` : Prisma.empty;
    const [rows, [{ total }], kinds, [{ any }]] = await this.prisma.$transaction([
      this.prisma.$queryRaw<Row[]>`SELECT * ${found} ${ofKind} ORDER BY at DESC, id DESC LIMIT ${take} OFFSET ${skip}`,
      this.prisma.$queryRaw<Array<{ total: number }>>`SELECT count(*)::int AS total ${found} ${ofKind}`,
      this.prisma.$queryRaw<Array<{ kind: OverrideKind; n: number }>>`SELECT kind, count(*)::int AS n FROM (SELECT unnest(kinds) AS kind ${found}) kinds GROUP BY kind`,
      this.prisma.$queryRaw<Array<{ any: boolean }>>`SELECT EXISTS (${LOG}) AS any`,
    ]);
    return {
      data: {
        ...paginate(rows.map(overrideRow), total, page, pageSize),
        /** Only the kinds there are, with the other filters. */
        kinds: (Object.keys(OVERRIDE_KINDS) as OverrideKind[]).flatMap((value) => {
          const n = kinds.find((row) => row.kind === value)?.n;
          return n ? [{ value, label: OVERRIDE_KINDS[value], n }] : [];
        }),
        /** False: nobody ever overrode anything, so the page says that instead of "nothing found". */
        any,
      },
    };
  }
}
