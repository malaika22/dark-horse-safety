import { Injectable, NotFoundException } from '@nestjs/common';
import { DispatchAssignmentStatus, Prisma } from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import {
  CHARGED_TICKET,
  jobCharges,
  type ClientBilling,
} from '../../crm/work-orders/work-order-detail';
import { AssetsService } from '../../fleet/assets/assets.service';
import { asciiSafe } from '../../fleet/common/fleet.util';
import { slug } from '../../fleet/trucks/trucks.snapshot';
import { PrismaService } from '../../prisma/prisma.service';
import { loadSseForms, type SseForm } from '../training/sse-forms';
import { requestDays } from '../time-off/time-off.service';
import { shownStatus } from '../time-off/time-off-status';
import { shownStatuses } from '../../crm/work-orders/job-shown';

type Page = { page?: number; pageSize?: number };

const ymd = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const round = (n: number) => Math.round(n * 100) / 100;
const list = (value: unknown) =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
const names = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : [];
const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** The person's truck as the Fleet pages name it, with the id of its page; null when they have none. */
export function truckOf(assigned: string | null) {
  const name = asciiSafe((assigned ?? '').trim().toUpperCase());
  return name ? { id: slug(name), name } : null;
}

/** Dispatch rows that did not put the person on the job. */
export const NOT_ON_JOB: DispatchAssignmentStatus[] = ['CANCELLED', 'DECLINED', 'REASSIGNED'];

/** Jobs the person was put on; the client's test jobs stay hidden, as on the Work Orders list. */
export const jobsOf = (employeeId: string): Prisma.WorkOrderWhereInput => ({
  isTest: false,
  dispatchAssignments: {
    some: {
      employeeId,
      status: { notIn: NOT_ON_JOB },
    },
  },
});
export const ticketsOf = (employeeId: string) => ({
  employeeId,
  archivedAt: null,
});
export const timeOf = (employeeId: string) => ({
  employeeId,
  archivedAt: null,
});
/** Forms sent from the phone app carry the employee's id. */
export const phoneFormsOf = (employeeId: string) => ({
  submittedById: employeeId,
});

/** The client's correction forms that name no job, by the spellings the person name map gives this payroll name. */
const correctionsOf = (payrollName: string) => Prisma.sql`
  FROM "HandoffRecord"
  WHERE dataset = 'time_correction' AND lower(payload->>'employee_name') IN (
    SELECT lower("recordKey") FROM "HandoffRecord"
    WHERE dataset IN ('person_name_map', 'payroll_name_alias')
      AND COALESCE(payload->>'employee_key', payload->>'adp_name') = ${payrollName})`;

/**
 * The tabs of the employee page, each read when it is opened. Jobs, tickets, time, training and time off are matched
 * by the employee's id only; the client's rating and correction forms by the payroll name they are filed under.
 * `manager` false leaves out hours, leave types and ratings.
 */
