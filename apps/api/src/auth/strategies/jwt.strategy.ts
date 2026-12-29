import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { requireSecret } from '../../common/utils/env.util';
import { PrismaService } from '../../prisma/prisma.service';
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
    });
  }

  /** The token only says who it is; role and status come from the database, so a change counts at once. */
  async validate(payload: AccessTokenPayload & { iat?: number }) {
    const user = await sessionUser(this.prisma, payload.sub);
    if (
      !user ||
      (payload.iat ?? 0) < (await sessionsEndedAt(this.prisma, payload.sub))
    ) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Your session has ended. Sign in again.',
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
