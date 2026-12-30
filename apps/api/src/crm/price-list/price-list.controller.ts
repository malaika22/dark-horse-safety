import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { CreatePriceListItemDto, PriceListExportDto, PriceListQueryDto, UpdatePriceListItemDto } from './dto/price-list.dto';
import { PriceListService } from './price-list.service';

@ApiTags('crm-price-list')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/price-list')
export class PriceListController {
  constructor(private readonly priceList: PriceListService) {}

  @Get()
  @ApiOperation({ summary: "Every item with its list price, NetSuite's price and how many customers have their own" })
  list(@Query() query: PriceListQueryDto) {
    return this.priceList.list(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'The filtered price list as CSV, Excel or PDF' })
  export(@Query() query: PriceListExportDto) {
    return this.priceList.export(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One item: everything stored about it, and its customer prices' })
  get(@Param('id') id: string) {
    return this.priceList.get(id);
  }

  @Post()
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Add an item' })
  create(@Body() dto: CreatePriceListItemDto, @CurrentUser() user: AuthUser) {
    return this.priceList.create(dto, user);
  }

  @Post('auto-match')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Give items without a NetSuite ID the one NetSuite item of the same name; ?preview=true only counts' })
  autoMatch(@Query('preview') preview: string | undefined, @CurrentUser() user: AuthUser) {
    return this.priceList.autoMatch(preview === 'true', user);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Change an item, in both tables at once' })
  update(@Param('id') id: string, @Body() dto: UpdatePriceListItemDto, @CurrentUser() user: AuthUser) {
    return this.priceList.update(id, dto, user);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Take an item added in the app off the list (it stays in the database)' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.priceList.archive(id, user);
  }
}
