import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from './decorators/current-user.decorator';
import { ListQueryDto } from './dto/list-query.dto';
import { RecordEventsService } from './services/record-events.service';

@ApiTags('history')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('history')
export class RecordEventsController {
  constructor(private readonly events: RecordEventsService) {}

  @Get(':type/:id')
  @ApiOperation({
    summary: 'Who changed one record, when and why; newest first',
  })
  list(
    @Param('type') type: string,
    @Param('id') id: string,
    @Query() query: ListQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.events.list(type, id, user, query);
  }
}
