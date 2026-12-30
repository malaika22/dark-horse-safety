import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { ApproveFormRequestDto, AskFormRequestDto, DenyFormRequestDto } from './dto/form-request.dto';
import { FormRequestsService } from './form-requests.service';

/** Requests for an extra form, from the phone. The list of them is Operations → Review (review.service). Reading: the office; deciding: admins and supervisors. */
@ApiTags('operations-form-requests')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/additional-form-requests')
export class FormRequestsController {
  constructor(private readonly service: FormRequestsService) {}

  @Get(':id')
  @ApiOperation({ summary: 'One request for an extra form, by id or code' })
  one(@Param('id') id: string) {
    return this.service.one(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Add a published form to the job. The technician is told' })
  approve(@Param('id') id: string, @Body() dto: ApproveFormRequestDto, @CurrentUser() user: AuthUser) {
    return this.service.approve(id, dto, user);
  }

  @Post(':id/deny')
  @HttpCode(200)
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Refuse it, with a reason. The technician is told' })
  deny(@Param('id') id: string, @Body() dto: DenyFormRequestDto, @CurrentUser() user: AuthUser) {
    return this.service.deny(id, dto.reason, user);
  }

  @Post(':id/more-info')
  @HttpCode(200)
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Ask the technician a question first' })
  ask(@Param('id') id: string, @Body() dto: AskFormRequestDto, @CurrentUser() user: AuthUser) {
    return this.service.ask(id, dto.message, user);
  }
}
