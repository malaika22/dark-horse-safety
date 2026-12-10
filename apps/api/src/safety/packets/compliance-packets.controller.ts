import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CompliancePacketsService } from './compliance-packets.service';

@ApiTags('safety-compliance-packets')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('safety/compliance-packets')
export class CompliancePacketsController {
  constructor(private readonly service: CompliancePacketsService) {}

  @Get()
  @ApiOperation({ summary: 'Customer compliance packets with KPI counts' })
  list(@Query('q') q?: string, @Query('status') status?: string) {
    return this.service.list(q, status);
  }

  @Post(':id/generate')
  @ApiOperation({ summary: 'Generate (or regenerate) a packet' })
  generate(@Param('id') id: string) {
    return this.service.generate(id);
  }

  @Post(':id/mark-sent')
  @ApiOperation({ summary: 'Record that a generated packet was sent to the customer' })
  markSent(@Param('id') id: string) {
    return this.service.markSent(id);
  }
}
