import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { LookupsService } from './lookups.service';

@ApiTags('crm-lookups')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/lookups')
export class LookupsController {
  constructor(private readonly lookups: LookupsService) {}

  @Get()
  @ApiOperation({
    summary: 'CRM form option lists (catalog + live DB distinct values)',
  })
  all() {
    return this.lookups.allLive();
  }

  @Get('customers')
  @ApiOperation({ summary: 'Customer autocomplete' })
  customers(@Query('q') q?: string) {
    return this.lookups.customers(q);
  }

  @Get('reps')
  @ApiOperation({ summary: 'Reps (ADMIN / SUPERVISOR users)' })
  reps() {
    return this.lookups.reps();
  }

  @Get('rep-names')
  @ApiOperation({ summary: 'Names of reps with no login (handoff v8.7), for rep filters' })
  repNames() {
    return this.lookups.repNames();
  }

  @Get('locations')
  @ApiOperation({ summary: 'Location autocomplete' })
  locations(
    @Query('q') q?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.lookups.locations(q, customerId);
  }
}
