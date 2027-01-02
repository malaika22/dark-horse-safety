import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards, UsePipes } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../auth/guards/admin.guard';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../common/decorators/current-user.decorator';
import { ApproveFormDto, ReturnFormDto } from './dto/form-review.dto';
import { SafetyInputPipe } from '../safety/records/safety-input.pipe';
import { FormReviewService } from './form-review.service';
import { FormsService } from './forms.service';

@ApiTags('forms')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@UsePipes(SafetyInputPipe)
@Controller('forms')
export class FormsController {
  constructor(
    private readonly service: FormsService,
    private readonly reviews: FormReviewService,
  ) {}

  @Get()
  @ApiOperation({ summary: "The JSAs and permits of a customer or a site, newest first, paged" })
  list(@Query() query: { customerId?: string; locationId?: string; q?: string; page?: string; pageSize?: string }) {
    return this.service.list(query);
  }

  @Get('find')
  @ApiOperation({ summary: 'The filed forms with this number or code, or the newest one of a form: where old addresses lead' })
  find(@Query() query: { number?: string; form?: string }) {
    return this.service.find(query);
  }

  @Get('problems')
  @ApiOperation({ summary: "What is wrong on a job's forms, by form id; forms without a problem are left out" })
  problems(@Query('workOrderId') workOrderId: string) {
    if (typeof workOrderId !== 'string' || !workOrderId) throw new BadRequestException('workOrderId is required');
    return this.service.problemsOfJob(workOrderId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One filed form as it was filled in: its sections, questions in order, answers, pictures and signatures. `round` gives an earlier round of a form filed in the app' })
  one(@Param('id') id: string, @CurrentUser() user: AuthUser, @Query('round') round?: string) {
    return this.service.one(id, round, user.id);
  }

  @UseGuards(ManagerGuard)
  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve a form filed in the app. 409 when someone else decided first, when it was sent again since, or for a client form' })
  approve(@Param('id') id: string, @Body() dto: ApproveFormDto, @CurrentUser() user: AuthUser) {
    return this.reviews.approve(id, user, dto.expectedState, dto.round, dto.note);
  }

  @UseGuards(ManagerGuard)
  @Post(':id/return')
  @HttpCode(200)
  @ApiOperation({ summary: 'Return a form filed in the app to the technician, with a reason. It counts as not filed until it is sent again' })
  returnForm(@Param('id') id: string, @Body() dto: ReturnFormDto, @CurrentUser() user: AuthUser) {
    return this.reviews.returnToTechnician(id, user, dto.reason, dto.round, dto.sections);
  }
}
