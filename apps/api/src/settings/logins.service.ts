import { Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, Prisma } from '@prisma/client';
import { maskEmails } from '../auth/mail.service';
import {
  REFUSED_SIGN_UP,
  TEMPORARY_PASSWORD,
} from '../auth/temporary-password';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import {
  containsCi,
  paginate,
  parsePage,
} from '../common/utils/pagination.util';
import {
  loginRefusal,
  maskPhone,
  WAITING,
} from '../hr/employees/employee-access.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ListLoginsDto, LoginState } from './dto/logins.dto';

/** An invite link works for 7 days. */
const INVITE_DAYS = 7;

/** Never the password hash, the Google id or anything else that opens the login. */
const LOGIN = {
  id: true,
  email: true,
  phone: true,
  firstName: true,
  lastName: true,
  role: true,
  status: true,
  lockedUntil: true,
  lastSignInAt: true,
  createdAt: true,
  employeeProfile: {
    select: {
      id: true,
      code: true,
      firstName: true,
      lastName: true,
      displayName: true,
      archivedAt: true,
      mobileAppAccess: true,
    },
  },
} satisfies Prisma.UserSelect;
type Login = Prisma.UserGetPayload<{ select: typeof LOGIN }>;

const INVITED = { status: AccountStatus.INVITED, NOT: WAITING };

function whereState(state: LoginState): Prisma.UserWhereInput {
  const now = new Date();
  switch (state) {
    // A lock that has ended is no lock any more; the next sign-in clears it.
    case 'ACTIVE':
      return {
        OR: [
          { status: 'ACTIVE' },
          { status: 'LOCKED', lockedUntil: null },
          { status: 'LOCKED', lockedUntil: { lte: now } },
        ],
      };
    case 'LOCKED':
      return { status: 'LOCKED', lockedUntil: { gt: now } };
    case 'WAITING':
      return WAITING;
    case 'INVITED':
      return INVITED;
    default:
      return { status: state };
  }
}

/** What an admin has to look at. A login that is turned off lets nobody in, so it is never one of these. */
const marks = () =>
  ({
    WAITING,
    INVITED_LONG_AGO: {
      ...INVITED,
      createdAt: { lt: new Date(Date.now() - INVITE_DAYS * 86_400_000) },
    },
    NO_EMPLOYEE: {
      status: { not: AccountStatus.DISABLED },
      employeeProfile: { is: null },
    },
    NEVER_SIGNED_IN: {
      status: {
        in: [
          AccountStatus.ACTIVE,
          AccountStatus.LOCKED,
          AccountStatus.PENDING_PASSWORD,
        ],
      },
      lastSignInAt: null,
    },
  }) satisfies Record<string, Prisma.UserWhereInput>;
type Mark = keyof ReturnType<typeof marks>;

