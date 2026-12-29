import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { sessionUser, type UserReader } from '../session-user';

/** An admin now, whatever their login token says, whose session may continue. */
export async function isAdmin(prisma: UserReader, userId: string | undefined) {
  return (await sessionUser(prisma, userId))?.role === 'ADMIN';
}

export const isManagerRole = (role: string | undefined) =>
  role === 'ADMIN' || role === 'SUPERVISOR';

/** An admin or supervisor now, whatever their login token says. */
export async function isManager(
  prisma: UserReader,
  userId: string | undefined,
) {
  return isManagerRole((await sessionUser(prisma, userId))?.role);
}

/**
 * For a create or edit that is open to operators, when it carries something only a manager may do, such as
 * a status that archives. `user` is the signed-in user (JwtStrategy reads the role from the database).
 */
export function refuseUnlessManager(
  user: { role: string } | undefined,
  managersOnly: boolean,
) {
  if (managersOnly && !isManagerRole(user?.role))
    throw new ForbiddenException('Only admins and supervisors can do this');
}

/** For creating accounts: an admin whose own account is not disabled or locked. */
export async function isActiveAdmin(
  prisma: UserReader,
  userId: string | undefined,
) {
  const user = await sessionUser(prisma, userId);
  return user?.role === 'ADMIN' && user.status === 'ACTIVE';
}

/** Admins only. Put it after JwtAuthGuard, which sets request.user. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: { id: string } }>();
    if (!(await isAdmin(this.prisma, request.user?.id)))
      throw new ForbiddenException('Only admins can do this');
    return true;
  }
}

/** Admins and supervisors: approving crew time, time off and on-call. Operators and technicians are refused. */
@Injectable()
export class ManagerGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: { id: string } }>();
    if (!(await isManager(this.prisma, request.user?.id)))
      throw new ForbiddenException('Only admins and supervisors can do this');
    return true;
  }
}
