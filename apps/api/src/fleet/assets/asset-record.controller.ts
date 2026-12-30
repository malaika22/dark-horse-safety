import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ListQueryDto } from '../../common/dto/list-query.dto';
import { AssetRecordService } from './asset-record.service';

class AssetInspectionsQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(['PASS', 'PASS_WITH_FINDINGS', 'FAILED', 'NOT_DONE'])
  result?: string;
}

/** The asset page: header and Overview in one read, then one read per tab. Dashboard only; the phone app uses `GET fleet/assets/:code`. */
@ApiTags('fleet-assets')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/assets/:code')
export class AssetRecordController {
  constructor(private readonly records: AssetRecordService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Asset page: header, reasons it is not ready, readiness checklist, last five events, tab counts' })
  overview(@Param('code') code: string) {
    return this.records.overview(code);
  }

  @Get('neighbors')
  @ApiOperation({ summary: 'Previous and next asset in the list order' })
  neighbors(@Param('code') code: string) {
    return this.records.neighbors(code);
  }

  @Get('inspections')
  @ApiOperation({ summary: 'Every inspection of the asset, newest first (paged)' })
  inspections(@Param('code') code: string, @Query() query: AssetInspectionsQueryDto) {
    return this.records.inspections(code, query);
  }

  @Get('calibrations')
  @ApiOperation({ summary: 'The current calibration and every one on file (paged)' })
  calibrations(@Param('code') code: string, @Query() query: ListQueryDto) {
    return this.records.calibrations(code, query);
  }

  @Get('repairs')
  @ApiOperation({ summary: 'Repair requests and vehicle maintenance reports' })
  repairs(@Param('code') code: string) {
    return this.records.repairs(code);
  }

  @Get('moves')
  @ApiOperation({ summary: 'Moves made in the app and moves seen on the client forms (paged)' })
  moves(@Param('code') code: string, @Query() query: ListQueryDto) {
    return this.records.moves(code, query);
  }

  @Get('rentals')
  @ApiOperation({ summary: 'Rental check-out and check-in form lines (paged)' })
  rentals(@Param('code') code: string, @Query() query: ListQueryDto) {
    return this.records.rentals(code, query);
  }

  @Get('jobs')
  @ApiOperation({ summary: 'Work orders that used the asset, newest first (paged, searchable)' })
  jobs(@Param('code') code: string, @Query() query: ListQueryDto) {
    return this.records.jobs(code, query);
  }

  @Get('photos')
  @ApiOperation({ summary: 'Other pictures on the forms that name the asset; its own are in the overview (paged)' })
  photos(@Param('code') code: string, @Query() query: ListQueryDto) {
    return this.records.photos(code, query);
  }
}
