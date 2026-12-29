import type { AccountStatus, UserRole } from '@prisma/client';

export type SessionUser = { role: UserRole; status: AccountStatus };

export type UserReader = {
  user: {
    findUnique(args: {
      where: { id: string };
      select: { role: true; status: true };
    }): Promise<SessionUser | null>;
  };
};

/** Reads the marker rows that `endAccess` (temporary-password.ts) leaves. */
export type SessionEndReader = UserReader & {
  mobileOtpCode: {
    findFirst(args: {
      where: { identifier: string; purpose: string };
      orderBy: { createdAt: 'desc' };
      select: { createdAt: true };
    }): Promise<{ createdAt: Date } | null>;
  };
};
export const SESSIONS_ENDED = 'SESSIONS_ENDED';

type Entry = {
  user: Promise<SessionUser | null>;
  ended?: Promise<number>;
  until: number;
};

const CACHE_MS = 30_000;

/**
 * shortcut: in-memory, so for a single API instance only; move to a shared store if the API ever runs on more
 * than one. A change made outside this process (a script, SQL) takes up to CACHE_MS to be seen.
 */
const cache = new WeakMap<UserReader, Map<string, Entry>>();

/** LOCKED may go on: the lock guards the password, not the session, or anyone could sign a person out with wrong passwords. */
export const sessionMayContinue = (status: AccountStatus) =>
  status === 'ACTIVE' || status === 'LOCKED';

/** The user's role and status as they are now, whatever the login token says; null when the session has ended. */
export async function sessionUser(
  prisma: UserReader,
  id: string | undefined,
): Promise<SessionUser | null> {
  if (!id) return null;
  let users = cache.get(prisma);
  if (!users) cache.set(prisma, (users = new Map<string, Entry>()));
  let entry = users.get(id);
  if (!entry || entry.until <= Date.now()) {
    // The promise is kept, not the answer: a read that was under way when the user changed is dropped too.
    entry = {
      user: prisma.user.findUnique({
        where: { id },
        select: { role: true, status: true },
      }),
      until: Date.now() + CACHE_MS,
    };
    users.set(id, entry);
  }
  try {
    const user = await entry.user;
    return user && sessionMayContinue(user.status) ? user : null;
  } catch (error) {
    if (users.get(id) === entry) users.delete(id);
    throw error;
  }
}

/**
 * When the office last ended this user's sessions, in seconds like a token's `iat` (0 for never). A token from before
 * it stays refused, also once the account works again. Kept as long as the user read by `sessionUser`.
 */
export async function sessionsEndedAt(
  prisma: SessionEndReader,
  id: string,
): Promise<number> {
  const read = async () => {
    const row = await prisma.mobileOtpCode.findFirst({
      where: { identifier: id, purpose: SESSIONS_ENDED },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return row ? Math.floor(row.createdAt.getTime() / 1000) : 0;
  };
  const entry = cache.get(prisma)?.get(id);
  if (!entry) return read();
  entry.ended ??= read();
  try {
    return await entry.ended;
  } catch (error) {
    entry.ended = undefined;
    throw error;
  }
}

/** Call after every write to User.status or User.role (after the commit), so the next request reads it again. */
export function forgetUser(prisma: UserReader, id: string) {
  cache.get(prisma)?.delete(id);
}
