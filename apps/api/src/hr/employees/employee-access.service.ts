import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountStatus, Prisma, User, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthService } from '../../auth/auth.service';
import { isActiveAdmin } from '../../auth/guards/admin.guard';
import { forgetUser } from '../../auth/session-user';
import {
  endAccess,
  newTemporaryPassword,
  REFUSED_SIGN_UP,
  revokeInvites,
  startTemporaryPassword,
  TEMPORARY_PASSWORD,
} from '../../auth/temporary-password';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import {
  canResetPassword,
  parseLoginIdentifier,
} from '../../common/utils/user-lookup.util';
import { nextCode } from '../../common/services/next-code';
import { PrismaService } from '../../prisma/prisma.service';
import { RestrictedService } from './restricted.service';
import type {
  ApproveNewSignUpDto,
  ApproveSignUpDto,
  CreateLoginDto,
  CreateOfficeLoginDto,
  EnableLoginDto,
} from './dto/employee-access.dto';

type Tx = Prisma.TransactionClient;

const PERSON = {
  id: true,
  code: true,
  firstName: true,
  lastName: true,
  displayName: true,
  email: true,
  archivedAt: true,
  mobileAppAccess: true,
  userId: true,
} satisfies Prisma.EmployeeSelect;
type Person = Prisma.EmployeeGetPayload<{ select: typeof PERSON }>;

/** The login of this employee, or one picked in Settings → Users, which may have no employee. */
export type LoginTarget = { employeeId: string } | { userId: string };

type SaveLogin = (
  data: Prisma.UserUncheckedCreateInput & Prisma.UserUncheckedUpdateInput,
) => Promise<User>;

/** With and without the country code it is the same phone. */
const digits = (phone?: string | null) => phone?.replace(/^1(?=\d{10}$)/, '');

/** A sign-up someone made themself: it has a password and no employee. An invited person has no password yet. */
export const WAITING = {
  status: AccountStatus.INVITED,
  passwordHash: { not: null },
  employeeProfile: { is: null },
} satisfies Prisma.UserWhereInput;
const isWaiting = (person: Person | null, user: User) =>
  !person && user.status === AccountStatus.INVITED && !!user.passwordHash;

/** Why this record cannot have a login, or null. */
export function loginRefusal(person: Pick<Person, 'archivedAt' | 'code'>) {
  if (person.archivedAt)
    return 'This record is archived, so it cannot have a login.';
  if (person.code.startsWith('EXT-'))
    return "This is another company's trainee, not an employee, so it cannot have a login.";
  return null;
}

/**
 * Every change the office makes to a login, for the employee page and for Settings → Users. A login is tied by the
 * admin's choice only, never by comparing names or emails. Each change and its one history event are saved together.
 */
