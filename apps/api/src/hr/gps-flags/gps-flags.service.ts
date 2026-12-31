import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HrGpsFlagDecision,
  HrGpsFlagType,
  HrGpsRejectReason,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { settle, tell } from '../../mobile/notices';
import { userName } from '../time-edit-requests/time-edit-requests.service';
import { APP_ENTRY } from '../time-entries/client-rows';
import { GpsFlagDecisionDto } from './dto/gps-flags.dto';

function shortName(first: string, last: string) {
  const initial = first.trim().charAt(0).toUpperCase();
  return `${initial}. ${last.trim().toUpperCase()}`;
}

function typeLabel(type: HrGpsFlagType) {
  if (type === HrGpsFlagType.OUTSIDE_GEOFENCE) return 'Outside Geofence';
  if (type === HrGpsFlagType.GPS_UNAVAILABLE) return 'GPS Unavailable';
  if (type === HrGpsFlagType.NOT_ASSIGNED) return 'Not Assigned To The Job';
  return 'Late Clock-In Location';
}

function formatEventAt(d: Date) {
  return (
    d
      .toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'America/Chicago',
      })
      .replace(',', ' -')
      .toUpperCase() + ' CT'
  );
}

/** Whole hours, then whole days, both rounded down: the same rule as the Oldest Flag KPI. */
export function formatAge(d: Date, now = Date.now()) {
  const hours = Math.max(0, Math.floor((now - d.getTime()) / 3_600_000));
  if (hours < 24) return `${hours}H AGO`;
  return `${Math.floor(hours / 24)}D AGO`;
}

/** How far past the fence edge (distance from the site centre minus the radius), in feet below 0.1 mi. */
export function pastFenceLabel(distanceMi: number, geofenceFt: number) {
  const pastFt = Math.max(0, Math.round(distanceMi * 5280 - geofenceFt));
  return pastFt < 528 ? `${pastFt} FT` : `${(pastFt / 5280).toFixed(1)} MI`;
}

function ageDays(d: Date) {
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86_400_000));
}

/** eventType of a flag raised at the end of a shift; every other one is about the clock-in. */
const CLOCK_OUT = 'CLOCK-OUT';

const OPEN = [HrGpsFlagDecision.PENDING, HrGpsFlagDecision.MORE_INFO];
/** shortcut: the newest decided flags only, page them once an office looks further back than this. */
const DECIDED_SHOWN = 200;
/** These two say nothing about a distance. */
const noDistance = (type: HrGpsFlagType) => type === HrGpsFlagType.GPS_UNAVAILABLE || type === HrGpsFlagType.NOT_ASSIGNED;

const REJECT_REASON: Record<HrGpsRejectReason, string | null> = {
  INSUFFICIENT_EXPLANATION: 'the explanation was not enough.',
  POLICY_VIOLATION: 'it goes against company policy.',
  OTHER: null,
};

@Injectable()
export class GpsFlagsService {
  constructor(private readonly prisma: PrismaService) {}

  private mapListRow(row: {
    id: string;
    employeeId: string;
    eventType: string;
    type: HrGpsFlagType;
    eventAt: Date;
    distanceMi: { toNumber?: () => number } | number | string;
    decision: HrGpsFlagDecision;
    explanation: string | null;
    decidedByName: string | null;
    resolvedAt: Date | null;
    employee: { firstName: string; lastName: string };
  }) {
    const dist =
      typeof row.distanceMi === 'object' &&
      row.distanceMi &&
      'toNumber' in row.distanceMi
        ? row.distanceMi.toNumber!()
        : Number(row.distanceMi);
    return {
      id: row.id,
      employeeId: row.employeeId,
      employee: shortName(row.employee.firstName, row.employee.lastName),
      at: row.eventType === CLOCK_OUT ? 'CLOCK_OUT' : 'CLOCK_IN',
      eventAt: row.eventAt.toISOString(),
      eventAtLabel: formatEventAt(row.eventAt),
      ageLabel: formatAge(row.eventAt),
      distanceLabel: noDistance(row.type) ? '-' : `${dist.toFixed(1)} MI`,
      distanceMi: dist,
      type: row.type,
      typeLabel: typeLabel(row.type),
      decision: row.decision,
      explained: Boolean(row.explanation),
      decidedBy: row.decidedByName,
      decidedAt: row.resolvedAt?.toISOString() ?? null,
    };
  }

