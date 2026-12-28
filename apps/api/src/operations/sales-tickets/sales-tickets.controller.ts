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
import { ManagerGuard, isAdmin } from '../../auth/guards/admin.guard';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  AdjustSalesTicketRateDto,
  ReturnSalesTicketDto,
  SalesTicketListQueryDto,
  SaveSalesTicketDto,
} from './dto/sales-ticket.dto';
import { SalesTicketsService } from './sales-tickets.service';

@ApiTags('operations-sales-tickets')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('operations/sales-tickets')
export class SalesTicketsController {
  constructor(
    private readonly service: SalesTicketsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Sales ticket review queue' })
  list(@Query() query: SalesTicketListQueryDto) {
    return this.service.list(query);
  }

  @Get('correction-fields')
  @ApiOperation({ summary: 'Correction field options' })
  correctionFields() {
    return this.service.correctionFields();
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Sales ticket detail packet; company phone and billing address masked, ?reveal=1 shows them to admins only',
  })
  async one(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('reveal') reveal?: string,
  ) {
    const admin = await isAdmin(this.prisma, user.id);
    return this.service.getOne(
      id,
      admin && (reveal === '1' || reveal === 'true'),
    );
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Save sales ticket / NetSuite correction fields' })
  save(
    @Param('id') id: string,
    @Body() dto: SaveSalesTicketDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.save(id, dto, user);
  }

  @Post(':id/accept')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Accept sales ticket for billing' })
  accept(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.accept(id, user);
  }

  @Post(':id/adjust-rate')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Adjust submitted rate (hours locked)' })
  adjustRate(
    @Param('id') id: string,
    @Body() dto: AdjustSalesTicketRateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.adjustRate(id, dto, user);
  }

  @Post(':id/return-for-correction')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Return ticket to technician for correction' })
  returnForCorrection(
    @Param('id') id: string,
    @Body() dto: ReturnSalesTicketDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.returnForCorrection(id, dto, user);
  }
}
