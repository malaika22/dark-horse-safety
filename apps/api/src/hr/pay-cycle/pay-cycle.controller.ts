import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { AdminGuard } from '../../auth/guards/admin.guard';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { UnlockCycleDto } from '../payroll-review/dto/payroll-review.dto';
import {
  AddHolidayDto,
  AddPayCycleNoteDto,
  UpdateCadenceDto,
  UpdateHolidayDto,
  UpdateOvertimeRulesDto,
  UpdatePtoRulesDto,
} from './dto/pay-cycle.dto';
import { PayCycleService } from './pay-cycle.service';

@ApiTags('hr-pay-cycle')
@ApiBearerAuth('access-token')
// Cycle pay totals and the pay rules are for admins only, like Payroll Review.
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('hr/pay-cycle')
export class PayCycleController {
  constructor(private readonly service: PayCycleService) {}

  @Get()
  @ApiOperation({ summary: 'Pay cycle settings overview' })
  overview(@Query('year') year?: string) {
    const y = year ? Number(year) : undefined;
    return this.service.getOverview(
      y && Number.isInteger(y) && y > 2000 && y < 2100 ? y : undefined,
    );
  }

  @Patch('settings/overtime')
  @ApiOperation({ summary: 'Update time & overtime rules' })
  updateOvertime(@Body() dto: UpdateOvertimeRulesDto) {
    return this.service.updateOvertime(dto);
  }

  @Patch('settings/pto')
  @ApiOperation({ summary: 'Update PTO / sick rules' })
  updatePto(@Body() dto: UpdatePtoRulesDto) {
    return this.service.updatePto(dto);
  }

  @Patch('settings/cadence')
  @ApiOperation({ summary: 'Update cycle cadence & approval' })
  updateCadence(@Body() dto: UpdateCadenceDto) {
    return this.service.updateCadence(dto);
  }

  @Post('holidays')
  @ApiOperation({ summary: 'Add an observed holiday' })
  addHoliday(@Body() dto: AddHolidayDto) {
    return this.service.addHoliday(dto);
  }

  @Patch('holidays/:id')
  @ApiOperation({ summary: 'Update an observed holiday' })
  updateHoliday(@Param('id') id: string, @Body() dto: UpdateHolidayDto) {
    return this.service.updateHoliday(id, dto);
  }

  @Post('notes')
  @ApiOperation({ summary: 'Append a pay cycle settings note' })
  addNote(@Body() dto: AddPayCycleNoteDto) {
    return this.service.addNote(dto);
  }

  @Post(':id/close')
  @ApiOperation({ summary: 'Lock a pay cycle and its approved app time' })
  close(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.closeCycle(id, user);
  }

  @Post(':id/reopen')
  @ApiOperation({ summary: 'Unlock a locked pay cycle' })
  reopen(
    @Param('id') id: string,
    @Body() dto: UnlockCycleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.reopenCycle(id, dto.reason, user);
  }
}
