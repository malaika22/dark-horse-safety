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
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../../safety/records/safety-input';
import {
  BulkReviewDto,
  CustomerOwnedListQueryDto,
  SaveCustomerOwnedDto,
} from './dto/customer-owned.dto';
import { CustomerOwnedService } from './customer-owned.service';

@ApiTags('fleet-customer-owned')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/customer-owned')
export class CustomerOwnedController {
  constructor(
    private readonly service: CustomerOwnedService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List customer-owned equipment' })
  list(@Query() query: CustomerOwnedListQueryDto) {
    return this.service.list(query);
  }

  @Post()
  @ApiOperation({
    summary: 'List customer-owned equipment (POST body filters)',
  })
  listPost(@Body() query: CustomerOwnedListQueryDto) {
    return this.service.list(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Customer-owned equipment KPI strip' })
  kpi() {
    return this.service.kpi();
  }

  @Post('bulk-review')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Mark customer-owned equipment reviewed (admins and supervisors; reviewer = signed-in user)',
  })
  async bulkReview(@Body() dto: BulkReviewDto, @CurrentUser() user: AuthUser) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });
    return this.service.bulkMarkReviewed(
      dto,
      actorLabel(row?.firstName, row?.lastName, row?.email ?? user.email),
    );
  }

  @Post('records')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary: 'Register customer-owned equipment (admins and supervisors)',
  })
  create(@Body() dto: SaveCustomerOwnedDto) {
    return this.service.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Customer-owned equipment detail' })
  get(@Param('id') id: string) {
    return this.service.getById(id);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary: 'Update customer-owned equipment (admins and supervisors)',
  })
  update(@Param('id') id: string, @Body() dto: SaveCustomerOwnedDto) {
    return this.service.update(id, dto);
  }

  @Post(':id/out-of-service')
  @UseGuards(ManagerGuard)
  @ApiOperation({
    summary:
      'Mark customer-owned equipment out of service (admins and supervisors)',
  })
  outOfService(@Param('id') id: string) {
    return this.service.markOutOfService(id);
  }
}
