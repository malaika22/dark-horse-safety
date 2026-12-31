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
import { ContactsService } from './contacts.service';
import {
  BulkContactIdsDto,
  ContactListQueryDto,
  CreateContactDto,
  SetPrimaryContactDto,
  UpdateContactDto,
} from './dto/contact.dto';

@ApiTags('crm-contacts')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Get()
  @ApiOperation({ summary: 'List contacts' })
  list(@Query() query: ContactListQueryDto) {
    return this.contacts.list(query);
  }

  @Get('filters')
  @ApiOperation({ summary: 'The figures and the filter choices of the contact list, each with the number of contacts it gives' })
  filters(@Query() query: ContactListQueryDto) {
    return this.contacts.filters(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'Export contacts CSV' })
  export(@Query() query: ExportQueryDto & ContactListQueryDto) {
    return this.contacts.exportCsv(query);
  }

  @Post('bulk/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Bulk archive contacts' })
  bulkArchive(@Body() dto: BulkContactIdsDto, @CurrentUser() user: AuthUser) {
    return this.contacts.bulkArchive(dto.ids, user);
  }

  @Post()
  @ApiOperation({ summary: 'Create contact' })
  create(@Body() dto: CreateContactDto, @CurrentUser() user: AuthUser) {
    return this.contacts.create(dto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Contact detail' })
  get(@Param('id') id: string) {
    return this.contacts.getById(id);
  }

  @Get(':id/overview')
  @ApiOperation({ summary: "The contact page's header and Overview, and how much each of its tabs holds" })
  overview(@Param('id') id: string) {
    return this.contacts.overview(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update contact' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateContactDto,
    @CurrentUser() user: AuthUser,
  ) {
    refuseUnlessManager(user, parseCrmRecordStatus(dto.status) === 'ARCHIVED');
    return this.contacts.update(id, dto, user);
  }

  @Post(':id/archive')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Archive contact' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.contacts.archive(id, user);
  }

  @Post(':id/set-primary')
  @ApiOperation({ summary: 'Set contact as primary for a customer' })
  setPrimary(@Param('id') id: string, @Body() dto: SetPrimaryContactDto, @CurrentUser() user: AuthUser) {
    return this.contacts.setPrimary(id, dto.customerId, user);
  }

  @Post(':id/unlink')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Take a contact off one customer; the contact itself stays' })
  unlink(@Param('id') id: string, @Body() dto: SetPrimaryContactDto, @CurrentUser() user: AuthUser) {
    return this.contacts.unlink(id, dto.customerId, user);
  }
}