@Injectable()
export class EmployeeRecordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
  ) {}

  /** How many forms the Forms tab lists for this viewer. */
  async formCount(id: string, payrollName: string | null, manager: boolean) {
    const counts = await Promise.all([
      payrollName
        ? loadSseForms(this.prisma, payrollName).then((f) => f.length)
        : 0,
      this.prisma.safetyFormSubmission.count({ where: phoneFormsOf(id) }),
      this.prisma.closeoutReview.count({ where: phoneFormsOf(id) }),
      manager
        ? this.prisma.timeEditRequest.count({ where: { employeeId: id } })
        : 0,
      manager && payrollName
        ? this.prisma.$queryRaw<
            Array<{ n: number }>
          >`SELECT count(*)::int n ${correctionsOf(payrollName)}`.then(
            ([row]) => row?.n ?? 0,
          )
        : 0,
    ]);
    return counts.reduce((sum, n) => sum + n, 0);
  }

  /** The rows of the Truck & equipment tab: the truck, what is on it, and what the person was given. */
  async equipmentCount(person: { assignedTruck: string | null; assignedEquipment: unknown; ppeIssued: unknown }) {
    const truck = truckOf(person.assignedTruck);
    const onTruck = truck ? (await this.assets.catalog()).filter((a) => a.parentTruck === truck.name).length : 0;
    return (truck ? 1 : 0) + onTruck + names(person.assignedEquipment).length + names(person.ppeIssued).length;
  }

  async jobs(id: string, query: Page, manager: boolean) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const where = jobsOf(id);
    const [total, rows] = await Promise.all([
      this.prisma.workOrder.count({ where }),
      this.prisma.workOrder.findMany({
        where,
        skip,
        take,
        // A new job without a date yet comes first.
        orderBy: [
          { serviceDate: { sort: 'desc', nulls: 'first' } },
          { code: 'desc' },
        ],
        select: {
          id: true,
          code: true,
          status: true,
          jobType: true,
          serviceDate: true,
          serviceEndDate: true,
          submissionNumber: true,
          customer: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
        },
      }),
    ]);
    const unnamed = rows.flatMap((r) =>
      !r.location && r.submissionNumber ? [r.submissionNumber] : [],
    );
    const [sites, entries] = await Promise.all([
      // The site as typed on the client's form, for jobs whose site is not in the site list.
      unnamed.length
        ? this.prisma.$queryRaw<Array<{ key: string; site: string }>>`
            SELECT "recordKey" AS key, trim(payload->>'location_name') AS site FROM "HandoffRecord"
            WHERE dataset = 'work_order' AND "recordKey" = ANY(${unnamed}) AND trim(payload->>'location_name') <> ''`
        : ([] as Array<{ key: string; site: string }>),
      this.prisma.timeEntry.groupBy({
        by: ['workOrderCode'],
        where: {
          ...timeOf(id),
          duplicateOfId: null,
          workOrderCode: { in: manager ? rows.map((r) => r.code) : [] },
        },
        _sum: { hours: true },
      }),
    ]);
    const siteOf = new Map(sites.map((s) => [s.key, s.site]));
    const shownOf = await shownStatuses(this.prisma, rows);
    const hoursOf = new Map(
      entries.map((e) => [e.workOrderCode, Number(e._sum.hours ?? 0)]),
    );
    return {
      data: paginate(
        rows.map((job) => ({
          id: job.id,
          code: job.code,
          status: job.status,
          // The status as the job's own page words it.
          ...shownOf.get(job.id),
          jobType: job.jobType,
          date: ymd(job.serviceDate),
          endDate: ymd(job.serviceEndDate),
          customer: job.customer,
          location: job.location,
          siteText: job.location
            ? null
            : (siteOf.get(job.submissionNumber ?? '') ?? null),
          // Timesheets are for admins and supervisors; null when no time is recorded on the job.
          ...(manager
            ? {
                hours: hoursOf.has(job.code)
                  ? round(hoursOf.get(job.code)!)
                  : null,
              }
            : {}),
        })),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** What customers were billed on this person's tickets. Never pay, and never sent together with it. */
  async tickets(id: string, query: Page) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const where = ticketsOf(id);
    const [total, rows] = await Promise.all([
      this.prisma.salesTicket.count({ where }),
      this.prisma.salesTicket.findMany({
        where,
        skip,
        take,
        orderBy: [{ workOrder: { serviceDate: 'desc' } }, { code: 'desc' }],
        select: {
          ...CHARGED_TICKET,
          customer: { select: { id: true, name: true } },
          workOrder: {
            select: {
              id: true,
              code: true,
              serviceDate: true,
              submissionNumber: true,
              amount: true,
            },
          },
        },
      }),
    ]);
    const keys = rows.flatMap((r) =>
      r.submissionNumber && r.workOrder?.submissionNumber
        ? [r.workOrder.submissionNumber]
        : [],
    );
    const billing = keys.length
      ? await this.prisma.$queryRaw<Array<ClientBilling & { key: string }>>`
          SELECT "recordKey" AS key, payload->'sales_ticket_numbers' AS "ticketNumbers", payload->'sales_ticket_totals' AS "ticketTotals",
                 payload->'sales_line_items' AS lines, payload->'other_revenue_documents' AS "otherDocuments",
                 payload->'other_revenue_line_items' AS "otherLines"
          FROM "HandoffRecord" WHERE dataset = 'work_order' AND "recordKey" = ANY(${keys})`
      : [];
    const numbers = billing.flatMap((b) =>
      Array.isArray(b.ticketNumbers)
        ? b.ticketNumbers.filter((n): n is string => typeof n === 'string')
        : [],
    );
    const totals = numbers.length
      ? await this.prisma.$queryRaw<
          Array<{ ticket: string; total: number | null }>
        >`
          SELECT payload->>'sales_ticket' ticket, (payload->>'invoiced_total_derived')::float8 total FROM "HandoffRecord"
          WHERE dataset = 'supp_sales_ticket_derived' AND payload->>'sales_ticket' = ANY(${numbers})`
      : [];
    const invoiced = new Map(
      totals.flatMap((t) =>
        t.total == null ? [] : [[t.ticket, t.total] as const],
      ),
    );
    const clientOf = new Map(billing.map((b) => [b.key, b]));
    return {
      data: paginate(
        rows.map((row) => {
          const job = row.workOrder;
          const charges = jobCharges({
            // A ticket made in the app shows its own lines, also on a client job.
            client:
              (row.submissionNumber &&
                clientOf.get(job?.submissionNumber ?? '')) ||
              null,
            invoiced,
            tickets: [row],
            quoteAmount: null,
            loadedAmount: job?.amount == null ? null : Number(job.amount),
          });
          return {
            id: row.id,
            code: row.code,
            date: ymd(job?.serviceDate ?? null) ?? row.createdAt.toISOString(),
            customer: row.customer,
            job: job && { id: job.id, code: job.code },
            total: charges.billed ?? charges.waiting,
            documents: charges.documents,
          };
        }),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** Time entries under their pay cycle, newest cycle first, a page of cycles at a time. Managers only. */
  async time(id: string, query: Page) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const groups = await this.prisma.timeEntry.groupBy({
      by: ['cycleLabel'],
      where: timeOf(id),
      _max: { workDate: true },
      orderBy: { _max: { workDate: 'desc' } },
    });
    const labels = groups.slice(skip, skip + take).map((g) => g.cycleLabel);
    const [cycles, entries] = await Promise.all([
      this.prisma.payCycle.findMany({
        where: { code: { in: labels } },
        select: { code: true, startDate: true, endDate: true },
      }),
      this.prisma.timeEntry.findMany({
        where: { ...timeOf(id), cycleLabel: { in: labels } },
        orderBy: [{ workDate: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          workDate: true,
          cycleLabel: true,
          category: true,
          hours: true,
          clockIn: true,
          clockOut: true,
          status: true,
          customerName: true,
          workOrderCode: true,
          workOrderId: true,
          duplicateOfId: true,
        },
      }),
    ]);
    const jobs = await this.prisma.workOrder.findMany({
      where: {
        code: {
          in: [...new Set(entries.flatMap((e) => e.workOrderCode ?? []))],
        },
      },
      select: { id: true, code: true },
    });
    const jobId = new Map(jobs.map((j) => [j.code, j.id]));
    const cycleOf = new Map(cycles.map((c) => [c.code, c]));
    return {
      data: paginate(
        labels.map((label) => {
          const mine = entries.filter((e) => e.cycleLabel === label);
          const byType = new Map<string, number>();
          // A client row that repeats another entry is listed but not counted again.
          for (const e of mine)
            if (!e.duplicateOfId)
              byType.set(
                e.category,
                (byType.get(e.category) ?? 0) + Number(e.hours),
              );
          return {
            label,
            start: ymd(cycleOf.get(label)?.startDate ?? null),
            end: ymd(cycleOf.get(label)?.endDate ?? null),
            hours: round([...byType.values()].reduce((sum, h) => sum + h, 0)),
            byType: [...byType].map(([type, hours]) => ({
              type,
              hours: round(hours),
            })),
            entries: mine.map((e) => ({
              id: e.id,
              date: ymd(e.workDate),
              category: e.category,
              hours: Number(e.hours),
              clockIn: e.clockIn,
              clockOut: e.clockOut,
              status: e.status,
              customerName: e.customerName,
              job: e.workOrderCode
                ? {
                    id: e.workOrderId ?? jobId.get(e.workOrderCode) ?? null,
                    code: e.workOrderCode,
                  }
                : null,
              repeated: Boolean(e.duplicateOfId),
            })),
          };
        }),
        groups.length,
        page,
        pageSize,
      ),
    };
  }

  async forms(id: string, manager: boolean) {
    const { displayName: name } = await this.person(id);
    const [sse, sent, closeouts, edits, corrections] = await Promise.all([
      name ? loadSseForms(this.prisma, name) : ([] as SseForm[]),
      this.prisma.safetyFormSubmission.findMany({
        where: phoneFormsOf(id),
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          code: true,
          status: true,
          submittedAt: true,
          workOrderCode: true,
          form: { select: { title: true, code: true } },
        },
      }),
      this.prisma.closeoutReview.findMany({
        where: phoneFormsOf(id),
        orderBy: { submittedAt: 'desc' },
        select: {
          id: true,
          status: true,
          submittedAt: true,
          workOrder: { select: { id: true, code: true } },
        },
      }),
      // Times and reasons are timesheet data: admins and supervisors only.
      manager
        ? this.prisma.timeEditRequest.findMany({
            where: { employeeId: id },
            orderBy: { workDate: 'desc' },
            select: {
              id: true,
              workDate: true,
              status: true,
              type: true,
              workOrderCode: true,
            },
          })
        : [],
      manager && name
        ? this.prisma.$queryRaw<
            Array<{
              submission: string | null;
              date: string | null;
              clockIn: string | null;
              clockOut: string | null;
              reason: string | null;
            }>
          >`SELECT payload->>'submission_number' submission, payload->>'date' date, payload->>'requested_clock_in' "clockIn",
                   payload->>'requested_clock_out' "clockOut", payload->>'reason' reason ${correctionsOf(name)}
            ORDER BY payload->>'date' DESC NULLS LAST, "recordKey"`
        : [],
    ]);
    return {
      data: {
        sse: sse.map((f) => {
          const asSse = f.sseKey === name;
          return {
            id: f.id,
            date: f.date,
            number: f.number,
            role: asSse ? 'SSE' : 'MENTOR',
            with: asSse ? f.mentor : f.sse,
            withId: (asSse ? f.mentorEmployeeId : f.sseEmployeeId) ?? null,
            submitter: f.submitter,
            ...(manager
              ? { rating: f.submitter === 'SSE' ? f.mentorRating : f.sseRating }
              : {}),
          };
        }),
        sent: sent.map((f) => ({
          number: f.code,
          name: f.form.title,
          date: f.submittedAt?.toISOString() ?? null,
          draft: f.status === 'DRAFT',
          workOrderCode: f.workOrderCode,
          // As on the work order page: JSAs and permits open in the form viewer, once they are sent.
          href:
            f.status !== 'DRAFT' &&
            /JSA|PERMIT|PTW/i.test(`${f.form.title} ${f.form.code}`)
              ? `/forms/${f.id}`
              : null,
        })),
        closeouts: closeouts.map((c) => ({
          ...c,
          submittedAt: c.submittedAt.toISOString(),
        })),
        timeEdits: edits.map(({ workDate, ...e }) => ({
          ...e,
          date: ymd(workDate),
        })),
        timeCorrections: corrections,
      },
    };
  }

  async training(id: string, manager: boolean) {
    const [person, certificates, rows] = await Promise.all([
      this.person(id),
      // Certificates with an uploaded file are made in the app; the client's own have none and repeat a record.
      this.prisma.trainingCertificate.findMany({ where: { employeeId: id, fileUrl: { not: null } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }),
      this.prisma.trainingRecord.findMany({
        where: { employeeId: id },
        orderBy: [
          { completedAt: { sort: 'desc', nulls: 'last' } },
          { id: 'asc' },
        ],
        select: {
          id: true,
          topic: true,
          kind: true,
          completedAt: true,
          expiryAt: true,
          instructor: true,
          issuingBody: true,
          score: true,
          status: true,
          submissionNumber: true,
          certificateUrl: true,
        },
      }),
    ]);
    return {
      data: [
        // Added from the Employees list: kept on the employee, beside the records and never instead of them.
        ...list(person.trainingCerts).map((c) => ({
          id: String(c.id),
          topic: text(c.name) ?? 'Training',
          kind: null,
          date: null,
          expiresAt: text(c.expiresAt),
          instructor: null,
          source: null,
          score: null,
          status: text(c.status) ?? 'PENDING',
          submissionNumber: null,
          certificateUrl: null,
        })),
        ...certificates.map((c) => ({
          id: c.id,
          topic: c.label,
          kind: null,
          date: null,
          expiresAt: ymd(c.expiryAt),
          instructor: null,
          source: c.issuingBody,
          score: null,
          status: c.verification,
          submissionNumber: null,
          certificateUrl: c.fileUrl,
        })),
        ...rows.map((r) => ({
          id: r.id,
          topic: r.topic,
          kind: r.kind,
          date: ymd(r.completedAt),
          expiresAt: ymd(r.expiryAt),
          instructor: r.instructor,
          source: r.issuingBody,
          // An SSE score is a rating of the person.
          score: manager || r.kind !== 'SSE' ? r.score : null,
          status: r.status,
          submissionNumber: r.submissionNumber,
          certificateUrl: r.certificateUrl,
        })),
      ],
    };
  }

  async timeOff(id: string, manager: boolean) {
    const [{ displayName }, rows] = await Promise.all([
      this.person(id),
      this.prisma.timeOffRequest.findMany({
        where: { employeeId: id, archivedAt: null },
        orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          type: true,
          status: true,
          startDate: true,
          endDate: true,
          dayCount: true,
          adminNote: true,
        },
      }),
    ]);
    const items = rows.map((r) => ({
      id: r.id,
      status: shownStatus(r),
      start: ymd(r.startDate)!,
      end: ymd(r.endDate)!,
      days: requestDays(r.startDate, r.endDate, r.dayCount),
      ...(manager ? { type: r.type } : {}),
    }));
    return {
      data: {
        items,
        ...(manager ? { paid: await this.paidLeave(displayName) } : {}),
      },
    };
  }

  /** The person's truck and the assets kept on it, as the Assets list places them, and what the office noted as given out. */
  async equipment(id: string) {
    const person = await this.person(id);
    const truck = truckOf(person.assignedTruck);
    const assets = truck
      ? (await this.assets.catalog()).filter(
          (a) => a.parentTruck === truck.name,
        )
      : [];
    return {
      data: {
        assets: assets
          .map((a) => ({
            code: a.assetCode,
            label: a.assetLabel,
            type: a.equipmentType || null,
            status: a.status,
          }))
          .sort((a, b) => a.code.localeCompare(b.code)),
        given: names(person.assignedEquipment),
        ppe: names(person.ppeIssued),
      },
    };
  }

  private async person(id: string) {
    const person = await this.prisma.employee.findUnique({
      where: { id },
      select: {
        displayName: true,
        assignedTruck: true,
        assignedEquipment: true,
        ppeIssued: true,
        trainingCerts: true,
      },
    });
    if (!person) throw new NotFoundException('Employee not found');
    return person;
  }

  /** PTO, sick and holiday hours paid on the ADP earnings records (supp_employee_pto_by_type), or null when none. */
  private async paidLeave(name: string | null) {
    if (!name) return null;
    const rows = await this.prisma.$queryRaw<
      Array<{
        type: string;
        hours: number;
        first: string | null;
        last: string | null;
      }>
    >`
      SELECT payload->>'pto_type' AS type, sum((payload->>'hours')::numeric)::float AS hours,
             min(payload->>'check_date') AS first, max(payload->>'check_date') AS last
      FROM "HandoffRecord"
      WHERE dataset = 'supp_employee_pto_by_type' AND payload->>'person_key' = ${name}
        AND payload->>'row_kind' = 'dated'
      GROUP BY 1`;
    if (!rows.length) return null;
    const sum = (...types: string[]) =>
      Math.round(
        rows
          .filter((r) => types.includes(r.type))
          .reduce((s, r) => s + r.hours, 0) * 10,
      ) / 10;
    // period_total rows repeat the dated rows' sums, so only dated rows are added up.
    return {
      pto: sum('vacation', 'personal'),
      sick: sum('sick'),
      holiday: sum('holiday'),
      from:
        rows
          .map((r) => r.first)
          .filter(Boolean)
          .sort()[0] ?? null,
      to:
        rows
          .map((r) => r.last)
          .filter(Boolean)
          .sort()
          .pop() ?? null,
    };
  }
}
