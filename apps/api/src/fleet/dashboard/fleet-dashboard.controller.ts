import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { FleetDashboardService } from './fleet-dashboard.service';

@ApiTags('fleet-dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/dashboard')
export class FleetDashboardController {
  constructor(private readonly service: FleetDashboardService) {}

  @Get()
  @ApiOperation({ summary: 'Fleet dashboard overview' })
  overview() {
    return this.service.overview();
  }

  @Get('cockpit')
  @ApiOperation({ summary: 'Fleet dashboard: what needs action now, and the inspections of one month (YYYY-MM)' })
  cockpit(@Query('month') month?: string) {
    return this.service.cockpit(month);
  }
}
