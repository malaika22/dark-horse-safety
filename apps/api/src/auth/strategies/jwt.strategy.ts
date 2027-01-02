import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { requireSecret } from '../../common/utils/env.util';
import { PrismaService } from '../../prisma/prisma.service';
import { isActiveAdmin } from '../guards/admin.guard';
import { sessionsEndedAt, sessionUser } from '../session-user';
import { AccessTokenPayload } from '../token.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requireSecret(config, 'JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  /** The token only says who it is; role and status come from the database, so a change counts at once. */
  async validate(
    request: { method: string },
    payload: AccessTokenPayload & { iat?: number },
  ) {
    const user = await sessionUser(this.prisma, payload.sub);
    const { previewBy } = payload;
    const ended = async (id: string) =>
      (payload.iat ?? 0) < (await sessionsEndedAt(this.prisma, id));
    if (
      !user ||
      (await ended(payload.sub)) ||
      // A preview ends with the admin's own access.
      (previewBy &&
        (!(await isActiveAdmin(this.prisma, previewBy)) ||
          (await ended(previewBy))))
    ) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Your session has ended. Sign in again.',
      });
    }
    if (previewBy && !['GET', 'HEAD'].includes(request.method)) {
      throw new ForbiddenException({
        code: 'PREVIEW_ONLY',
        message: 'This is a preview. Nothing can be changed or sent from it.',
      });
    }
    return {
      id: payload.sub,
      email: payload.email,
      role: user.role,
      status: user.status,
    };
  }
}
