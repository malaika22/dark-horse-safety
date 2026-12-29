import { Prisma } from '@prisma/client';

type Db = { $queryRaw<T>(query: Prisma.Sql): Promise<T> };

/** What a finished client job is called instead of "Complete": the client's files hold nothing for it but the work order. */
export type JobLabel = 'NO_PAPERWORK' | 'SCHEDULED';
const JOB_LABELS: JobLabel[] = ['NO_PAPERWORK', 'SCHEDULED'];
export const isJobLabel = (value: string): value is JobLabel => JOB_LABELS.includes(value as JobLabel);

const KEEP_MS = 5 * 60_000;
const clientJobs = new WeakMap<Db, { at: number; codes: Promise<Set<string>> }>();

/**
 * Jobs the client's own records say something about: the ones on the Forms and Billing tabs that have no row of their own
 * in the app, and what the work order itself carries (a technician, tickets, calibration reports, time corrections, pay).
 * Only a load of the client's files changes these, so they are kept for a few minutes.
 */
function jobsWithRecords(db: Db) {
  const kept = clientJobs.get(db);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.codes;
  const some = (key: string) =>
    Prisma.sql`(jsonb_typeof(payload->${key}) = 'array' AND payload->${key} <> '[]'::jsonb)`;
  const codes = db
    .$queryRaw<Array<{ code: string }>>(Prisma.sql`
      SELECT DISTINCT payload->>'wo_number' AS code FROM "HandoffRecord"
      WHERE dataset IN ('air_report', 'equipment_inspection', 'audit', 'supp_document_submittals', 'supp_calibration_gas_readings',
          'supp_fleet_inspection_details', 'supp_vendor_purchase_orders', 'supp_purchase_orders_v8', 'supp_extra_forms_v8',
          'supp_sse_mentor_ratings', 'supp_expenses', 'supp_customer_quotes', 'supp_sales_activity')
        AND payload->>'wo_number' <> ''
      UNION
      SELECT payload->>'wo_number' FROM "HandoffRecord"
      WHERE dataset = 'work_order' AND payload->>'wo_number' <> ''
        AND (trim(payload->>'tech_name') <> '' OR payload->'payroll_summary'->>'matched' = 'true'
          OR ${some('sales_ticket_numbers')} OR ${some('other_revenue_documents')}
          OR ${some('customer_equipment_services')} OR ${some('time_corrections')})`)
    .then((rows) => new Set(rows.map((row) => row.code)));
  clientJobs.set(db, { at: Date.now(), codes });
  codes.catch(() => clientJobs.delete(db));
  return codes;
}

/**
 * The client's jobs with no ticket, form of any kind, timesheet, equipment, crew, picture or billed amount, by work order
 * id: the sources of the job page's tabs, so the label never contradicts a tab that shows something. Every client job is
 * stored as COMPLETE, and stays so: checks and rules use the stored status, this is only what is shown and filtered.
 * A job dated after the last day the client filed a form had not happened yet when the files were made: SCHEDULED.
 * Of the given jobs, or of all of them.
 */
export async function jobLabels(db: Db, ids?: string[]): Promise<Map<string, JobLabel>> {
  if (ids && !ids.length) return new Map();
  const [codes, rows] = await Promise.all([
    jobsWithRecords(db),
    db.$queryRaw<Array<{ id: string; code: string; later: boolean }>>(Prisma.sql`
      WITH files AS (
        SELECT max(s."submittedAt")::date AS last FROM "SafetyFormSubmission" s
        JOIN "SafetyForm" f ON f.id = s."formId" WHERE f.code LIKE 'SF-HANDOFF-%'
      )
      SELECT w.id, w.code, COALESCE(w."serviceDate"::date > (SELECT last FROM files), false) AS later
      FROM "WorkOrder" w
      WHERE w."recordKind" = 'work_order' AND w.status = 'COMPLETE' AND w."archivedAt" IS NULL
        AND COALESCE(w.amount, 0) = 0 AND w."quoteId" IS NULL
        ${ids ? Prisma.sql`AND w.id = ANY(${ids})` : Prisma.empty}
        AND NOT EXISTS (SELECT 1 FROM "SalesTicket" t WHERE t."workOrderId" = w.id AND t."archivedAt" IS NULL)
        AND NOT EXISTS (SELECT 1 FROM "SafetyFormSubmission" s WHERE s."workOrderId" = w.id)
        AND NOT EXISTS (SELECT 1 FROM "FleetInspection" i WHERE i."workOrderId" = w.id AND i."archivedAt" IS NULL)
        AND NOT EXISTS (SELECT 1 FROM "TimeEntry" e WHERE e."workOrderCode" = w.code AND e."archivedAt" IS NULL)
        AND NOT EXISTS (SELECT 1 FROM "WorkOrderAsset" a WHERE a."workOrderId" = w.id)
        AND NOT EXISTS (SELECT 1 FROM "DispatchAssignment" d WHERE d."workOrderId" = w.id AND d.status <> 'CANCELLED')
        AND NOT EXISTS (SELECT 1 FROM "PurchaseOrder" o WHERE o."workOrderId" = w.id)
        AND NOT EXISTS (SELECT 1 FROM "CloseoutReview" c WHERE c."workOrderId" = w.id)
        -- Only the signature on the work order form itself is not a picture of the job.
        AND NOT EXISTS (SELECT 1 FROM "WorkOrderPhoto" p WHERE p."workOrderId" = w.id AND NOT COALESCE(
          p."formName" = 'WORK ORDER' AND (p.kind = 'signature' OR p."columnName" ILIKE '%signature%'), false))`),
  ]);
  return new Map(rows.filter((row) => !codes.has(row.code)).map((row) => [row.id, row.later ? 'SCHEDULED' : 'NO_PAPERWORK']));
}
