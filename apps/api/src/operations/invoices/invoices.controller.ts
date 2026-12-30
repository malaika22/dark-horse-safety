import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { SaveInvoiceDto, SendInvoiceDto } from './dto/invoice.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('operations-invoices')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/invoices')
export class InvoicesController {
  constructor(private readonly service: InvoicesService) {}

  @Get(':id/preview')
  @ApiOperation({ summary: 'Invoice preview packet from sales ticket' })
  preview(@Param('id') id: string) {
    return this.service.preview(id);
  }

  @UseGuards(ManagerGuard)
  @Patch(':id')
  @ApiOperation({ summary: 'Save invoice notes / NetSuite ref' })
  save(@Param('id') id: string, @Body() dto: SaveInvoiceDto) {
    return this.service.save(id, dto);
  }

  @UseGuards(ManagerGuard)
  @Post(':id/send')
  @ApiOperation({ summary: 'Mark the invoice as sent by the user (no email or NetSuite send)' })
  send(@Param('id') id: string, @Body() dto: SendInvoiceDto) {
    return this.service.send(id, dto);
  }
}
