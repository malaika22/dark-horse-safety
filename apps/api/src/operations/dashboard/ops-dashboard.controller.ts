import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { OpsCockpitService } from './ops-cockpit.service';
import { OpsDashboardService } from './ops-dashboard.service';

@ApiTags('operations-dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('operations/dashboard')
export class OpsDashboardController {
  constructor(
    private readonly dashboard: OpsDashboardService,
    private readonly cockpit: OpsCockpitService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Operations dashboard overview (KPIs, review queue, activity)',
  })
  overview() {
    return this.dashboard.overview();
  }

  @Get('cockpit')
  @ApiOperation({
    summary:
      'Operations dashboard cockpit: pay cycle, unbilled, blockers, crew, queues',
  })
  @ApiQuery({
    name: 'cycleId',
    required: false,
    description: 'Pay cycle to report on; default the current one, or the latest with data while it is empty',
  })
  cockpitData(@Query('cycleId') cycleId?: string) {
    return this.cockpit.cockpit(cycleId || undefined);
  }

  @Get('cycles')
  @ApiOperation({
    summary: 'Pay cycles for the cockpit cycle picker, newest first',
  })
  cycles() {
    return this.cockpit.cycles();
  }

  @Post('sync')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Refresh operations dashboard sync timestamp' })
  sync() {
    return this.dashboard.sync();
  }
}