/** Every login that exists (`User`), for the admins. Changes are made by EmployeeAccessService. */
@Injectable()
export class LoginsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(dto: ListLoginsDto, actor: AuthUser) {
    const { page, pageSize, skip, take } = parsePage(dto.page, dto.pageSize);
    const where: Prisma.UserWhereInput = {
      AND: [
        ...this.search(dto.q),
        dto.role ? { role: dto.role } : {},
        dto.state ? whereState(dto.state) : {},
        dto.employee ? { employeeProfile: { is: null } } : {},
      ],
    };
    const all = marks();
    const attention = { OR: Object.values(all) };
    const count = (w: Prisma.UserWhereInput) =>
      this.prisma.user.count({ where: w });
    const names = Object.keys(all) as Mark[];
    const [total, first, everyone, needAttention, ...perMark] =
      await Promise.all([
        count(where),
        count({ AND: [where, attention] }),
        count({}),
        count(attention),
        ...names.map((name) => count(all[name])),
      ]);
    // Those that need attention first, newest first; then the others.
    const part = (w: Prisma.UserWhereInput, from: number, size: number) =>
      size > 0
        ? this.prisma.user.findMany({
            where: { AND: [where, w] },
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            skip: from,
            take: size,
            select: LOGIN,
          })
        : [];
    const inFirst = Math.min(take, Math.max(0, first - skip));
    const users = [
      ...(await part(attention, skip, inFirst)),
      ...(await part(
        { NOT: attention },
        Math.max(0, skip - first),
        take - inFirst,
      )),
    ];
    return {
      data: {
        ...paginate(await this.present(users, actor), total, page, pageSize),
        summary: {
          total: everyone,
          needAttention,
          marks: Object.fromEntries(
            names.map((name, i) => [name, perMark[i]]),
          ) as Record<Mark, number>,
        },
      },
    };
  }

  async show(id: string, actor: AuthUser) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: LOGIN,
    });
    if (!user) throw new NotFoundException('Login not found');
    const [login] = await this.present([user], actor);
    const events = await this.prisma.recordEvent.findMany({
      where: {
        OR: [
          { recordType: 'LOGIN', recordId: id },
          {
            recordType: 'EMPLOYEE_ACCESS',
            new: { path: ['loginId'], equals: id },
          },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true,
        action: true,
        old: true,
        new: true,
        reason: true,
        userName: true,
        createdAt: true,
      },
    });
    const employee = user.employeeProfile;
    return {
      data: {
        ...login,
        phoneApp: employee?.mobileAppAccess ?? false,
        refusal: employee && loginRefusal(employee),
        history: events.map(({ old, new: next, ...event }) => ({
          ...event,
          oldRole: (old as { role?: string } | null)?.role ?? null,
          newRole: (next as { role?: string } | null)?.role ?? null,
        })),
      },
    };
  }

  /** Every word has to be found, so "first last" finds a person. */
  private search(q?: string): Prisma.UserWhereInput[] {
    const words = q?.trim().split(/\s+/).filter(Boolean) ?? [];
    return words.map((word) => {
      const text = containsCi(word);
      const digits = word.replace(/[\s()+.-]/g, '');
      return {
        OR: [
          { firstName: text },
          { lastName: text },
          { email: text },
          ...(/^\d{3,}$/.test(digits) ? [{ phone: { contains: digits } }] : []),
          {
            employeeProfile: {
              is: {
                OR: [
                  { firstName: text },
                  { lastName: text },
                  { displayName: text },
                  { code: text },
                ],
              },
            },
          },
        ],
      };
    });
  }

  private async present(users: Login[], actor: AuthUser) {
    const ids = users.map(({ id }) => id);
    const all = marks();
    const names = Object.keys(all) as Mark[];
    const [open, waiting, ...marked] = await Promise.all([
      this.prisma.mobileOtpCode.findMany({
        where: {
          identifier: { in: ids },
          purpose: { in: [TEMPORARY_PASSWORD, REFUSED_SIGN_UP] },
          consumedAt: null,
        },
        select: { identifier: true, purpose: true, expiresAt: true },
      }),
      this.idsOf(ids, WAITING),
      ...names.map((name) => this.idsOf(ids, all[name])),
    ]);
    const marker = (id: string, purpose: string) =>
      open.find((row) => row.identifier === id && row.purpose === purpose);
    return users.map((user) => {
      const refusedSignUp =
        user.status === 'DISABLED' && !!marker(user.id, REFUSED_SIGN_UP);
      // `approve` asks the admin to type the address as the person gives it, so it is not to be read here.
      const unchecked = refusedSignUp || waiting.has(user.id);
      const employee = user.employeeProfile;
      return {
        id: user.id,
        name: [user.firstName, user.lastName].filter(Boolean).join(' '),
        signInName: user.email
          ? unchecked
            ? maskEmails(user.email)
            : user.email
          : maskPhone(user.phone),
        role: user.role,
        status: waiting.has(user.id) ? ('WAITING' as const) : user.status,
        refusedSignUp,
        lockedUntil: user.lockedUntil,
        temporaryPasswordUntil:
          (user.status === 'PENDING_PASSWORD' &&
            marker(user.id, TEMPORARY_PASSWORD)?.expiresAt) ||
          null,
        employee: employee && {
          id: employee.id,
          code: employee.code,
          name:
            employee.displayName?.trim() ||
            `${employee.firstName} ${employee.lastName}`.trim(),
        },
        lastSignInAt: user.lastSignInAt,
        createdAt: user.createdAt,
        marks: names.filter((_, i) => marked[i].has(user.id)),
        self: user.id === actor.id,
      };
    });
  }

  /** Which of these users the filter matches, so a mark has one definition for counting, sorting and showing. */
  private async idsOf(ids: string[], where: Prisma.UserWhereInput) {
    const rows = await this.prisma.user.findMany({
      where: { AND: [{ id: { in: ids } }, where] },
      select: { id: true },
    });
    return new Set(rows.map(({ id }) => id));
  }
}
