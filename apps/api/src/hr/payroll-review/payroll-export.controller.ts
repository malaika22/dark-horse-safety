import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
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
@ApiBearerAuth('access-token')
// Pay data and the ADP export are for admins only.
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('hr/payroll-export')
export class PayrollExportController {
  constructor(private readonly service: PayrollReviewService) {}

  @Get('kpi')
  @ApiOperation({ summary: 'ADP payroll export KPIs' })
  kpi(@Query('cycleId') cycleId?: string) {
    return this.service.kpi(cycleId);
  }

  @Get('confirm')
  @ApiOperation({ summary: 'Confirm payroll export preview' })
  confirm(@Query('cycleId') cycleId?: string) {
    return this.service.adpConfirmPreview(cycleId);
  }

  @Get('exports')
  @ApiOperation({ summary: 'The files made for ADP in a cycle, with the people in each' })
  exports(@Query('cycleId') cycleId?: string) {
    return this.service.adpExports(cycleId);
  }

  @Get('exports/:id/file')
  @ApiOperation({ summary: 'An earlier file as it was made (logged)' })
  exportFile(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.adpExportFile(id, user);
  }

  @Get('table')
  @ApiOperation({ summary: 'The export rows as a CSV (logged)' })
  tableCsv(
    @Query() query: PayrollReviewQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.adpTableCsv(query, user);
  }

  @Get()
  @ApiOperation({ summary: 'List ADP payroll export rows' })
  list(@Query() query: PayrollReviewQueryDto) {
    return this.service.list(query);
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