  private async mapDetail(row: {
    id: string;
    employeeId: string;
    timeEntryId: string | null;
    type: HrGpsFlagType;
    eventAt: Date;
    distanceMi: { toNumber?: () => number } | number | string;
    geofenceFt: number;
    workOrder: string | null;
    customer: string | null;
    eventType: string;
    explanation: string | null;
    explainedAt: Date | null;
    photoLabel: string | null;
    photoMeta: string | null;
    jobLat: number | null;
    jobLng: number | null;
    clockLat: number | null;
    clockLng: number | null;
    decision: HrGpsFlagDecision;
    rejectReason: HrGpsRejectReason | null;
    decisionNotes: string | null;
    decidedByName: string | null;
    resolvedAt: Date | null;
    employee: { firstName: string; lastName: string };
  }) {
    const list = this.mapListRow(row);
    const dist = list.distanceMi;
    const unavailable = row.type === HrGpsFlagType.GPS_UNAVAILABLE;
    // The entry can be gone since, and the flag does not follow it: only one that can be opened.
    const entry = row.timeEntryId
      ? await this.prisma.timeEntry.findUnique({ where: { id: row.timeEntryId }, select: { id: true } })
      : null;
    return {
      ...list,
      timeEntryId: entry?.id ?? null,
      title: `${list.employee} - ${row.eventType} - ${row.eventAt.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }).toUpperCase()}`,
      alertBanner: unavailable
        ? `GPS SIGNAL UNAVAILABLE AT ${row.eventType === CLOCK_OUT ? 'CLOCK-OUT' : 'CLOCK-IN'}`
        : row.type === HrGpsFlagType.NOT_ASSIGNED
        ? `CLOCKED IN ON ${row.workOrder ?? 'A JOB'} WITHOUT BEING ASSIGNED TO IT`
        : `${pastFenceLabel(dist, row.geofenceFt)} PAST THE ${row.geofenceFt} FT GEOFENCE (${dist.toFixed(1)} MI FROM SITE)`,
      timeOfEvent: list.eventAtLabel,
      workOrder: row.workOrder,
      customer: row.customer,
      flagAge: list.ageLabel.includes('H AGO')
        ? list.ageLabel.replace('H AGO', ' HOURS AGO')
        : list.ageLabel.replace('D AGO', ' DAYS AGO'),
      explanation: row.explanation,
      explainedAt: row.explainedAt?.toISOString() ?? null,
      explainedAtLabel: row.explainedAt ? formatEventAt(row.explainedAt) : null,
      photoLabel: row.photoLabel,
      photoMeta: row.photoMeta,
      map: {
        jobLat: row.jobLat,
        jobLng: row.jobLng,
        clockLat: row.clockLat,
        clockLng: row.clockLng,
      },
      decisionNotes: row.decisionNotes,
      rejectReason: row.rejectReason,
    };
  }

  async overview() {
    const include = { employee: { select: { firstName: true, lastName: true } } };
    const decidedOnes = { decision: { notIn: OPEN } };
    const [open, decided, decidedCount] = await Promise.all([
      this.prisma.hrGpsFlag.findMany({ where: { decision: { in: OPEN } }, orderBy: { eventAt: 'desc' }, include }),
      this.prisma.hrGpsFlag.findMany({ where: decidedOnes, orderBy: { resolvedAt: { sort: 'desc', nulls: 'last' } }, take: DECIDED_SHOWN, include }),
      this.prisma.hrGpsFlag.count({ where: decidedOnes }),
    ]);

    const withDistance = open.filter((r) => !noDistance(r.type));
    const avgDistance =
      withDistance.length === 0
        ? 0
        : withDistance.reduce((sum, r) => sum + Number(r.distanceMi), 0) /
          withDistance.length;
    const oldest = open.reduce(
      (max, r) => Math.max(max, ageDays(r.eventAt)),
      0,
    );

    return {
      data: {
        kpis: {
          openFlags: open.length,
          openMeta: 'Unresolved',
          avgDistance: withDistance.length ? `${avgDistance.toFixed(1)} MI` : '—',
          avgMeta: 'From job site',
          oldestFlag: open.length ? `${oldest}D` : '—',
          oldestMeta: 'Awaiting review',
        },
        flags: open.map((r) => this.mapListRow(r)),
        /** Accepted and rejected, the last decided first. */
        decided: decided.map((r) => this.mapListRow(r)),
        decidedCount,
      },
    };
  }

  async getOne(id: string) {
    const row = await this.prisma.hrGpsFlag.findUnique({
      where: { id },
      include: {
        employee: { select: { firstName: true, lastName: true } },
      },
    });
    if (!row) throw new NotFoundException('GPS flag not found');
    return { data: await this.mapDetail(row) };
  }

