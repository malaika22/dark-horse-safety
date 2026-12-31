import {
  Body,
  Controller,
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
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { MapNetSuiteCustomerDto } from './dto/netsuite-customer-mapping.dto';
import { NetSuiteCustomerMappingService } from './netsuite-customer-mapping.service';

@ApiTags('crm-netsuite-customer-mapping')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/netsuite-customer-mapping')
export class NetSuiteCustomerMappingController {
  constructor(private readonly service: NetSuiteCustomerMappingService) {}

  @Post('auto-match')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Auto-match unmatched customers by name' })
  autoMatch(@CurrentUser() user: AuthUser, @Query('preview') preview?: string) {
    return this.service.autoMatchByName(preview === 'true', user);
  }

  @Patch(':id/map')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Map customer to a NetSuite ID' })
  map(@Param('id') id: string, @Body() dto: MapNetSuiteCustomerDto, @CurrentUser() user: AuthUser) {
    return this.service.mapCustomer(id, dto, user);
  }

  @Post(':id/unmap')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Unmap customer from NetSuite' })
  unmap(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.unmap(id, user);
  }
}
