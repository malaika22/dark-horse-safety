import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomInt } from 'crypto';
import { MailService, maskEmails } from '../auth/mail.service';
import { sessionMayContinue } from '../auth/session-user';
import { setPasswordFirstMessage } from '../auth/temporary-password';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { canResetPassword, findUserByLoginIdentifier, liftExpiredLock, parseLoginIdentifier, updateIfUnchanged } from '../common/utils/user-lookup.util';
import { MobileSettingsLink } from './mobile-settings-link.service';
import { LockedHelpDto, OtpRequestDto, OtpVerifyDto, ResetPasswordDto } from './dto/mobile.dto';

const CODE_LENGTH = 5;
const CODE_TTL_MIN = 10;
const RESEND_SECONDS = 90;
const MAX_ATTEMPTS = 5;
const LOCKED_SUBJECT = 'Account locked';
/** Written here, never by the sender: anyone can call this route, and the office must not read a stranger's words as the technician's. */
const LOCKED_BODY =
  'Locked out of the app after too many wrong passwords and asks for help. Sent from the sign-in screen, without signing in: call the person before you reset the password.';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

@Injectable()
export class MobileAuthService {
  private readonly log = new Logger(MobileAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly link: MobileSettingsLink,
  ) {}

  private key(identifier: string) {
    const p = parseLoginIdentifier(identifier);
    return p.email ?? p.phone ?? identifier.trim();
  }