  async decide(id: string, dto: GpsFlagDecisionDto, userId: string) {
    const existing = await this.prisma.hrGpsFlag.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('GPS flag not found');
    if (
      existing.decision !== HrGpsFlagDecision.PENDING &&
      existing.decision !== HrGpsFlagDecision.MORE_INFO
    ) {
      throw new BadRequestException('Flag already resolved');
    }

    if (dto.decision === HrGpsFlagDecision.REJECTED && !dto.rejectReason) {
      throw new BadRequestException('Select a rejection reason');
    }
    if (dto.decision === HrGpsFlagDecision.REJECTED && dto.rejectReason === HrGpsRejectReason.OTHER && !dto.notes?.trim()) {
      throw new BadRequestException('Write down why it is rejected');
    }
    if (dto.decision === HrGpsFlagDecision.MORE_INFO && !dto.notes?.trim()) {
      throw new BadRequestException('Enter a message to the technician');
    }

    const notes = dto.notes?.trim() || null;
    const decidedByName = dto.decision === HrGpsFlagDecision.MORE_INFO ? null : await userName(this.prisma, userId);
    // A decision ends the review, so the entry no longer blocks payroll; asking for more info keeps it flagged, and so
    // does the entry's other flag (one at clock-in, one at clock-out) while it is undecided.
    const updated = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.hrGpsFlag.updateMany({
        // Only as it was read: two people deciding at once never both decide.
        where: { id, updatedAt: existing.updatedAt },
        data: {
          decision: dto.decision,
          rejectReason: dto.rejectReason ?? null,
          notifyVia: dto.notifyVia ?? null,
          decisionNotes: notes,
          decidedByName,
          resolvedAt:
            dto.decision === HrGpsFlagDecision.MORE_INFO ? null : new Date(),
        },
      });
      if (!count) throw new BadRequestException('This flag just changed. Open it again.');
      if (existing.timeEntryId && dto.decision !== HrGpsFlagDecision.MORE_INFO) {
        // Locked first: of two people deciding on the two flags at once, the second sees what the first decided.
        await tx.$queryRaw`SELECT id FROM "TimeEntry" WHERE id = ${existing.timeEntryId} FOR UPDATE`;
        const open = await tx.hrGpsFlag.count({
          where: {
            timeEntryId: existing.timeEntryId,
            decision: { in: OPEN },
          },
        });
        if (!open) await tx.timeEntry.updateMany({
          where: { id: existing.timeEntryId, ...APP_ENTRY },
          data: {
            gpsFlagged: false,
            gpsLabel: dto.decision === HrGpsFlagDecision.ACCEPTED ? 'ACCEPTED' : 'REJECTED',
          },
        });
      }
      await this.tellTechnician(tx, userId, existing, dto.decision, notes, dto.rejectReason);
      return tx.hrGpsFlag.findUniqueOrThrow({
        where: { id },
        include: {
          employee: { select: { firstName: true, lastName: true } },
        },
      });
    });

    return { data: await this.mapDetail(updated) };
  }

  private async tellTechnician(
    tx: Prisma.TransactionClient,
    userId: string,
    flag: { id: string; employeeId: string; workOrder: string | null; eventType: string },
    decision: HrGpsFlagDecision,
    notes: string | null,
    rejectReason?: HrGpsRejectReason,
  ) {
    const thread = `gps:${flag.id}`;
    const event = flag.eventType === CLOCK_OUT ? 'Your clock-out' : 'Your clock-in';
    const clocked = flag.workOrder ? `${event} on ${flag.workOrder}` : event;
    const reference = { type: 'GPS_FLAG', id: flag.id };
    if (decision === HrGpsFlagDecision.MORE_INFO) {
      await tell(tx, userId, [{ to: flag.employeeId, thread, at: new Date(), type: 'GPS_FLAG_NEEDS_EXPLANATION', title: 'GPS flag needs an explanation', body: `${clocked}: ${notes}`, actionLabel: 'Explain', reference }]);
      return;
    }
    if (decision === HrGpsFlagDecision.PENDING) return;
    await settle(tx, [flag.employeeId], [thread]);
    const accepted = decision === HrGpsFlagDecision.ACCEPTED;
    const why = notes ?? (rejectReason ? REJECT_REASON[rejectReason] : null);
    await tell(tx, userId, [
      accepted
        ? { to: flag.employeeId, thread: `${thread}:ACCEPTED`, type: 'GPS_FLAG_ACCEPTED', title: 'GPS flag cleared', body: `${clocked} was accepted.`, reference }
        : { to: flag.employeeId, thread: `${thread}:REJECTED`, type: 'GPS_FLAG_REJECTED', title: 'GPS explanation not accepted', body: `${clocked} was not accepted${why ? `: ${why}` : '.'}`, reference },
    ]);
  }
}
