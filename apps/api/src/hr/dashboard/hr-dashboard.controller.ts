import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { HrCockpitService } from './hr-cockpit.service';

@ApiTags('hr-dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('hr/dashboard')
export class HrDashboardController {
  constructor(private readonly cockpit: HrCockpitService) {}

  @Get('cockpit')
  @ApiOperation({ summary: 'HR dashboard cockpit sections' })
  cockpitData(@CurrentUser() user: AuthUser, @Query('reveal') reveal?: string) {
    // Gross payroll and deduction amounts come back only for admins, and only with ?reveal=1 (logged).
    return this.cockpit.cockpit(user, reveal === '1' || reveal === 'true');
  }
}
