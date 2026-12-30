import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { OpsDashboardService } from './ops-dashboard.service';

const CYCLE = {
  name: 'cycleId',
  required: false,
  description:
    'Pay cycle to report on; default the current one, or the latest with data while it is empty',
};

@ApiTags('operations-dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/dashboard')
export class OpsDashboardController {
  constructor(private readonly dashboard: OpsDashboardService) {}

  @Get()
  @ApiOperation({
    summary: 'Operations dashboard: the office queues and the work of a cycle',
  })
  @ApiQuery(CYCLE)
  operations(@Query('cycleId') cycleId?: string) {
    return this.dashboard.operations(cycleId || undefined);
  }

  @Get('main')
  @ApiOperation({
    summary:
      'Main dashboard: a pay cycle in jobs, hours and money. Gross payroll for admins only',
  })
  @ApiQuery(CYCLE)
  main(@CurrentUser() user: AuthUser, @Query('cycleId') cycleId?: string) {
    return this.dashboard.main(user, cycleId || undefined);
  }

  @Get('now')
  @ApiOperation({
    summary: 'Main dashboard: equipment that is blocked and safety, as of now',
  })
  now(@CurrentUser() user: AuthUser) {
    return this.dashboard.now(user);
  }

  @Get('cycles')
  @ApiOperation({
    summary: 'Pay cycles for the cycle pickers, newest first',
  })
  cycles() {
    return this.dashboard.cycles();
  }
}
