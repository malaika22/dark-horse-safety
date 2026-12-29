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
  bulkArchive(@Body() dto: BulkCustomerIdsDto) {
    return this.customers.bulkArchive(dto.ids);
  }

  @Post('bulk/update')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk update customer status / assigned rep' })
  bulkUpdate(@Body() dto: BulkUpdateCustomersDto) {
    return this.customers.bulkUpdate(dto.ids, {
      status: dto.status,
      assignedRepId: dto.assignedRepId,
    });
  }

  @Post()
  @ApiOperation({ summary: 'Create customer' })
  create(@Body() dto: CreateCustomerDto, @CurrentUser() user: AuthUser) {
    return this.customers.create(dto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Customer detail hub' })
  get(@Param('id') id: string) {
    return this.customers.getById(id);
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
  archive(@Param('id') id: string) {
    return this.customers.archive(id);
  }

  @Post(':id/duplicate')
  @ApiOperation({ summary: 'Duplicate customer' })
  duplicate(@Param('id') id: string) {
    return this.customers.duplicate(id);
  }

  @Post(':id/documents')
  @ApiOperation({ summary: 'Create customer document (MSA / COI / W-9 / logo)' })
  createDocument(
    @Param('id') id: string,
    @Body() dto: CreateCustomerDocumentDto,
  ) {
    return this.customers.createDocument(id, dto);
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
  ) {
    return this.customers.deleteDocument(id, documentId);
  }
}
