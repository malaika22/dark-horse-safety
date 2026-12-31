import { Injectable, NotFoundException } from '@nestjs/common';
import { yardYmd } from '../../common/utils/yard-time.util';
import { shiftInstants } from '../../mobile/shift-instants';
import { checkInPlace } from '../../operations/tech-messages/sent';
import { PrismaService } from '../../prisma/prisma.service';

/** The newest places shown; `morePlaces` says when there may be more. */
const PLACES = 100;

type Place = {
  id: string;
  kind: 'CLOCK_IN' | 'CLOCK_OUT' | 'CHECK_IN';
  /** Null when the office took the time off the entry; `day` is then all there is. */
  at: string | null;
  day: string;
  lat: number;
  lng: number;
  /** From the job site, in miles; null when it was not worked out. */
  distanceMi: number | null;
  site: string | null;
  job: string | null;
  timeEntryId: string | null;
  /** The GPS flag of the time entry is still open. */
  flagged: boolean;
};

/** Everything the phone app holds of one employee, for the admins' employee page. Reads only. */
@Injectable()
export class EmployeePhoneService {
  constructor(private readonly prisma: PrismaService) {}

  async show(id: string) {
    const person = await this.prisma.employee.findUnique({
      where: { id },
      select: { userId: true, mobileAppAccess: true },
    });
    if (!person) throw new NotFoundException('Employee not found');
    const { userId } = person;
    const newest = { orderBy: { createdAt: 'desc' as const }, take: 50 };
    const located = { employeeId: id, archivedAt: null, OR: [{ clockInLat: { not: null } }, { clockOutLat: { not: null } }] };
    const checkedIn = { employeeId: id, kind: 'ONCALL_CHECKIN' };
    const [user, profile, phones, approved, homeRequests, accessRequests, entries, checkIns] = await Promise.all([
      userId
        ? this.prisma.user.findUnique({
            where: { id: userId },
            select: { firstName: true, lastName: true, email: true, phone: true, createdAt: true, lastSignInAt: true },
          })
        : null,
      userId ? this.prisma.mobileProfile.findUnique({ where: { userId } }) : null,
      userId ? this.prisma.mobileDevice.findMany({ where: { userId }, orderBy: { lastSeenAt: 'desc' } }) : [],
      userId
        ? this.prisma.recordEvent.findFirst({
            where: { recordType: 'EMPLOYEE_ACCESS', recordId: id, action: 'APPROVE_SIGN_UP', new: { path: ['loginId'], equals: userId } },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true, userName: true },
          })
        : null,
      this.prisma.homeLocationChangeRequest.findMany({ where: { employeeId: id }, ...newest }),
      this.prisma.locationAccessRequest.findMany({ where: { employeeId: id }, ...newest }),
      this.prisma.timeEntry.findMany({ where: located, orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }], take: PLACES }),
      this.prisma.supervisorMessage.findMany({ where: checkedIn, orderBy: { createdAt: 'desc' }, take: PLACES }),
    ]);

    const places: Place[] = [];
    for (const entry of entries) {
      const { clockInAt, clockOutAt } = shiftInstants(entry);
      const add = (kind: 'CLOCK_IN' | 'CLOCK_OUT', at: Date | null, lat: number | null, lng: number | null, distanceMi: number | null) => {
        if (lat == null || lng == null) return;
        places.push({
          id: `${entry.id}:${kind}`, kind, at: at?.toISOString() ?? null, day: entry.workDate.toISOString().slice(0, 10), lat, lng, distanceMi,
          site: entry.jobSiteLabel ?? entry.jobLocation, job: entry.workOrderCode, timeEntryId: entry.id, flagged: entry.gpsFlagged,
        });
      };
      add('CLOCK_OUT', clockOutAt, entry.clockOutLat, entry.clockOutLng, entry.clockOutDistanceMi);
      add('CLOCK_IN', clockInAt, entry.clockInLat, entry.clockInLng, entry.clockInDistanceMi);
    }
    for (const row of checkIns) {
      const { lat, lng } = checkInPlace(row.body);
      if (lat == null || lng == null) continue;
      const at = row.createdAt.toISOString();
      places.push({ id: row.id, kind: 'CHECK_IN', at, day: yardYmd(row.createdAt), lat, lng, distanceMi: null, site: null, job: null, timeEntryId: null, flagged: false });
    }
    places.sort((a, b) => (b.at ?? b.day).localeCompare(a.at ?? a.day));

    return {
      data: {
        phoneApp: person.mobileAppAccess,
        login: user && {
          name: [user.firstName, user.lastName].filter(Boolean).join(' '),
          email: user.email,
          phone: user.phone,
          madeAt: user.createdAt,
          lastSignInAt: user.lastSignInAt,
          /** Null: the office made this login. */
          signUp: approved && { approvedAt: approved.createdAt, approvedBy: approved.userName },
        },
        notificationsEnabled: profile?.notificationsEnabled ?? null,
        sync: profile && { auto: profile.autoSync, everyMinutes: profile.syncEveryMinutes },
        nonBillableReason: profile?.nonBillableReason ?? null,
        home:
          profile && (profile.homeAddress != null || profile.homeLat != null)
            ? { address: profile.homeAddress, lat: profile.homeLat, lng: profile.homeLng, setAt: profile.homeLocationSetAt }
            : null,
        homeRequests: homeRequests.map((r) => ({
          id: r.id, status: r.status, address: r.address, lat: r.lat, lng: r.lng, reason: r.reason,
          sentAt: r.createdAt, decidedAt: r.decidedAt, decidedBy: r.reviewer, note: r.decisionNote,
        })),
        accessRequests: accessRequests.map((r) => ({
          id: r.id, status: r.status, text: r.note, sentAt: r.createdAt, decidedAt: r.decidedAt, decidedBy: r.reviewer, note: r.decisionNote,
        })),
        // Never the push token or the install id: whoever has them can send to this phone.
        phones: phones.map((p) => ({
          id: p.id, platform: p.platform, appVersion: p.appVersion, locationPermission: p.locationPermission,
          pushEnabled: p.pushEnabled, firstSeenAt: p.createdAt, lastSeenAt: p.lastSeenAt,
        })),
        places: places.slice(0, PLACES),
        morePlaces: places.length > PLACES || entries.length === PLACES || checkIns.length === PLACES,
      },
    };
  }
}