@Injectable()
export class EmployeeAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
    private readonly auth: AuthService,
    private readonly restricted: RestrictedService,
  ) {}

  async show(id: string, actor: AuthUser) {
    const person = await this.person(this.prisma, id);
    const user =
      person.userId &&
      (await this.prisma.user.findUnique({ where: { id: person.userId } }));
    if (!user) {
      const [suggestion, signUps] = await Promise.all([
        this.suggestedEmail(person),
        this.waitingSignUps(),
      ]);
      return {
        data: {
          status: 'NONE' as const,
          refusal: loginRefusal(person),
          suggestion,
          signUps,
        },
      };
    }
    const temporary =
      user.status === AccountStatus.PENDING_PASSWORD
        ? await this.openMarker(this.prisma, user.id, TEMPORARY_PASSWORD)
        : null;
    return {
      data: {
        status: user.status,
        signInName: user.email ?? user.phone,
        role: user.role,
        lastSignInAt: user.lastSignInAt,
        lockedUntil: user.lockedUntil,
        phoneApp: person.mobileAppAccess,
        temporaryPasswordUntil: temporary?.expiresAt ?? null,
        self: user.id === actor.id,
        refusal: loginRefusal(person),
      },
    };
  }

  async create(id: string, dto: CreateLoginDto, actor: AuthUser) {
    return this.giveLogin(
      id,
      dto.role,
      actor,
      'CREATE_LOGIN',
      this.newLogin(dto.signInName),
    );
  }

  /** For office people who are not on the employee list. */
  async createOffice(dto: CreateOfficeLoginDto, actor: AuthUser) {
    return this.giveLogin(
      null,
      dto.role,
      actor,
      'CREATE_LOGIN',
      this.newLogin(dto.signInName),
      { firstName: dto.firstName.trim(), lastName: dto.lastName.trim() },
    );
  }

  private newLogin(signInName: string) {
    const { email = null, phone = null } = parseLoginIdentifier(signInName);
    return async (tx: Tx): Promise<SaveLogin> => {
      const taken = await tx.user.findFirst({
        where: {
          OR: [
            ...(email
              ? [{ email: { equals: email, mode: 'insensitive' as const } }]
              : []),
            ...(phone
              ? [{ phone: { in: [phone, digits(phone)!, `1${phone}`] } }]
              : []),
          ],
        },
        select: { id: true },
      });
      if (taken) throw this.taken();
      return (data) => tx.user.create({ data: { ...data, email, phone } });
    };
  }

  /**
   * Whoever signed up chose the name, the password and the address, so none of them proves anything. The admin has to
   * type the address as the person gives it, and the person gets a new temporary password from the admin.
   */
  async approve(id: string, dto: ApproveSignUpDto, actor: AuthUser) {
    return this.giveLogin(
      id,
      dto.role,
      actor,
      'APPROVE_SIGN_UP',
      async (tx) =>
        this.takeSignUp(
          tx,
          await this.checkedSignUp(tx, dto.signUpId, dto.signInName),
        ),
    );
  }

  /**
   * The same approval for someone who is not on the employee list yet: the employee is made from the sign-up, in the
   * same step as the login, so a failure leaves neither. Always a technician: only the phone app lets people sign up.
   */
  async approveNew(
    signUpId: string,
    dto: ApproveNewSignUpDto,
    actor: AuthUser,
  ) {
    const code = await nextCode(this.prisma, 'employee');
    let signUp: User | undefined;
    let employeeId = '';
    const { data } = await this.giveLogin(
      async (tx) => {
        signUp = await this.checkedSignUp(tx, signUpId, dto.signInName);
        if (
          dto.supervisorId &&
          !(await tx.employee.count({
            where: { id: dto.supervisorId, archivedAt: null },
          }))
        )
          throw new BadRequestException('This supervisor does not exist');
        const roleTitle = dto.roleTitle.trim();
        ({ id: employeeId } = await tx.employee.create({
          data: {
            code,
            firstName: dto.firstName.trim(),
            lastName: dto.lastName.trim(),
            roleTitle,
            jobTitle: roleTitle,
            email: signUp.email,
            supervisorId: dto.supervisorId || null,
            certExpiringLabel: 'N/A',
            certExpiringTone: 'na',
            auditHistory: [
              {
                id: `audit-${Date.now()}`,
                when: 'Just now',
                label: 'Employee created from a phone app sign-up',
              },
            ],
          },
        }));
        return employeeId;
      },
      UserRole.TECHNICIAN,
      actor,
      'APPROVE_SIGN_UP',
      (tx) => Promise.resolve(this.takeSignUp(tx, signUp!)),
    );
    return {
      data: {
        ...data,
        employeeId,
        phoneNotSaved: await this.keepPhone(employeeId, signUp!, actor),
      },
    };
  }

  /** The number typed beside an email is no way in any more; it stays as the personal phone, sealed. Returned when it could not be kept. */
  private async keepPhone(employeeId: string, signUp: User, actor: AuthUser) {
    if (!signUp.email || !signUp.phone) return null;
    try {
      await this.restricted.update(employeeId, actor, {
        personal_phone: signUp.phone,
      });
      return null;
    } catch {
      // Without the data key on the server nothing private can be stored. The employee and login are made already.
      return signUp.phone;
    }
  }

  private async checkedSignUp(tx: Tx, signUpId: string, signInName: string) {
    const signUp = await tx.user.findFirst({
      where: { id: signUpId, ...WAITING },
    });
    if (!signUp)
      throw new NotFoundException('This sign-up is no longer waiting');
    const typed = parseLoginIdentifier(signInName);
    const matches = signUp.email
      ? signUp.email.toLowerCase() === typed.email
      : digits(signUp.phone) === digits(typed.phone);
    if (!matches) {
      const message = `This is not the ${signUp.email ? 'email' : 'mobile number'} of the chosen sign-up. Ask the person which one they used.`;
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message,
        details: { signInName: [message] },
      });
    }
    return signUp;
  }

  private takeSignUp(tx: Tx, signUp: User): SaveLogin {
    return (data) =>
      tx.user.update({
        where: { id: signUp.id, status: AccountStatus.INVITED },
        // A phone number nobody checked must not stay as a second way in.
        data: { ...data, ...(signUp.email && { phone: null }) },
      });
  }

  async reset(target: LoginTarget, actor: AuthUser) {
    const password = newTemporaryPassword();
    const passwordHash = await bcrypt.hash(password, 12);
    const { user, expiresAt } = await this.change(
      target,
      actor,
      async (tx, person, user) => {
        this.assertMayHaveLogin(person);
        this.assertNotWaiting(person, user);
        this.assertNotSelf(
          user,
          actor,
          'Use "Forgot password" on the sign-in page for your own password',
        );
        if (user.status === AccountStatus.DISABLED)
          throw new ConflictException(
            'This login is turned off. Turn it on first.',
          );
        await tx.user.update({
          where: { id: user.id },
          data: {
            passwordHash,
            status: AccountStatus.PENDING_PASSWORD,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });
        await this.assertAdminLeft(tx, user);
        const until = await startTemporaryPassword(tx, user, passwordHash);
        await this.record(tx, person, actor, 'RESET_PASSWORD', user, {
          status: AccountStatus.PENDING_PASSWORD,
        });
        return { user, expiresAt: until };
      },
    );
    this.auth.forgetFailures(user);
    return this.oneTimeAnswer(user, password, expiresAt);
  }

  async disable(
    target: LoginTarget,
    reason: string | undefined,
    actor: AuthUser,
  ) {
    await this.change(target, actor, async (tx, person, user) => {
      this.assertNotSelf(user, actor, 'You cannot turn off your own login');
      this.assertNotWaiting(person, user);
      if (user.status === AccountStatus.DISABLED)
        throw new ConflictException('This login is already turned off');
      await this.turnOff(tx, person, user, actor, 'DISABLE', reason);
    });
  }

  /**
   * Employment ends: `save` and turning off the login happen together or not at all. Supervisors may end employment too,
   * but only an admin can take away an admin's login.
   */
  async endEmployment(id: string, actor: AuthUser, save: (tx: Tx) => Promise<unknown>) {
    const userId = await this.prisma.$transaction(async (tx) => {
      const { userId } = await this.person(tx, id);
      if (userId) {
        await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' OR id = ${userId} ORDER BY id FOR UPDATE`;
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        this.assertNotSelf(user, actor, 'You cannot end your own employment');
        if (user.role === UserRole.ADMIN && !(await isActiveAdmin(this.prisma, actor.id)))
          throw new ForbiddenException("Only an admin can end an admin's employment");
        if (user.status !== AccountStatus.DISABLED)
          await this.turnOff(tx, await this.person(tx, id), user, actor, 'DISABLE', 'Employment ended');
      }
      await save(tx);
      return userId;
    });
    if (userId) forgetUser(this.prisma, userId);
  }

  /** Nothing is deleted. Turned on again, it is a waiting sign-up as before. */
  async refuseSignUp(
    userId: string,
    reason: string | undefined,
    actor: AuthUser,
  ) {
    await this.change({ userId }, actor, async (tx, person, user) => {
      if (!isWaiting(person, user))
        throw new NotFoundException('This sign-up is no longer waiting');
      await this.turnOff(tx, person, user, actor, 'REFUSE_SIGN_UP', reason);
      await tx.mobileOtpCode.create({
        data: {
          identifier: user.id,
          purpose: REFUSED_SIGN_UP,
          codeHash: '',
          expiresAt: new Date(),
        },
      });
    });
  }

  private async turnOff(
    tx: Tx,
    person: Person | null,
    user: User,
    actor: AuthUser,
    action: string,
    reason?: string,
  ) {
    await tx.user.update({
      where: { id: user.id },
      data: { status: AccountStatus.DISABLED },
    });
    await this.assertAdminLeft(tx, user);
    if (person)
      await tx.employee.update({
        where: { id: person.id },
        data: { mobileAppAccess: false },
      });
    await endAccess(tx, user);
    await this.endPhones(tx, user.id);
    await this.record(
      tx,
      person,
      actor,
      action,
      user,
      {
        status: AccountStatus.DISABLED,
        ...(person && { mobileAppAccess: false }),
      },
      reason,
    );
  }

  async enable(target: LoginTarget, dto: EnableLoginDto, actor: AuthUser) {
    await this.change(target, actor, async (tx, person, user) => {
      this.assertMayHaveLogin(person);
      if (user.status !== AccountStatus.DISABLED)
        throw new ConflictException('This login is already turned on');
      const refused = await this.openMarker(tx, user.id, REFUSED_SIGN_UP);
      if (refused)
        await tx.mobileOtpCode.update({
          where: { id: refused.id },
          data: { consumedAt: new Date() },
        });
      let status: AccountStatus = AccountStatus.ACTIVE;
      // Nobody approved it, or nobody ever had a password for it: turning it on lets nobody in yet.
      if (refused || (!user.passwordHash && !user.googleId))
        status = AccountStatus.INVITED;
      // Turned off before the temporary password was changed: it still has to be changed.
      else if (await this.openMarker(tx, user.id, TEMPORARY_PASSWORD))
        status = AccountStatus.PENDING_PASSWORD;
      await tx.user.update({
        where: { id: user.id },
        data: { status, failedLoginAttempts: 0, lockedUntil: null },
      });
      const phoneApp = !!person && !!dto.phoneApp;
      if (phoneApp)
        await tx.employee.update({
          where: { id: person.id },
          data: { mobileAppAccess: true },
        });
      await this.record(tx, person, actor, 'ENABLE', user, {
        status,
        ...(phoneApp && { mobileAppAccess: true }),
      });
      this.auth.forgetFailures(user);
    });
  }

  async changeRole(target: LoginTarget, role: UserRole, actor: AuthUser) {
    await this.change(target, actor, async (tx, person, user) => {
      this.assertMayHaveLogin(person);
      this.assertNotWaiting(person, user);
      this.assertNotSelf(user, actor, 'You cannot change your own role');
      if (user.role === role)
        throw new ConflictException('This login already has that role');
      if (!person && role === UserRole.TECHNICIAN)
        throw new BadRequestException(
          'A technician needs an employee record. Tie this login to the employee first.',
        );
      await tx.user.update({ where: { id: user.id }, data: { role } });
      await this.assertAdminLeft(tx, user);
      await revokeInvites(tx, user.email);
      await this.record(tx, person, actor, 'CHANGE_ROLE', user, { role });
    });
  }

  /** The admin says whose login this is. It then opens that person's own data on the phone. */
  async tieTo(userId: string, employeeId: string, actor: AuthUser) {
    await this.change({ userId }, actor, async (tx, tied, user) => {
      if (tied)
        throw new ConflictException(
          'This login already belongs to an employee. Untie it first.',
        );
      this.assertNotWaiting(null, user);
      if (await this.openMarker(tx, user.id, REFUSED_SIGN_UP))
        throw new ConflictException(
          'This sign-up was refused. Turn it on again, then approve it.',
        );
      const person = await this.person(tx, employeeId);
      this.assertMayHaveLogin(person);
      const mobileAppAccess = await this.tie(tx, person, user);
      await this.record(tx, person, actor, 'TIE_LOGIN', user, {
        mobileAppAccess,
      });
    });
  }

  /** The phone reads the employee on every request, so it stops showing this person's data at once. */
  async untie(userId: string, actor: AuthUser) {
    await this.change({ userId }, actor, async (tx, person, user) => {
      if (!person)
        throw new ConflictException('This login belongs to no employee');
      await tx.employee.update({
        where: { id: person.id },
        data: { userId: null, mobileAppAccess: false },
      });
      await this.endPhones(tx, user.id);
      await this.record(tx, person, actor, 'UNTIE_LOGIN', user, {
        mobileAppAccess: false,
      });
    });
  }

  /** The new state of the phone app switch: a working technician login is for the phone. */
  private async tie(tx: Tx, person: Person, user: User) {
    const mobileAppAccess =
      (user.role === UserRole.TECHNICIAN &&
        user.status !== AccountStatus.DISABLED) ||
      person.mobileAppAccess;
    const tied = await tx.employee.updateMany({
      where: { id: person.id, userId: null, archivedAt: null },
      data: { userId: user.id, mobileAppAccess },
    });
    if (tied.count !== 1) throw this.hasLogin();
    return mobileAppAccess;
  }

  /** Creates or takes over the user, ties it to the employee, if any, and starts the temporary password. */
  private async giveLogin(
    /** The employee, how to make one in the same step, or null for office people. */
    who: string | null | ((tx: Tx) => Promise<string>),
    role: UserRole,
    actor: AuthUser,
    action: 'CREATE_LOGIN' | 'APPROVE_SIGN_UP',
    prepare: (tx: Tx) => Promise<SaveLogin>,
    name?: { firstName: string; lastName: string },
  ) {
    await this.assertActiveAdmin(actor);
    const password = newTemporaryPassword();
    const passwordHash = await bcrypt.hash(password, 12);
    const { user, expiresAt } = await this.prisma
      .$transaction(async (tx) => {
        const id = typeof who === 'function' ? await who(tx) : who;
        const person = id === null ? null : await this.person(tx, id);
        this.assertMayHaveLogin(person);
        if (person?.userId) throw this.hasLogin();
        const save = await prepare(tx);
        const user = await save({
          passwordHash,
          role,
          status: AccountStatus.PENDING_PASSWORD,
          firstName: (name ?? person)?.firstName || null,
          lastName: (name ?? person)?.lastName || null,
          failedLoginAttempts: 0,
          lockedUntil: null,
        });
        const phoneApp = person && (await this.tie(tx, person, user));
        const expiresAt = await startTemporaryPassword(tx, user, passwordHash);
        await this.events.record(tx, {
          ...this.historyOf(person, user),
          action,
          old: { mobileAppAccess: person?.mobileAppAccess },
          new: {
            loginId: user.id,
            email: user.email,
            phone: user.phone,
            role,
            status: user.status,
            mobileAppAccess: phoneApp,
          },
          user: actor,
        });
        return { user, expiresAt };
      })
      .catch((error: unknown) => {
        // Two admins at the same moment: the database lets only one through.
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === 'P2002') throw this.taken();
          if (error.code === 'P2025')
            throw new NotFoundException('This sign-up is no longer waiting');
        }
        throw error;
      });
    forgetUser(this.prisma, user.id);
    this.auth.forgetFailures(user);
    return this.oneTimeAnswer(user, password, expiresAt);
  }

  /** "Preview As This User". Kept in the history: it opens what this person can see, under their name. */
  async preview(employeeId: string, actor: AuthUser) {
    await this.assertActiveAdmin(actor);
    const person = await this.person(this.prisma, employeeId);
    const user =
      person.userId &&
      (await this.prisma.user.findUnique({ where: { id: person.userId } }));
    if (!user)
      throw new BadRequestException(
        'This person has no login, so there is nothing to preview. Give one in the Access tab.',
      );
    this.assertNotSelf(user, actor, 'This is your own login.');
    if (user.role === UserRole.TECHNICIAN)
      throw new BadRequestException(
        'Technicians only use the phone app. They have no dashboard to preview.',
      );
    if (user.status !== AccountStatus.ACTIVE)
      throw new BadRequestException(
        'This login is not active, so this person sees nothing now.',
      );
    await this.prisma.$transaction((tx) =>
      this.events.record(tx, {
        ...this.historyOf(person, user),
        action: 'PREVIEW',
        new: { loginId: user.id, role: user.role },
        user: actor,
      }),
    );
    return {
      data: {
        ...this.auth.previewSession(user, actor.id),
        name:
          person.displayName ??
          [person.firstName, person.lastName].filter(Boolean).join(' '),
        role: user.role,
      },
    };
  }

  /** Runs one change of an existing login, with that login and all admins locked, so two changes cannot cross. */
  private async change<T>(
    target: LoginTarget,
    actor: AuthUser,
    work: (tx: Tx, person: Person | null, user: User) => Promise<T>,
  ): Promise<T> {
    await this.assertActiveAdmin(actor);
    let changed: string | undefined;
    const result = await this.prisma.$transaction(async (tx) => {
      const employeeId = 'employeeId' in target ? target.employeeId : null;
      const userId =
        'employeeId' in target
          ? (await this.person(tx, target.employeeId)).userId
          : target.userId;
      const noLogin = () =>
        new NotFoundException(
          employeeId ? 'This employee has no login' : 'Login not found',
        );
      if (!userId) throw noLogin();
      await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' OR id = ${userId} ORDER BY id FOR UPDATE`;
      // Read after the lock: another admin may have changed or untied it while this one waited.
      const user = await tx.user.findUnique({ where: { id: userId } });
      const person = await tx.employee.findUnique({
        where: { userId },
        select: PERSON,
      });
      if (!user || (employeeId && person?.id !== employeeId)) throw noLogin();
      changed = userId;
      return work(tx, person, user);
    });
    if (changed) forgetUser(this.prisma, changed);
    return result;
  }

  private async person(db: Tx, id: string): Promise<Person> {
    const person = await db.employee.findUnique({
      where: { id },
      select: PERSON,
    });
    if (!person) throw new NotFoundException('Employee not found');
    return person;
  }

  private assertMayHaveLogin(person: Person | null) {
    const refusal = person && loginRefusal(person);
    if (refusal) throw new BadRequestException(refusal);
  }

  /** Nobody checked who made it, so it gets in only through `approve`. */
  private assertNotWaiting(person: Person | null, user: User) {
    if (isWaiting(person, user))
      throw new ConflictException(
        'This sign-up is waiting. Approve it for an employee, or refuse it.',
      );
  }

  /** As for creating accounts elsewhere: not while the admin's own login is locked after wrong passwords. */
  private async assertActiveAdmin(actor: AuthUser) {
    if (!(await isActiveAdmin(this.prisma, actor.id)))
      throw new ForbiddenException(
        'Your own login is locked after wrong passwords. Try again when the lock has ended.',
      );
  }

  private assertNotSelf(user: User, actor: AuthUser, message: string) {
    if (user.id === actor.id) throw new BadRequestException(message);
  }

  /** Call after the write: undoes it when no admin who can sign in is left. */
  private async assertAdminLeft(tx: Tx, before: User) {
    if (before.role !== UserRole.ADMIN || !canResetPassword(before.status))
      return;
    const admins = await tx.user.count({
      where: { role: UserRole.ADMIN, status: AccountStatus.ACTIVE },
    });
    if (!admins)
      throw new ConflictException(
        'This is the last active admin. Make someone else an admin first.',
      );
  }

  /** The row that says the temporary password was never changed (expired or not), or that the sign-up was refused. */
  private openMarker(
    db: Tx,
    userId: string,
    purpose: typeof TEMPORARY_PASSWORD | typeof REFUSED_SIGN_UP,
  ) {
    return db.mobileOtpCode.findFirst({
      where: { identifier: userId, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** The person's phones: no more push messages, and shown as signed out. The rows stay. */
  private async endPhones(tx: Tx, userId: string) {
    const phones = await tx.mobileDevice.findMany({
      where: { userId },
      select: { deviceId: true },
    });
    if (!phones.length) return;
    await tx.mobileDevice.updateMany({
      where: { userId },
      data: { pushToken: null, pushEnabled: false },
    });
    await tx.fieldDevice.updateMany({
      where: { deviceId: { in: phones.map(({ deviceId }) => deviceId) } },
      data: {
        status: 'OFFLINE',
        statusLabel: 'SIGNED OUT',
        connectivity: 'OFFLINE',
        sessionLabel: 'SIGNED OUT',
      },
    });
  }

  /** Kept with the employee; with the login itself when there is none. `loginId` in the event finds both. */
  private historyOf(person: Person | null, user: User) {
    return person
      ? { type: 'EMPLOYEE_ACCESS' as const, id: person.id }
      : { type: 'LOGIN' as const, id: user.id };
  }

  private record(
    tx: Tx,
    person: Person | null,
    actor: AuthUser,
    action: string,
    before: User,
    after: { status?: string; role?: string; mobileAppAccess?: boolean },
    reason?: string,
  ) {
    const old = {
      status: before.status,
      role: before.role,
      mobileAppAccess: person?.mobileAppAccess,
    };
    return this.events.record(tx, {
      ...this.historyOf(person, before),
      action,
      old,
      new: { ...old, ...after, loginId: before.id },
      reason,
      user: actor,
    });
  }

  /** The one answer that carries the password. It is stored nowhere, so it cannot be shown again. */
  private oneTimeAnswer(user: User, temporaryPassword: string, until: Date) {
    return {
      data: {
        signInName: user.email ?? user.phone,
        temporaryPassword,
        temporaryPasswordUntil: until,
      },
    };
  }

  /** From the client's own list of form logins, where the row names this payroll person. Only a suggestion. */
  private async suggestedEmail(person: Person) {
    const rows = (
      await this.prisma.handoffRecord.findMany({
        where: { dataset: 'supp_login_users' },
        select: { payload: true },
      })
    ).map(
      ({ payload }) =>
        payload as { person_key?: string; login?: string; user_name?: string },
    );
    const row =
      person.code.startsWith('PAY-') &&
      rows.find((r) => r.login && r.person_key === person.displayName);
    if (!row)
      return person.email
        ? { email: person.email, listedAs: null, shared: false }
        : null;
    return {
      email: row.login!.toLowerCase(),
      listedAs: row.user_name ?? null,
      // Some logins on that list are used by two or three people.
      shared: rows.filter((r) => r.login === row.login).length > 1,
    };
  }

  private async waitingSignUps() {
    const users = await this.prisma.user.findMany({
      where: WAITING,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return users.map((user) => ({
      id: user.id,
      typedName: [user.firstName, user.lastName].filter(Boolean).join(' '),
      signInName: user.email ?? user.phone,
      signedUpAt: user.createdAt,
    }));
  }

  private hasLogin() {
    return new ConflictException('This employee already has a login');
  }

  private taken() {
    return new ConflictException(
      'Another login already uses this email or mobile number',
    );
  }
}
