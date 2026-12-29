import {
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { DashboardService } from './dashboard.service';

@ApiTags('crm-dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @ApiOperation({ summary: 'CRM overview aggregates for dashboard widgets' })
  overview() {
    return this.dashboard.overview();
  }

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

  @Post('sync')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Refresh CRM dashboard sync timestamp' })
  sync() {
    return this.dashboard.sync();
  }

  @Get('notifications')
  @ApiOperation({ summary: 'CRM dashboard notifications feed' })
  notifications() {
    return this.dashboard.notifications();
  }
}
