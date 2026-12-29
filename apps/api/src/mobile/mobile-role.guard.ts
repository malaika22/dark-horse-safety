import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { sessionUser } from '../auth/session-user';
import { PrismaService } from '../prisma/prisma.service';

/** Routes any signed-in role may call: the mobile API, sign-in/account flows, health, docs and uploads. */
const OPEN_PREFIXES = ['/mobile/', '/auth', '/docs', '/uploads', '/crm/uploads', '/health'];

/**
 * Keeps mobile (technician) tokens away from the admin portal APIs.
 *
 * It runs before route guards, so it reads the bearer token itself; the role comes from the database, so a
 * role change counts at once. Requests without a valid token or a live session are passed on untouched;
 * the route's own JwtAuthGuard still answers 401 for them.
 * Admin portal roles are listed in PORTAL_ALLOWED_ROLES (default ADMIN,SUPERVISOR,OPERATOR),
 * so a TECHNICIAN token is rejected on every route outside the open list above.
 */
@Injectable()
export class MobileRoleGuard implements CanActivate {
  private readonly allowed = new Set(
    (process.env.PORTAL_ALLOWED_ROLES ?? 'ADMIN,SUPERVISOR,OPERATOR')
      .split(',')
      .map((r) => r.trim().toUpperCase())
      .filter(Boolean),
  );

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<{ originalUrl?: string; url?: string; headers: Record<string, string | undefined> }>();
    const path = (req.originalUrl ?? req.url ?? '/').split('?')[0];
    if (path === '/' || OPEN_PREFIXES.some((p) => path.startsWith(p))) {
      return true;
    }
    const header = req.headers.authorization ?? '';
    if (!header.startsWith('Bearer ')) return true;
    let userId: string;
    try {
      userId = this.jwt.verify<{ sub: string }>(header.slice(7)).sub;
    } catch {
      return true;
    }
    const user = await sessionUser(this.prisma, userId);
    if (user && !this.allowed.has(user.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'This account can only use the mobile app.',
      });
    }
    return true;
  }
}
