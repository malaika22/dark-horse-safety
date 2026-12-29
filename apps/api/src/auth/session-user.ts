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

type Entry = { user: Promise<SessionUser | null>; until: number };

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

/** Call after every write to User.status or User.role (after the commit), so the next request reads it again. */
export function forgetUser(prisma: UserReader, id: string) {
  cache.get(prisma)?.delete(id);
}
