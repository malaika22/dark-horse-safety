import { EMAIL_REGEX } from '@dark-horse-safety/types/validation';
import { AccountStatus } from '@prisma/client';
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
