import {
  Body,
  CallHandler,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  NestInterceptor,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { from, map, switchMap } from 'rxjs';
import { AdminGuard, ManagerGuard, isAdmin } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AddTimeEditNoteDto,
  AdminOverrideTimeEditDto,
  ClarifyTimeEditRequestDto,
  RejectTimeEditRequestDto,
  SaveTimeEditAdminNoteDto,
  TimeEditRequestQueryDto,
} from './dto/time-edit-request.dto';
import { TimeEditRequestsService, hideDollarDelta } from './time-edit-requests.service';

/** The request's dollar delta is pay data: only admins get it back, masked until they reveal it. */
@Injectable()
class HideDollarDeltaInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<{ user?: { id: string } }>();
    return from(isAdmin(this.prisma, request.user?.id)).pipe(
      switchMap((admin) => next.handle().pipe(map((result: unknown) => (admin ? result : hideDollarDelta(result))))),
    );
  }
}

@ApiTags('hr-time-edit-requests')
@ApiBearerAuth()
// Approving crew time is for admins and supervisors; the locked-cycle override is admin-only (below).
@UseGuards(JwtAuthGuard, ManagerGuard)
@UseInterceptors(HideDollarDeltaInterceptor)
@Controller('hr/time-edit-requests')
export class TimeEditRequestsController {
  constructor(private readonly service: TimeEditRequestsService) {}

  @Get('kpi')
  @ApiOperation({ summary: 'Time edit request KPIs' })
  kpi() {
    return this.service.kpi();
  }

  @Get('export')
  @ApiOperation({ summary: 'Export time edit request log as CSV' })
  exportLog() {
    return this.service.exportLog();
  }

  @Get()
  @ApiOperation({ summary: 'List time edit requests' })
  list(@Query() query: TimeEditRequestQueryDto) {
    return this.service.list(query);
  }

  @Post('add-note')
  @ApiOperation({ summary: 'Add a note to a request' })
  addNote(@Body() dto: AddTimeEditNoteDto) {
    return this.service.addNote(dto);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Time edit request detail; its pay effect is masked, ?reveal=1 shows it to admins only',
  })
  getOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('reveal') reveal?: string,
  ) {
    return this.service.getOne(id, reveal === '1' || reveal === 'true', user);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve time edit request' })
  approve(
    @Param('id') id: string,
    @Body() dto: AdminOverrideTimeEditDto,
  ) {
    return this.service.approve(id, dto?.adminNote);
  }

  @Post(':id/admin-override')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Confirm locked-cycle admin override' })
  adminOverride(
    @Param('id') id: string,
    @Body() dto: AdminOverrideTimeEditDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.adminOverride(id, dto, user.id);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject time edit request' })
  reject(@Param('id') id: string, @Body() dto: RejectTimeEditRequestDto) {
    return this.service.reject(id, dto);
  }

  @Post(':id/clarify')
  @ApiOperation({ summary: 'Ask for clarification' })
  clarify(@Param('id') id: string, @Body() dto: ClarifyTimeEditRequestDto) {
    return this.service.clarify(id, dto);
  }

  @Post(':id/admin-note')
  @ApiOperation({ summary: 'Save admin note on request' })
  saveAdminNote(
    @Param('id') id: string,
    @Body() dto: SaveTimeEditAdminNoteDto,
  ) {
    return this.service.saveAdminNote(id, dto);
  }
}
