import { Injectable } from '@nestjs/common';
import { YARD_TZ } from '../common/utils/yard-time.util';
import { VEHICLE_TYPES, AssetsService } from '../fleet/assets/assets.service';
import { assetReadinessOf, type Readiness } from '../fleet/readiness/readiness';
import { ReadinessService } from '../fleet/readiness/readiness.service';
import { phoneReview } from '../forms/form-review';
import { isRequiredForm } from '../forms/required-forms';
import { PrismaService } from '../prisma/prisma.service';
import { readHistory } from '../operations/form-requests/request-history';
import { askedBy, isAdded, requestCard } from './form-request-view';
import { employeeName, isoDate, num } from './mobile-context.service';
import { MobileJobsService } from './mobile-jobs.service';
import { MobileSettingsLink } from './mobile-settings-link.service';
import { shiftInstants } from './shift-instants';

/** The fleet's own answer (fleet readiness) in the words of the phone. */
const STATE = { BLOCK: 'NOT_USABLE', WARNING: 'NEEDS_ATTENTION', NOT_CHECKED: 'NOT_CHECKED', OK: 'READY' } as const;
const answerOf = (readiness: Readiness | null | undefined) => ({
  state: readiness ? STATE[readiness.outcome] : 'NOT_CHECKED',
  problems: readiness?.checks.filter((check) => check.outcome === 'BLOCK' || check.outcome === 'WARNING').map((check) => check.text) ?? [],
});