  /** AU-1 / AU-3. Always answers 200 so identifiers cannot be enumerated. */
  async requestOtp(dto: OtpRequestDto) {
    const identifier = this.key(dto.identifier);
    const last = await this.prisma.mobileOtpCode.findFirst({
      where: { identifier, purpose: dto.purpose },
      orderBy: { createdAt: 'desc' },
    });
    if (last) {
      const waited = (Date.now() - last.createdAt.getTime()) / 1000;
      if (waited < RESEND_SECONDS) {
        throw new HttpException(
          {
            code: 'RATE_LIMITED',
            message: 'Please wait before requesting another code.',
            resendAfterSeconds: Math.ceil(RESEND_SECONDS - waited),
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const user = await findUserByLoginIdentifier(this.prisma, dto.identifier);
    if (user && (dto.purpose === 'LOGIN' || canResetPassword(user.status))) {
      const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
      await this.prisma.mobileOtpCode.create({
        data: {
          identifier,
          purpose: dto.purpose,
          codeHash: sha(`${identifier}:${code}`),
          expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000),
        },
      });
      await this.deliver(user.email, code);
    }
    return {
      data: {
        sent: true,
        codeLength: CODE_LENGTH,
        expiresInSeconds: CODE_TTL_MIN * 60,
        resendAfterSeconds: RESEND_SECONDS,
      },
    };
  }

  private async deliver(email: string | null, code: string) {
    if (email) {
      try {
        await this.mail.sendCrmEmail({
          to: email,
          subject: 'Your Dark Horse Safety verification code',
          title: 'Verification code',
          bodyHtml: `<p>Your verification code is <strong style="font-size:22px;letter-spacing:4px">${code}</strong>.</p><p>It expires in ${CODE_TTL_MIN} minutes.</p>`,
          kind: 'mobile-otp',
        });
        return;
      } catch (e) {
        this.log.warn(`OTP email failed: ${maskEmails((e as Error).message)}`);
      }
    }
    // No SMS provider is configured yet (see integration guide, open question).
    this.log.warn('OTP not delivered: the account has no email, or sending failed');
  }

  /** AU-2. LOGIN returns a session; RESET_PASSWORD returns a one-time resetToken. */
  async verifyOtp(dto: OtpVerifyDto) {
    const identifier = this.key(dto.identifier);
    const row = await this.prisma.mobileOtpCode.findFirst({
      where: { identifier, purpose: dto.purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const invalid = () =>
      new BadRequestException({
        code: 'INVALID_CODE',
        message: 'The code is incorrect or has expired.',
      });
    if (!row || row.expiresAt < new Date()) throw invalid();
    if (row.attempts >= MAX_ATTEMPTS) {
      throw new HttpException(
        { code: 'RATE_LIMITED', message: 'Too many attempts. Request a new code.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (row.codeHash !== sha(`${identifier}:${dto.code}`)) {
      await this.prisma.mobileOtpCode.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
      });
      throw invalid();
    }
    await this.prisma.mobileOtpCode.update({
      where: { id: row.id },
      data: { consumedAt: new Date() },
    });

    const user = await findUserByLoginIdentifier(this.prisma, dto.identifier);
    if (!user) throw invalid();

    if (dto.purpose === 'LOGIN') {
      const resumed = await liftExpiredLock(this.prisma, user);
      // A code proves the mailbox, so a password lock (five wrong passwords, by anyone) does not block it.
      if (resumed.status === 'PENDING_PASSWORD')
        throw new UnauthorizedException({ code: 'FORBIDDEN', message: setPasswordFirstMessage(process.env.FRONTEND_URL) });
      if (!sessionMayContinue(resumed.status)) throw this.notActive();
      return { data: this.session(await updateIfUnchanged(this.prisma, resumed, { lastSignInAt: new Date() })) };
    }
    if (!canResetPassword(user.status)) throw invalid();
    const resetToken = randomBytes(32).toString('hex');
    await this.prisma.mobileOtpCode.create({
      data: {
        identifier: user.id,
        purpose: 'RESET_TOKEN',
        codeHash: sha(resetToken),
        expiresAt: new Date(Date.now() + 15 * 60_000),
      },
    });
    return { data: { resetToken, expiresInSeconds: 900 } };
  }

  /** AU-4. */
  async resetPassword(dto: ResetPasswordDto) {
    const row = await this.prisma.mobileOtpCode.findFirst({
      where: {
        purpose: 'RESET_TOKEN',
        codeHash: sha(dto.resetToken),
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    const user = row && (await this.prisma.user.findUnique({ where: { id: row.identifier } }));
    if (!row || !user || !canResetPassword(user.status)) {
      throw new BadRequestException({
        code: 'INVALID_TOKEN',
        message: 'The reset link has expired. Start again.',
      });
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.$transaction([
      this.prisma.mobileOtpCode.update({
        where: { id: row.id },
        data: { consumedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: row.identifier },
        data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null },
      }),
    ]);
    return { data: { reset: true } };
  }

  /**
   * AU-7. "Contact supervisor" on the Account locked screen; the office reads it with the other messages from technicians.
   * Always the same answer, so it does not tell which accounts exist or are locked. One open message per person at most.
   */
  async contactSupervisor(dto: LockedHelpDto) {
    const user = await findUserByLoginIdentifier(this.prisma, dto.identifier);
    if (user) {
      await this.prisma.$transaction(async (tx) => {
        // Two taps at once: the second waits here and then finds the first one's message.
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
        const employee = await tx.employee.findFirst({
          where: { userId: user.id, archivedAt: null, mobileAppAccess: true, user: { is: { status: 'LOCKED', lockedUntil: { gt: new Date() } } } },
          select: { id: true, supervisorId: true },
        });
        if (!employee) return;
        const open = await tx.supervisorMessage.findFirst({
          where: { userId: user.id, kind: 'MESSAGE', subject: LOCKED_SUBJECT, body: LOCKED_BODY, doneAt: null },
          select: { id: true },
        });
        if (open) return;
        await tx.supervisorMessage.create({
          data: { userId: user.id, employeeId: employee.id, supervisorId: employee.supervisorId, subject: LOCKED_SUBJECT, body: LOCKED_BODY },
        });
      });
    }
    return { data: { sent: true } };
  }

  /** AU-5: sliding session — trade a valid token for a fresh one. */
  async refresh(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { employeeProfile: { select: { mobileAppAccess: true, archivedAt: true } } },
    });
    if (!user) throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Session expired' });
    if (!sessionMayContinue(user.status)) throw this.notActive();
    if (user.employeeProfile && (user.employeeProfile.archivedAt || !user.employeeProfile.mobileAppAccess)) {
      throw new ForbiddenException({ code: 'MOBILE_ACCESS_DISABLED', message: 'Mobile app access is disabled for this employee.' });
    }
    return { data: this.session(user) };
  }

  /** AU-6: drop the device's push registration. */
  async logout(userId: string, deviceId?: string) {
    if (deviceId) {
      await this.link.signOutDevice(userId, deviceId);
    }
    return { data: { loggedOut: true } };
  }

  private session(user: Parameters<TokenService['signAccessToken']>[0]) {
    const t = this.tokens.signAccessToken(user);
    return { ...t, user: this.tokens.toSessionUser(user) };
  }

  private notActive() {
    return new UnauthorizedException({ code: 'FORBIDDEN', message: 'Account is not active.' });
  }
}
