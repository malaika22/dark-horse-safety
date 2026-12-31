import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { CreateInvoiceDto, InvoiceDraftQueryDto, InvoiceFieldsDto, InvoiceListQueryDto, SendInvoiceDto, UndoInvoiceDto } from './dto/invoice.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('operations-invoices')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/invoices')
export class InvoicesController {
  constructor(private readonly service: InvoicesService) {}

  @Get()
  @ApiOperation({ summary: 'Invoices made in the app, newest first, with a count and total per state (?customerId, ?workOrderId, ?ticketId)' })
  list(@Query() query: InvoiceListQueryDto) {
    return this.service.list(query);
  }

  @Get('draft')
  @ApiOperation({ summary: 'What an invoice for these tickets would say, or why it cannot be made (?ticketIds=a,b)' })
  draft(@Query() query: InvoiceDraftQueryDto) {
    return this.service.draft(query.ticketIds.split(','));
  }

  @Get(':id')
  @ApiOperation({ summary: 'One invoice with the lines of its tickets' })
  detail(@Param('id') id: string) {
    return this.service.detail(id);
  }

  @Post()
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Put approved tickets of one customer on an invoice; without a needed PO only with poReason (admins and supervisors)' })
  create(@Body() dto: CreateInvoiceDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Change what is written on an invoice that was not sent yet (admins and supervisors)' })
  update(@Param('id') id: string, @Body() dto: InvoiceFieldsDto, @CurrentUser() user: AuthUser) {
    return this.service.update(id, dto, user);
  }

  @Post(':id/send')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Mark the invoice as sent: the office sent it, nothing is emailed from here (admins and supervisors)' })
  send(@Param('id') id: string, @Body() dto: SendInvoiceDto, @CurrentUser() user: AuthUser) {
    return this.service.send(id, dto, user);
  }

  @Post(':id/undo')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Undo an invoice with a reason; its tickets can be invoiced again (admins and supervisors)' })
  undo(@Param('id') id: string, @Body() dto: UndoInvoiceDto, @CurrentUser() user: AuthUser) {
    return this.service.undo(id, dto.reason, user);
  }
}
