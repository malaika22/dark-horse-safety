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

/** An admin or supervisor now, whatever their login token says. */
export async function isManager(
  prisma: UserReader,
  userId: string | undefined,
) {
  const role = (await sessionUser(prisma, userId))?.role;
  return role === 'ADMIN' || role === 'SUPERVISOR';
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
      throw new ForbiddenException('Only admins can see pay data');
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
