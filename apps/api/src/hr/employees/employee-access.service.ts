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
import { maskEmails } from '../../auth/mail.service';
import { forgetUser } from '../../auth/session-user';
import {
  endAccess,
  newTemporaryPassword,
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
import { PrismaService } from '../../prisma/prisma.service';
import type {
  ApproveSignUpDto,
  CreateLoginDto,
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

/** With and without the country code it is the same phone. */
const digits = (phone?: string | null) => phone?.replace(/^1(?=\d{10}$)/, '');

const maskPhone = (phone: string | null) => phone && `•••• ${phone.slice(-4)}`;

/** A sign-up someone made themself: it has a password and no employee. An invited person has no password yet. */
const WAITING = {
  status: AccountStatus.INVITED,
  passwordHash: { not: null },
  employeeProfile: { is: null },
} satisfies Prisma.UserWhereInput;

/**
 * The office gives, changes and ends the login of one employee. A login is tied by the admin's choice only, never by
 * comparing names or emails. Each change and its one history event are saved together.
 */
@Injectable()
export class EmployeeAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
    private readonly auth: AuthService,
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
          refusal: this.refusal(person),
          suggestion,
          signUps,
        },
      };
    }
    const temporary =
      user.status === AccountStatus.PENDING_PASSWORD
        ? await this.unchangedPassword(this.prisma, user.id)
        : null;
    return {
      data: {
        status: user.status,
        signInName: user.email ?? maskPhone(user.phone),
        role: user.role,
        lastSignInAt: user.lastSignInAt,
        lockedUntil: user.lockedUntil,
        phoneApp: person.mobileAppAccess,
        temporaryPasswordUntil: temporary?.expiresAt ?? null,
        self: user.id === actor.id,
        refusal: this.refusal(person),
      },
    };
  }

  async create(id: string, dto: CreateLoginDto, actor: AuthUser) {
    const { email = null, phone = null } = parseLoginIdentifier(dto.signInName);
    return this.giveLogin(id, dto.role, actor, 'CREATE_LOGIN', async (tx) => {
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
    });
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
      async (tx) => {
        const signUp = await tx.user.findFirst({
          where: { id: dto.signUpId, ...WAITING },
        });
        if (!signUp)
          throw new NotFoundException('This sign-up is no longer waiting');
        const typed = parseLoginIdentifier(dto.signInName);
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
        return (data) =>
          tx.user.update({
            where: { id: signUp.id, status: AccountStatus.INVITED },
            // A phone number nobody checked must not stay as a second way in.
            data: { ...data, ...(signUp.email && { phone: null }) },
          });
      },
    );
  }

  async reset(id: string, actor: AuthUser) {
    const password = newTemporaryPassword();
    const passwordHash = await bcrypt.hash(password, 12);
    const { user, expiresAt } = await this.change(
      id,
      actor,
      async (tx, person, user) => {
        this.assertMayHaveLogin(person);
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

  async disable(id: string, actor: AuthUser) {
    await this.change(id, actor, async (tx, person, user) => {
      this.assertNotSelf(user, actor, 'You cannot turn off your own login');
      if (user.status === AccountStatus.DISABLED)
        throw new ConflictException('This login is already turned off');
      await tx.user.update({
        where: { id: user.id },
        data: { status: AccountStatus.DISABLED },
      });
      await this.assertAdminLeft(tx, user);
      await tx.employee.update({
        where: { id: person.id },
        data: { mobileAppAccess: false },
      });
      await endAccess(tx, user);
      await this.endPhones(tx, user.id);
      await this.record(tx, person, actor, 'DISABLE', user, {
        status: AccountStatus.DISABLED,
        mobileAppAccess: false,
      });
    });
    return this.show(id, actor);
  }

  async enable(id: string, dto: EnableLoginDto, actor: AuthUser) {
    await this.change(id, actor, async (tx, person, user) => {
      this.assertMayHaveLogin(person);
      if (user.status !== AccountStatus.DISABLED)
        throw new ConflictException('This login is already turned on');
      if (!user.passwordHash && !user.googleId)
        throw new ConflictException('This login never had a password');
      // Turned off before the temporary password was changed: it still has to be changed.
      const status = (await this.unchangedPassword(tx, user.id))
        ? AccountStatus.PENDING_PASSWORD
        : AccountStatus.ACTIVE;
      await tx.user.update({
        where: { id: user.id },
        data: { status, failedLoginAttempts: 0, lockedUntil: null },
      });
      if (dto.phoneApp)
        await tx.employee.update({
          where: { id: person.id },
          data: { mobileAppAccess: true },
        });
      await this.record(tx, person, actor, 'ENABLE', user, {
        status,
        ...(dto.phoneApp && { mobileAppAccess: true }),
      });
      this.auth.forgetFailures(user);
    });
    return this.show(id, actor);
  }

  async changeRole(id: string, role: UserRole, actor: AuthUser) {
    await this.change(id, actor, async (tx, person, user) => {
      this.assertMayHaveLogin(person);
      this.assertNotSelf(user, actor, 'You cannot change your own role');
      if (user.role === role)
        throw new ConflictException('This login already has that role');
      await tx.user.update({ where: { id: user.id }, data: { role } });
      await this.assertAdminLeft(tx, user);
      await revokeInvites(tx, user.email);
      await this.record(tx, person, actor, 'CHANGE_ROLE', user, { role });
    });
    return this.show(id, actor);
  }

  /** Creates or takes over the user, ties it to the employee and starts the temporary password. */
  private async giveLogin(
    id: string,
    role: UserRole,
    actor: AuthUser,
    action: 'CREATE_LOGIN' | 'APPROVE_SIGN_UP',
    prepare: (
      tx: Tx,
    ) => Promise<
      (
        data: Prisma.UserUncheckedCreateInput & Prisma.UserUncheckedUpdateInput,
      ) => Promise<User>
    >,
  ) {
    await this.assertActiveAdmin(actor);
    const password = newTemporaryPassword();
    const passwordHash = await bcrypt.hash(password, 12);
    const { user, expiresAt } = await this.prisma
      .$transaction(async (tx) => {
        const person = await this.person(tx, id);
        this.assertMayHaveLogin(person);
        if (person.userId) throw this.hasLogin();
        const save = await prepare(tx);
        const user = await save({
          passwordHash,
          role,
          status: AccountStatus.PENDING_PASSWORD,
          firstName: person.firstName || null,
          lastName: person.lastName || null,
          failedLoginAttempts: 0,
          lockedUntil: null,
        });
        const phoneApp =
          role === UserRole.TECHNICIAN ? true : person.mobileAppAccess;
        const tied = await tx.employee.updateMany({
          where: { id, userId: null, archivedAt: null },
          data: { userId: user.id, mobileAppAccess: phoneApp },
        });
        if (tied.count !== 1) throw this.hasLogin();
        const expiresAt = await startTemporaryPassword(tx, user, passwordHash);
        await this.events.record(tx, {
          type: 'EMPLOYEE_ACCESS',
          id,
          action,
          old: { mobileAppAccess: person.mobileAppAccess },
          new: {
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

  /** Runs one change of an existing login, with that login and all admins locked, so two changes cannot cross. */
  private async change<T>(
    id: string,
    actor: AuthUser,
    work: (tx: Tx, person: Person, user: User) => Promise<T>,
  ): Promise<T> {
    await this.assertActiveAdmin(actor);
    let userId: string | undefined;
    const result = await this.prisma.$transaction(async (tx) => {
      const person = await this.person(tx, id);
      if (!person.userId)
        throw new NotFoundException('This employee has no login');
      userId = person.userId;
      await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' OR id = ${userId} ORDER BY id FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw new NotFoundException('This employee has no login');
      return work(tx, person, user);
    });
    if (userId) forgetUser(this.prisma, userId);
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

  /** Why this record cannot have a login, or null. */
  private refusal(person: Person) {
    if (person.archivedAt)
      return 'This record is archived, so it cannot have a login.';
    if (person.code.startsWith('EXT-'))
      return "This is another company's trainee, not an employee, so it cannot have a login.";
    return null;
  }

  private assertMayHaveLogin(person: Person) {
    const refusal = this.refusal(person);
    if (refusal) throw new BadRequestException(refusal);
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

  /** The row that says the temporary password was never changed, expired or not. */
  private unchangedPassword(db: Tx, userId: string) {
    return db.mobileOtpCode.findFirst({
      where: {
        identifier: userId,
        purpose: TEMPORARY_PASSWORD,
        consumedAt: null,
      },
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

  private record(
    tx: Tx,
    person: Person,
    actor: AuthUser,
    action: string,
    before: User,
    after: { status?: string; role?: string; mobileAppAccess?: boolean },
  ) {
    const old = {
      status: before.status,
      role: before.role,
      mobileAppAccess: person.mobileAppAccess,
    };
    return this.events.record(tx, {
      type: 'EMPLOYEE_ACCESS',
      id: person.id,
      action,
      old,
      new: { ...old, ...after },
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
      signInName: user.email ? maskEmails(user.email) : maskPhone(user.phone),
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
