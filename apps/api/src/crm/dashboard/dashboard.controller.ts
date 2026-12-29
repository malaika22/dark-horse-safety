import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { isManagerRole } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { DashboardService } from './dashboard.service';

@ApiTags('crm-dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  @ApiOperation({ summary: 'The CRM dashboard page for a period and, optionally, one rep' })
  summary(
    // "30d", "12m", "2026", "2026-Q3" or "2026-07"; `from` and `to` are for custom dates.
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    // A user id, or the name of a rep with no login.
    @Query('rep') rep?: string,
  ) {
    return this.dashboard.summary({ period, from, to, rep });
  }

  @Get('notifications')
  @ApiOperation({ summary: 'CRM dashboard notifications feed' })
  notifications(@CurrentUser() user: AuthUser) {
    return this.dashboard.notifications(isManagerRole(user.role));
  }
}
