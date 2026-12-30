import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import { BookClubDto, RemindDto, ReviewDto, WeeklyReportDto } from './accountability.dto';
import { AccountabilityService } from './accountability.service';

@ApiTags('CRM · Accountability')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/accountability')
export class AccountabilityController {
  constructor(
    private readonly service: AccountabilityService,
    private readonly prisma: PrismaService,
  ) {}

  private async reviewer(user: AuthUser) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true, email: true } });
    return actorLabel(row?.firstName, row?.lastName, row?.email ?? user.email);
  }

  @Get('overview')
  @ApiOperation({ summary: 'Each rep: daily EOD, weekly report and book club status for one work week' })
  overview(@Query('week') week?: string) {
    return this.service.overview(week);
  }

  @Get('weekly')
  weekly(@Query('q') q?: string, @Query('sort') sort?: string, @Query('attention') attention?: string) {
    return this.service.weekly({ q, sort, attention });
  }

  @Post('weekly')
  submitWeekly(@Body() dto: WeeklyReportDto, @CurrentUser() user: AuthUser) {
    return this.service.submitWeekly(dto, user.id);
  }

  @Patch('weekly/:id/review')
  @UseGuards(ManagerGuard)
  async reviewWeekly(@Param('id') id: string, @Body() dto: ReviewDto, @CurrentUser() user: AuthUser) {
    return this.service.reviewWeekly(id, dto, await this.reviewer(user));
  }

  @Get('monthly')
  monthly(@Query('q') q?: string, @Query('sort') sort?: string, @Query('attention') attention?: string) {
    return this.service.monthly({ q, sort, attention });
  }

  @Post('monthly')
  submitBook(@Body() dto: BookClubDto, @CurrentUser() user: AuthUser) {
    return this.service.submitBook(dto, user.id);
  }

  @Patch('monthly/:id/review')
  @UseGuards(ManagerGuard)
  async reviewBook(@Param('id') id: string, @Body() dto: ReviewDto, @CurrentUser() user: AuthUser) {
    return this.service.reviewBook(id, dto, await this.reviewer(user));
  }

  @Post('remind')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Email reps about missing or late reports' })
  remind(@Body() dto: RemindDto) {
    return this.service.remind(dto);
  }
}
