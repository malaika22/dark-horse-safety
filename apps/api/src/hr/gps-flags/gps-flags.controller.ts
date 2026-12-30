import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { GpsFlagDecisionDto } from './dto/gps-flags.dto';
import { GpsFlagsService } from './gps-flags.service';

@ApiTags('hr-gps-flags')
@ApiBearerAuth('access-token')
// The whole page is the review of where people clocked in: admins and supervisors only, as Time Entries is.
@UseGuards(JwtAuthGuard, ManagerGuard)
@Controller('hr/gps-flags')
export class GpsFlagsController {
  constructor(private readonly service: GpsFlagsService) {}

  @Get()
  @ApiOperation({ summary: 'GPS flag review overview' })
  overview() {
    return this.service.overview();
  }

  @Get(':id')
  @ApiOperation({ summary: 'GPS flag detail' })
  getOne(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Post(':id/decision')
  @ApiOperation({ summary: 'Accept, reject, or request more info' })
  decide(
    @Param('id') id: string,
    @Body() dto: GpsFlagDecisionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.decide(id, dto, user.id);
  }
}
