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
import { ManagerGuard } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  CreateRecurringSeriesDto,
  MakeNextWorkOrderDto,
  RecurringSeriesListQueryDto,
  SeriesReasonDto,
  UpdateRecurringSeriesDto,
} from './dto/recurring-series.dto';
import { RecurringSeriesService } from './recurring-series.service';

@ApiTags('operations-recurring-series')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/recurring-series')
export class RecurringSeriesController {
  constructor(private readonly service: RecurringSeriesService) {}

  @Get()
  @ApiOperation({ summary: 'List recurring series, the next planned first' })
  list(@Query() query: RecurringSeriesListQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A recurring series and the work orders it made' })
  one(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Post()
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Make a work order and the series it starts' })
  create(@Body() dto: CreateRecurringSeriesDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Change a series, for the work orders to come' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateRecurringSeriesDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.update(id, dto, user);
  }

  @Post(':id/make-next')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Make the work order of the next planned day' })
  makeNext(
    @Param('id') id: string,
    @Body() dto: MakeNextWorkOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.makeNext(id, dto, user);
  }

  @Post(':id/pause')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Pause a series (requires reason)' })
  pause(
    @Param('id') id: string,
    @Body() dto: SeriesReasonDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.move(id, 'PAUSE', user, dto.reason);
  }

  @Post(':id/resume')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Resume a paused series' })
  resume(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.move(id, 'RESUME', user);
  }

  @Post(':id/cancel')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'End a series for good (requires reason)' })
  cancel(
    @Param('id') id: string,
    @Body() dto: SeriesReasonDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.move(id, 'END', user, dto.reason);
  }
}
