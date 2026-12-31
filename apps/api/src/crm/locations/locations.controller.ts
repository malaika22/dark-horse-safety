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
import { ManagerGuard, refuseUnlessManager } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { ExportQueryDto } from '../../common/dto/list-query.dto';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import {
  BulkLocationIdsDto,
  CreateLocationDto,
  LocationListQueryDto,
  UpdateLocationDto,
} from './dto/location.dto';
import { LocationsService } from './locations.service';

@ApiTags('crm-locations')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @ApiOperation({ summary: 'List locations' })
  list(@Query() query: LocationListQueryDto) {
    return this.locations.list(query);
  }

  @Get('filters')
  @ApiOperation({ summary: 'The figures and the filter choices of the site list, each with the number of sites it gives' })
  filters(@Query() query: LocationListQueryDto) {
    return this.locations.filters(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'Export locations CSV' })
  export(@Query() query: ExportQueryDto & LocationListQueryDto) {
    return this.locations.exportCsv(query);
  }

  @Get('map-pins')
  @ApiOperation({ summary: 'Map pins for locations' })
  mapPins(@Query() query: LocationListQueryDto) {
    return this.locations.mapPins(query);
  }

  @Post('bulk/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk archive locations' })
  bulkArchive(@Body() dto: BulkLocationIdsDto, @CurrentUser() user: AuthUser) {
    return this.locations.bulkArchive(dto.ids, user);
  }

  @Post()
  @ApiOperation({ summary: 'Create location' })
  create(@Body() dto: CreateLocationDto, @CurrentUser() user: AuthUser) {
    return this.locations.create(dto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Location detail' })
  get(@Param('id') id: string) {
    return this.locations.getById(id);
  }

  @Get(':id/overview')
  @ApiOperation({ summary: "The site page's header and Overview, and how much each of its tabs holds" })
  overview(@Param('id') id: string) {
    return this.locations.overview(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update location' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateLocationDto,
    @CurrentUser() user: AuthUser,
  ) {
    refuseUnlessManager(user, parseCrmRecordStatus(dto.status) === 'ARCHIVED');
    return this.locations.update(id, dto, user);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Archive location' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.locations.archive(id, user);
  }
}
