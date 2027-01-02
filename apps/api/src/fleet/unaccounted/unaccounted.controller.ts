import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ListQueryDto } from '../../common/dto/list-query.dto';
import { IsOptionalDay } from '../../common/validators/day.decorator';
import { UnaccountedService } from './unaccounted.service';

export class UnaccountedListQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn([
    'ALL',
    'UNCONFIRMED',
    'OPEN',
    'CHARGE_PENDING',
    'WRITTEN_OFF',
    'RECOVERED',
  ])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  truck?: string;

  /** Who saw it last. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  person?: string;

  @IsOptionalDay()
  from?: string;

  @IsOptionalDay()
  to?: string;

  @IsOptional()
  @IsIn(['oldest', 'newest', 'truck'])
  declare sort?: string;
}

class WriteOffDto {
  @IsString()
  @MaxLength(400)
  reason!: string;
}

class ReportMissingDto {
  /** Taken from the client asset register when blank. */
  @IsOptional()
  @IsString()
  @MaxLength(160)
  assetLabel?: string;

  @IsString()
  @MaxLength(40)
  assetCode!: string;

  /** Left out when nobody knows it: shown as "—", never saved as $0. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  replacementValue?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastTruck?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastHolder?: string;
}

class ExtendWindowDto {
  @IsNumber()
  @Min(1)
  @Max(3650)
  days!: number;
}

class ChargeTechnicianDto {
  @IsIn(['BONUS', 'PAY'])
  method!: 'BONUS' | 'PAY';

  @IsString()
  @MaxLength(500)
  reason!: string;

  @IsBoolean()
  notify!: boolean;

  /** The employee's id or code, picked in the dialog. */
  @IsString()
  @MaxLength(80)
  employeeId!: string;
}

@ApiTags('fleet-unaccounted')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/unaccounted')
export class UnaccountedController {
  constructor(private readonly service: UnaccountedService) {}

  @Get()
  @ApiOperation({ summary: 'List unaccounted equipment' })
  list(@Query() query: UnaccountedListQueryDto) {
    return this.service.list(query);
  }

  @Post('report')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Report a missing asset' })
  report(@Body() dto: ReportMissingDto) {
    return this.service.report(dto);
  }

  @Post(':id/extend')
  @UseGuards(ManagerGuard)
  extend(@Param('id') id: string, @Body() dto: ExtendWindowDto) {
    return this.service.extend(id, dto.days);
  }

  @Post(':id/recover')
  @UseGuards(ManagerGuard)
  recover(@Param('id') id: string) {
    return this.service.recover(id);
  }

  @Post(':id/write-off')
  @UseGuards(ManagerGuard)
  writeOff(@Param('id') id: string, @Body() dto: WriteOffDto) {
    return this.service.writeOff(id, dto.reason);
  }

  @Post(':id/charge')
  @UseGuards(ManagerGuard)
  charge(@Param('id') id: string, @Body() dto: ChargeTechnicianDto) {
    return this.service.charge(id, dto);
  }
}
