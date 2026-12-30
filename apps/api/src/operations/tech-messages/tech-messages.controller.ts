import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { NoteDto, RejectDto, ReplyDto, TechMessagesQueryDto } from './dto/tech-message.dto';
import { TechMessagesService } from './tech-messages.service';

/** Admins and supervisors. A new home address is a personal detail: the service shows it, and its request, to admins only. */
@ApiTags('operations-tech-messages')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, ManagerGuard)
@Controller('operations/tech-messages')
export class TechMessagesController {
  constructor(private readonly service: TechMessagesService) {}

  @Get()
  @ApiOperation({ summary: 'What technicians sent from the phone: open first, and open safety calls on top' })
  list(@Query() query: TechMessagesQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.list(query, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One of them, with every answer' })
  one(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.one(id, user);
  }

  @Post(':id/reply')
  @HttpCode(200)
  @ApiOperation({ summary: 'Answer a message, a call for help or a check-in. The technician is told' })
  reply(@Param('id') id: string, @Body() dto: ReplyDto, @CurrentUser() user: AuthUser) {
    return this.service.reply(id, dto, user);
  }

  @Post(':id/done')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark a message or a call for help as done. 409 when someone else did' })
  done(@Param('id') id: string, @Body() dto: NoteDto, @CurrentUser() user: AuthUser) {
    return this.service.done(id, dto.note, user);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve a new home address (admins) or a request for location access' })
  approve(@Param('id') id: string, @Body() dto: NoteDto, @CurrentUser() user: AuthUser) {
    return this.service.decide(id, true, dto.note, user);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reject one of the two requests, with a reason' })
  reject(@Param('id') id: string, @Body() dto: RejectDto, @CurrentUser() user: AuthUser) {
    return this.service.decide(id, false, dto.reason, user);
  }
}
