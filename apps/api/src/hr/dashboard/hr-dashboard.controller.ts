import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { HrCockpitService } from './hr-cockpit.service';

@ApiTags('hr-dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('hr/dashboard')
export class HrDashboardController {
  constructor(private readonly cockpit: HrCockpitService) {}

  @Get('cockpit')
  @ApiOperation({ summary: 'HR dashboard cockpit sections' })
  @ApiQuery({
    name: 'cycleId',
    required: false,
    description: 'Pay cycle to report on; default the current one, or the latest with data while it is empty',
  })
  cockpitData(@CurrentUser() user: AuthUser, @Query('cycleId') cycleId?: string) {
    // Gross payroll and deduction amounts come back only for admins.
    return this.cockpit.cockpit(user, cycleId || undefined);
  }
}
