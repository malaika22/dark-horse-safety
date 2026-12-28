import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

type RoleReader = {
  user: {
    findUnique(args: {
      where: { id: string };
      select: { role: true };
    }): Promise<{ role: string } | null>;
  };
};

/** Reads the role fresh from the database, so a demoted admin's old login token stops working at once. */
export async function isAdmin(prisma: RoleReader, userId: string | undefined) {
  if (!userId) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  return user?.role === 'ADMIN';
}

/** For creating accounts: an admin whose own account is not disabled or locked. */
export async function isActiveAdmin(
  prisma: PrismaService,
  userId: string | undefined,
) {
  if (!userId) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true },
  });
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
    const id = request.user?.id;
    const user = id
      ? await this.prisma.user.findUnique({ where: { id }, select: { role: true } })
      : null;
    if (user?.role !== 'ADMIN' && user?.role !== 'SUPERVISOR')
      throw new ForbiddenException('Only admins and supervisors can do this');
    return true;
  }
}
