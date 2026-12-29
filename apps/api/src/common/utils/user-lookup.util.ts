import { EMAIL_REGEX } from '@dark-horse-safety/types/validation';
import { UnauthorizedException } from '@nestjs/common';
import { AccountStatus, Prisma, User } from '@prisma/client';
import { forgetUser } from '../../auth/session-user';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizePhone } from './phone.util';

export function parseLoginIdentifier(raw: string): {
  email?: string;
  phone?: string;
} {
  const trimmed = raw.trim();

  if (EMAIL_REGEX.test(trimmed.toLowerCase())) {
    return { email: trimmed.toLowerCase() };
  }

  return { phone: normalizePhone(trimmed) };
}

/** Only working accounts may reset a password; a waiting or disabled one must never be opened that way. */
export function canResetPassword(status: AccountStatus) {
  return status === AccountStatus.ACTIVE || status === AccountStatus.LOCKED;
}

/**
 * Writes a sign-in result only while the account still has the status that was checked. Otherwise a sign-in under way
 * while an admin disables the account would put the old status back.
 */
export async function updateIfUnchanged(
  prisma: PrismaService,
  user: User,
  data: Prisma.UserUpdateInput,
): Promise<User> {
  try {
    return await prisma.user.update({
      where: { id: user.id, status: user.status },
      data,
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    )
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Your account has just been changed. Sign in again.',
      });
    throw error;
  }
}

/** After the lock window ends, clears the lock so the user can sign in again with a fresh attempt counter. */
export async function liftExpiredLock(
  prisma: PrismaService,
  user: User,
): Promise<User> {
  const locked = user.status === AccountStatus.LOCKED;
  if (user.lockedUntil ? user.lockedUntil > new Date() : !locked) return user;

  const updated = await updateIfUnchanged(prisma, user, {
    failedLoginAttempts: 0,
    lockedUntil: null,
    // The end of a lock must not open a waiting or disabled account.
    status: locked ? AccountStatus.ACTIVE : user.status,
  });
  forgetUser(prisma, user.id);
  return updated;
}

export async function findUserByLoginIdentifier(
  prisma: PrismaService,
  identifier: string,
) {
  const { email, phone } = parseLoginIdentifier(identifier);

  if (email) {
    return prisma.user.findUnique({ where: { email } });
  }

  if (phone) {
    return prisma.user.findUnique({ where: { phone } });
  }

  return null;
}
