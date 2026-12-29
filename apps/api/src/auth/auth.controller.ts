import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { AuthService } from './auth.service';
import {
  AcceptInviteDto,
  FirstPasswordDto,
  ForgotPasswordDto,
  GoogleTokenDto,
  LoginDto,
  RegisterDto,
  RequestInviteDto,
  ResendInviteDto,
  ResetPasswordDto,
} from './dto/auth.dto';
import { JwtAuthGuard, OptionalJwtAuthGuard } from './guards/auth.guards';
import { InviteTokenPipe } from '../common/validators/invite-token.pipe';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Post('login')
  @ApiOperation({
    summary: 'Login with email or mobile number and password',
  })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Post('first-password')
  @ApiOperation({
    summary: 'Choose your own password in place of a temporary one',
    description:
      'Signing in with a temporary password gives no session: it answers 403 PASSWORD_CHANGE_REQUIRED with a ticket in details.ticket[0]. The ticket works here only, once, for 10 minutes. Sign in again afterwards.',
  })
  firstPassword(@Body() dto: FirstPasswordDto) {
    return this.auth.firstPassword(dto);
  }

  @Post('register')
  @ApiOperation({
    summary: 'Register a new user (Swagger / internal)',
    description:
      'Technician sign-up is open, but the account waits for the office and cannot sign in yet. Creating an admin needs the access token of an active admin (403 otherwise). Provide email, phone, or both (at least one required). Seed admin login remains available separately.',
  })
  @ApiBearerAuth('access-token')
  @UseGuards(OptionalJwtAuthGuard)
  register(@Body() dto: RegisterDto, @Req() req: { user?: AuthUser }) {
    return this.auth.register(dto, req.user?.id);
  }

  @Post('google')
  @ApiOperation({ summary: 'Login with Google ID token (GIS)' })
  googleToken(@Body() dto: GoogleTokenDto) {
    return this.auth.loginWithGoogleIdToken(dto);
  }

  @Get('google')
  @ApiOperation({
    summary: 'Start Google OAuth redirect flow',
    description: 'Browser redirect — open in browser, not Swagger Try it out.',
  })
  @UseGuards(AuthGuard('google'))
  googleAuth() {
    return;
  }

  @Get('google/callback')
  @ApiOperation({
    summary: 'Google OAuth callback',
    description: 'Redirects to dashboard with accessToken query param.',
  })
  @UseGuards(AuthGuard('google'))
  async googleCallback(
    @Req()
    req: {
      user: {
        googleId: string;
        email: string;
        firstName?: string;
        lastName?: string;
      };
    },
    @Res() res: Response,
  ) {
    const result = await this.auth.upsertGoogleUser(req.user);
    const frontend = this.config.get<string>(
      'FRONTEND_URL',
      'http://localhost:3000',
    );
    const token = result.data.tokens.accessToken;
    return res.redirect(
      `${frontend}/auth/google/callback?accessToken=${encodeURIComponent(token)}`,
    );
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get current authenticated user' })
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Post('forgot-password')
  @ApiOperation({ summary: 'Request password reset email' })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto);
  }

  @Post('resend-reset')
  @ApiOperation({ summary: 'Resend password reset email' })
  resendReset(@Body() dto: ForgotPasswordDto) {
    return this.auth.resendReset(dto);
  }

  @Post('reset-password')
  @ApiOperation({ summary: 'Set a new password using reset token' })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Get('invite/:token')
  @ApiOperation({ summary: 'Preview invite by token' })
  @ApiParam({ name: 'token', description: 'Raw invite token from URL' })
  getInvite(@Param('token', InviteTokenPipe) token: string) {
    return this.auth.getInvite(token);
  }

  @Post('invite/accept')
  @ApiOperation({ summary: 'Accept invite and activate account' })
  acceptInvite(@Body() dto: AcceptInviteDto) {
    return this.auth.acceptInvite(dto);
  }

  @Post('invite/request')
  @ApiOperation({ summary: 'Request a new invite from admin' })
  requestInvite(@Body() dto: RequestInviteDto) {
    return this.auth.requestInvite(dto);
  }

  @Post('invite/resend')
  @ApiOperation({
    summary: 'Resend invite email',
    description:
      'Sends an existing pending or expired invite again; without one, the administrator is told someone asked. The answer is the same either way. With the access token of an active admin it creates the missing invite.',
  })
  @ApiBearerAuth('access-token')
  @UseGuards(OptionalJwtAuthGuard)
  resendInvite(@Body() dto: ResendInviteDto, @Req() req: { user?: AuthUser }) {
    return this.auth.resendInvite(dto, req.user?.id);
  }
}
