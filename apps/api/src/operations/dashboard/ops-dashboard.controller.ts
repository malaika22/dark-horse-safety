import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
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
  @ApiOperation({ summary: 'Operations dashboard cockpit: pay cycle, unbilled, blockers, crew, queues' })
  cockpitData() {
    return this.cockpit.cockpit();
  }

  @Post('sync')
  @ApiOperation({ summary: 'Refresh operations dashboard sync timestamp' })
  sync() {
    return this.dashboard.sync();
  }
}
