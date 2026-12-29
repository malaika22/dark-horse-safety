import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { AdminGuard } from '../../auth/guards/admin.guard';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { PayrollReviewQueryDto } from './dto/payroll-review.dto';
import { PayrollReviewService } from './payroll-review.service';

@ApiTags('hr-payroll-export')
@ApiBearerAuth()
// Pay data and the ADP export are for admins only.
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('hr/payroll-export')
export class PayrollExportController {
  constructor(private readonly service: PayrollReviewService) {}

  @Get('kpi')
  @ApiOperation({ summary: 'ADP payroll export KPIs' })
  kpi(
    @CurrentUser() user: AuthUser,
    @Query('cycleId') cycleId?: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.service.adpExportKpi(
      cycleId,
      reveal === '1' || reveal === 'true',
      user,
    );
  }

  @Get('confirm')
  @ApiOperation({ summary: 'Confirm payroll export preview' })
  confirm(
    @CurrentUser() user: AuthUser,
    @Query('cycleId') cycleId?: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.service.adpConfirmPreview(
      cycleId,
      reveal === '1' || reveal === 'true',
      user,
    );
  }

  @Get()
  @ApiOperation({ summary: 'List ADP payroll export rows' })
  list(@Query() query: PayrollReviewQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.adpExportList(query, user);
  }

  @Post('export')
  @ApiOperation({
    summary: 'Build the ADP export file (download; nothing is uploaded)',
  })
  exportNow(
    @Query('cycleId') cycleId: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.adpExportNow(cycleId, user);
  }
}