/** The tabs of one job on the phone: Documents, Equipment and Time. (Notes: MobileJobsService.) */
@Injectable()
export class MobileJobTabsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: MobileJobsService,
    private readonly link: MobileSettingsLink,
    private readonly assets: AssetsService,
    private readonly readiness: ReadinessService,
  ) {}

  /** JB-12. Every form of the job in one list with where it stands: the required ones, then others started or sent for it. */
  async forms(userId: string, id: string) {
    const { employee, a } = await this.jobs.own(userId, id);
    const [needed, refused, filings, active, requests] = await Promise.all([
      this.link.requiredForms(a.workOrderId),
      this.link.startRefused(a.workOrderId),
      this.prisma.safetyFormSubmission.findMany({
        // A draft is its writer's alone; a sent form counts for everybody on the job.
        where: { workOrderId: a.workOrderId, OR: [{ status: { not: 'DRAFT' } }, { submittedById: employee.id }] },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true, code: true, formId: true, status: true, submittedAt: true, updatedAt: true, submittedById: true, submittedByName: true,
          form: { select: { id: true, title: true, code: true } }, reviews: { omit: { values: true, meta: true } },
        },
      }),
      this.prisma.safetyForm.findMany({ where: { status: 'ACTIVE' }, select: { id: true, title: true, code: true } }),
      this.prisma.additionalFormRequest.findMany({
        where: { workOrderId: a.workOrderId, OR: [askedBy(employee), { status: { in: ['FORM_ADDED', 'APPROVED'] } }] },
        orderBy: { createdAt: 'desc' },
        omit: { reason: true, rule: true },
      }),
    ]);
    const stand = (filing: (typeof filings)[number] | undefined) => {
      const sent = filing && filing.status !== 'DRAFT';
      const review = sent ? phoneReview(filing.reviews) : null;
      return {
        state: !filing ? 'NOT_STARTED' : !sent ? 'DRAFT' : review!.state === 'WAITING' ? 'SUBMITTED' : review!.state,
        submissionId: filing?.id ?? null,
        // Only its writer can open or correct a filing.
        mine: filing ? filing.submittedById === employee.id : null,
        submittedAt: sent ? filing.submittedAt : null,
        submittedBy: sent ? filing.submittedByName : null,
        lastEditedAt: filing && !sent ? filing.updatedAt : null,
        returnReason: review?.state === 'RETURNED' ? review.reason : null,
      };
    };
    const used = new Set<string>();
    const required = needed.map((need) => {
      const own = filings.filter((row) => isRequiredForm(need, row.form));
      own.forEach((row) => used.add(row.id));
      // The filing the job counts, else a draft.
      const filing = own.find((row) => row.id === need.submissionId) ?? own.find((row) => row.status === 'DRAFT');
      const at = stand(filing);
      const added = need.formId ? requests.find((row) => isAdded(row.status) && row.formId === need.formId) : undefined;
      return {
        formId: need.formId ?? active.find((form) => isRequiredForm(need, form))?.id ?? null,
        title: need.name, required: true, stage: need.stage as string | null,
        ...at,
        // Filed outside the app (the client's older forms): sent, with nothing to open.
        state: need.filed && !filing ? 'SUBMITTED' : at.state,
        // Put on the job by a request for an extra form, of anyone on it.
        addedAt: added ? (readHistory(added.history).decision?.at ?? added.updatedAt.toISOString()) : null,
      };
    });
    const others = filings
      .filter((row) => !used.has(row.id))
      .map((row) => ({ formId: row.formId, title: row.form.title, required: false, stage: null as string | null, ...stand(row), addedAt: null as string | null }));
    const missing = needed.filter((form) => !form.filed);
    return {
      data: {
        required: needed.length,
        submitted: needed.length - missing.length,
        missing: missing.length,
        /** False: the office turned the refusal on, and clock-in and start answer FORMS_MISSING_BEFORE_WORK. */
        canStart: !refused,
        items: [...required, ...others],
        requests: requests
          .filter((row) => (row.technicianId ? row.technicianId === employee.id : row.technicianName.toLowerCase() === employeeName(employee).toLowerCase()))
          .map(requestCard),
      },
    };
  }

  /** JB-13. This technician's truck for the job and the items the office put on it, with the fleet's answer for each. */
  async equipment(userId: string, id: string) {
    const { a } = await this.jobs.own(userId, id);
    const codes = (await this.prisma.workOrderAsset.findMany({ where: { workOrderId: a.workOrderId }, orderBy: { assetCode: 'asc' }, select: { assetCode: true } }))
      .map((row) => row.assetCode)
      .filter((code) => code !== a.truckName);
    const catalog = codes.length ? await this.assets.catalog({ vehicles: true }) : [];
    const rowOf = new Map(catalog.map((row) => [row.assetCode, row]));
    const isTruck = (code: string) => VEHICLE_TYPES.has(rowOf.get(code)?.equipmentType ?? '');
    const trucks = await this.readiness.trucks([a.truckName, ...codes.filter(isTruck)]);
    const items = [...(a.truckName ? [a.truckName] : []), ...codes].map((code) => {
      const row = rowOf.get(code);
      const truck = code === a.truckName || isTruck(code);
      return {
        code,
        kind: truck ? 'TRUCK' : 'ITEM',
        name: row?.name || null,
        type: row?.equipmentType || null,
        serial: row?.serial || null,
        calibration: truck || !row ? null : row.calibration,
        calibrationDueOn: row?.calibrationDueOn ?? null,
        ...answerOf(truck ? trucks.get(code) : row && assetReadinessOf(row)),
      };
    });
    return { data: { items } };
  }

  /** JB-14. This technician's time on the job, newest first, whatever the week. */
  async time(userId: string, id: string) {
    const { employee, a } = await this.jobs.own(userId, id);
    const rows = await this.prisma.timeEntry.findMany({
      where: { employeeId: employee.id, workOrderCode: a.workOrder.code, archivedAt: null, duplicateOfId: null },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
    });
    const [totals, edits] = await Promise.all([
      this.jobs.labor(employee.id, a.workOrder.code),
      this.prisma.timeEditRequest.findMany({ where: { timeEntryId: { in: rows.map((row) => row.id) }, status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } }, select: { id: true, timeEntryId: true, status: true } }),
    ]);
    const pending = new Map(edits.map((edit) => [edit.timeEntryId, edit]));
    return {
      data: {
        timeZone: YARD_TZ,
        totals,
        items: rows.map((row) => ({
          id: row.id, code: row.code, workDate: isoDate(row.workDate), clockIn: row.clockIn, clockOut: row.clockOut, ...shiftInstants(row),
          inProgress: !!row.clockIn && !row.clockOut, hours: num(row.hours), category: row.category, billable: row.billable, nonBillableReason: row.nonBillableReason, status: row.status, locked: row.locked,
          gpsFlagged: row.gpsFlagged, editRequestStatus: pending.get(row.id)?.status ?? null, editRequestId: pending.get(row.id)?.id ?? null,
        })),
      },
    };
  }
}
