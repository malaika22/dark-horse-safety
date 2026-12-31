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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { ExportQueryDto } from '../../common/dto/list-query.dto';
import { CustomersService } from './customers.service';
import {
  BulkCustomerIdsDto,
  BulkUpdateCustomersDto,
  CreateCustomerDocumentDto,
  CreateCustomerDto,
  CustomerListQueryDto,
  CustomerTicketsQueryDto,
  UpdateCustomerDocumentDto,
  UpdateCustomerDto,
} from './dto/customer.dto';

@ApiTags('crm-customers')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @ApiOperation({ summary: 'List customers (search, filter, sort, paginate)' })
  list(@Query() query: CustomerListQueryDto) {
    return this.customers.list(query);
  }

  @Get('kpi')
  @ApiOperation({ summary: 'Customer list KPI strip' })
  kpi() {
    return this.customers.kpi();
  }

  @Get('export')
  @ApiOperation({ summary: 'Export customers CSV (view filters or selected ids)' })
  export(@Query() query: ExportQueryDto & CustomerListQueryDto) {
    return this.customers.exportCsv(query);
  }

  @Post('bulk/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk archive customers' })
  bulkArchive(@Body() dto: BulkCustomerIdsDto, @CurrentUser() user: AuthUser) {
    return this.customers.bulkArchive(dto.ids, user);
  }

  @Post('bulk/update')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk update customer status / assigned rep' })
  bulkUpdate(@Body() dto: BulkUpdateCustomersDto, @CurrentUser() user: AuthUser) {
    return this.customers.bulkUpdate(dto.ids, {
      status: dto.status,
      assignedRepId: dto.assignedRepId,
    }, user);
  }

  @Post()
  @ApiOperation({ summary: 'Create customer' })
  create(@Body() dto: CreateCustomerDto, @CurrentUser() user: AuthUser) {
    return this.customers.create(dto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Customer record with its contacts and documents' })
  get(@Param('id') id: string) {
    return this.customers.getById(id);
  }

  @Get(':id/overview')
  @ApiOperation({
    summary: 'Customer page: header, overview, billed by year, balance on file, tab counts',
  })
  overview(@Param('id') id: string) {
    return this.customers.overview(id);
  }

  @Get(':id/tickets')
  @ApiOperation({ summary: 'Every sales ticket of a customer with its lines (paged, by job year)' })
  tickets(@Param('id') id: string, @Query() query: CustomerTicketsQueryDto) {
    return this.customers.tickets(id, query);
  }

  @Get(':id/rules')
  @ApiOperation({ summary: 'Prices, form rules, clock-in rules and requirements of a customer' })
  rules(@Param('id') id: string) {
    return this.customers.rules(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update customer' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCustomerDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.customers.update(id, dto, user);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Archive customer' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.customers.archive(id, user);
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Duplicate customer' })
  duplicate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.customers.duplicate(id, user);
  }

  @Post(':id/documents')
  @ApiOperation({ summary: 'Create customer document (MSA / COI / W-9 / logo)' })
  createDocument(
    @Param('id') id: string,
    @Body() dto: CreateCustomerDocumentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.customers.createDocument(id, dto, user);
  }

  @Patch(':id/documents/:documentId')
  @ApiOperation({ summary: 'Update customer document (name, url, expiry)' })
  updateDocument(
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Body() dto: UpdateCustomerDocumentDto,
  ) {
    return this.customers.updateDocument(id, documentId, dto);
  }

  @Delete(':id/documents/:documentId')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Delete customer document' })
  deleteDocument(
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.customers.deleteDocument(id, documentId, user);
  }
}
