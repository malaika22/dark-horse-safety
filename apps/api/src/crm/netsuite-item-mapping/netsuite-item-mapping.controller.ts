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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  BulkNetSuiteItemIdsDto,
  MapNetSuiteItemDto,
  NetSuiteItemMappingQueryDto,
  UpdateNetSuiteItemAutoSyncDto,
} from './dto/netsuite-item-mapping.dto';
import { NetSuiteItemMappingService } from './netsuite-item-mapping.service';

@ApiTags('crm-netsuite-item-mapping')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/netsuite-item-mapping')
export class NetSuiteItemMappingController {
  constructor(private readonly service: NetSuiteItemMappingService) {}

  @Get('kpi')
  @ApiOperation({ summary: 'NetSuite item mapping KPIs' })
  kpi() {
    return this.service.kpi();
  }

  @Get()
  @ApiOperation({ summary: 'List NetSuite item mappings' })
  list(@Query() query: NetSuiteItemMappingQueryDto) {
    return this.service.list(query);
  }

  @Post('sync')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Sync mapped items to NetSuite now' })
  sync(@Body() body?: BulkNetSuiteItemIdsDto) {
    return this.service.syncNow(body?.ids);
  }

  @Post('auto-match')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Auto-match unmatched items by name' })
  autoMatch(@Query('preview') preview?: string) {
    return this.service.autoMatchByName(preview === 'true');
  }

  @Patch(':id/map')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Map item to a NetSuite Item ID' })
  map(@Param('id') id: string, @Body() dto: MapNetSuiteItemDto) {
    return this.service.mapItem(id, dto);
  }

  @Post(':id/create')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create item in NetSuite and map it' })
  create(@Param('id') id: string) {
    return this.service.createInNetSuite(id);
  }

  @Post(':id/unmap')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Unmap item from NetSuite' })
  unmap(@Param('id') id: string) {
    return this.service.unmap(id);
  }

  @Patch(':id/auto-sync')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Toggle auto-sync for an item' })
  autoSync(
    @Param('id') id: string,
    @Body() dto: UpdateNetSuiteItemAutoSyncDto,
  ) {
    return this.service.setAutoSync(id, dto);
  }
}
