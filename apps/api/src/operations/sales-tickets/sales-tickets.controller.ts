import {
  Body,
  Controller,
  Delete,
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
  ReturnSalesTicketDto,
  SalesTicketListQueryDto,
  SalesTicketOfficeLineDto,
  SaveSalesTicketDto,
} from './dto/sales-ticket.dto';
import { SalesTicketsService } from './sales-tickets.service';

@ApiTags('operations-sales-tickets')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/sales-tickets')
export class SalesTicketsController {
  constructor(private readonly service: SalesTicketsService) {}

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
  @ApiOperation({ summary: 'One sales ticket with its lines, contacts and pictures' })
  one(@Param('id') id: string) {
    return this.service.getOne(id);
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

  @Post(':id/office-lines')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: "Put a correction or discount of the office on a ticket that is not approved yet; the technician's lines stay" })
  addOfficeLine(
    @Param('id') id: string,
    @Body() dto: SalesTicketOfficeLineDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.addOfficeLine(id, dto, user);
  }

  @Delete(':id/office-lines/:lineId')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: "Take an office line off again, before the ticket is approved" })
  removeOfficeLine(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.removeOfficeLine(id, lineId, user);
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
