import type { Prisma, User } from '@prisma/client';
import { randomInt } from 'crypto';
import { hashToken } from '../common/utils/token.util';
import { SESSIONS_ENDED } from './session-user';

/**
 * Four kinds of MobileOtpCode row, all with the user's id as `identifier`. Phone codes are asked for by email or phone
 * and by their own purpose, so none of these can be used as one:
 * TEMP_PASSWORD   the temporary password is still to be changed; `expiresAt` is its last moment
 * FIRST_PASSWORD  a ticket for POST /auth/first-password, hashed
 * REFUSED_SIGN_UP the office refused this self-made sign-up, so turning it on must not let it in
 * SESSIONS_ENDED  tokens from before `createdAt` are refused (session-user.ts)
 */
export const TEMPORARY_PASSWORD = 'TEMP_PASSWORD';
export const FIRST_PASSWORD_TICKET = 'FIRST_PASSWORD';
export const REFUSED_SIGN_UP = 'REFUSED_SIGN_UP';

export const TEMPORARY_PASSWORD_DAYS = 7;
export const TICKET_MINUTES = 10;

/** No 0, O, 1, l or i: it is read out or copied by hand. 16 of these are about 79 random bits. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

export function newTemporaryPassword(): string {
  const group = () =>
    Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(
      '',
    );
  const password = [group(), group(), group(), group()].join('-');
  // The sign-in page asks for a letter and a number in every password.
  return /[a-z]/.test(password) && /\d/.test(password)
    ? password
    : newTemporaryPassword();
}

/** What the phone app shows: it has no page to choose a password on. */
export function setPasswordFirstMessage(webPage?: string) {
  return `Set your own password first. Open the Dark Horse web page${webPage ? ` (${webPage})` : ''}, sign in once with your temporary password and choose a new one. Then sign in here.`;
}

/**
 * Ends every session of this login, and every other way into it that is still open: codes, reset links, tickets and
 * invites (an old invite would also bring back its own role).
 */
export async function endAccess(
  tx: Prisma.TransactionClient,
  user: Pick<User, 'id' | 'email' | 'phone'>,
) {
  const now = new Date();
  await tx.mobileOtpCode.updateMany({
    where: {
      identifier: {
        in: [user.id, user.email, user.phone].filter((name) => name !== null),
      },
      purpose: { not: TEMPORARY_PASSWORD },
      consumedAt: null,
    },
    data: { consumedAt: now },
  });
  await tx.passwordResetToken.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { usedAt: now },
  });
  await revokeInvites(tx, user.email);
  await tx.mobileOtpCode.create({
    data: {
      identifier: user.id,
      purpose: SESSIONS_ENDED,
      codeHash: '',
      expiresAt: now,
      consumedAt: now,
      createdAt: now,
    },
  });
}

export async function revokeInvites(
  tx: Prisma.TransactionClient,
  email: string | null,
) {
  if (!email) return;
  await tx.invite.updateMany({
    where: {
      email: { equals: email, mode: 'insensitive' },
      status: { in: ['PENDING', 'EXPIRED'] },
    },
    data: { status: 'REVOKED' },
  });
}

/** Notes until when the temporary password just saved on the user works. */
export async function startTemporaryPassword(
  tx: Prisma.TransactionClient,
  user: Pick<User, 'id' | 'email' | 'phone'>,
  passwordHash: string,
) {
  await endAccess(tx, user);
  await tx.mobileOtpCode.updateMany({
    where: {
      identifier: user.id,
      purpose: TEMPORARY_PASSWORD,
      consumedAt: null,
    },
    data: { consumedAt: new Date() },
  });
  const expiresAt = new Date(Date.now() + TEMPORARY_PASSWORD_DAYS * 86_400_000);
  await tx.mobileOtpCode.create({
    data: {
      identifier: user.id,
      purpose: TEMPORARY_PASSWORD,
      codeHash: hashToken(passwordHash),
      expiresAt,
    },
  });
  return expiresAt;
}
