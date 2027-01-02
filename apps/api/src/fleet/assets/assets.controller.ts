import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { ListQueryDto } from '../../common/dto/list-query.dto';
import { IsOptionalDay } from '../../common/validators/day.decorator';
import { ASSET_SORTS } from './asset-list';
import { AssetsService } from './assets.service';

class AssetListQueryDto extends ListQueryDto {
  @IsOptional() @IsString() @MaxLength(40) status?: string;
  @IsOptional() @IsString() @MaxLength(40) issue?: string;
  @IsOptional() @IsString() @MaxLength(120) type?: string;
  @IsOptional() @IsString() @MaxLength(120) truck?: string;
  @IsOptional() @IsString() @MaxLength(40) condition?: string;
  @IsOptional() @IsIn(ASSET_SORTS) declare sort?: string;
}

class SaveAssetDto {
  @IsOptional() @IsString() @MaxLength(40) kind?: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsString() @MaxLength(80) serial?: string;
  @IsOptional() @IsString() @MaxLength(80) manufacturer?: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsString() @MaxLength(80) home?: string;
  @IsOptional() @IsString() @MaxLength(80) technician?: string;
  @IsOptional() @IsString() @MaxLength(40) status?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000_000) replacementValue?: number | null;
  @IsOptionalDay() purchaseDate?: string;
  @IsOptional() @IsString() @MaxLength(80) purchaseOrder?: string;
  @IsOptional() @IsString() @MaxLength(120) vendor?: string;
  @IsOptionalDay() warrantyExpires?: string;
  @IsOptional() @IsString() @MaxLength(80) rentalAgreement?: string;
  @IsOptional() @IsString() @MaxLength(120) rentalVendor?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000_000) dailyRate?: number | null;
  @IsOptionalDay() rentalStart?: string;
  @IsOptionalDay() contractedReturn?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000_000) quantity?: number | null;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000_000) minimum?: number | null;
  @IsOptional() @IsString() @MaxLength(40) unit?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000_000) unitCost?: number | null;
  @IsOptional() @IsString() @MaxLength(120) preferredVendor?: string;
  @IsOptional() @IsString() @MaxLength(80) lastPurchaseOrder?: string;
  @IsOptional() @IsString() @MaxLength(40) condition?: string;
  @IsOptional() @IsString() @MaxLength(40) sizeClass?: string;
  @IsOptional() @IsString() @MaxLength(120) agent?: string;
  @IsOptional() @IsArray() clocks?: Array<Record<string, string>>;
  @IsOptional() @IsString() photoUrl?: string;
  @IsOptional() @IsArray() documents?: Array<Record<string, string>>;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsString() @MaxLength(80) checkedOutTo?: string;
  @IsOptional() @IsString() @MaxLength(40) assetCode?: string;
  @IsOptional() @IsString() @MaxLength(8) calibrationRequired?: string;
  @IsOptionalDay() calibrationDate?: string;
  @IsOptional() @IsString() @MaxLength(40) calibrationInterval?: string;
  @IsOptionalDay() nextCalibrationDue?: string;
  @IsOptionalDay() bumpTestDate?: string;
  @IsOptional() @IsString() @MaxLength(20) bumpResult?: string;
  @IsOptional() @IsArray() sensors?: Array<Record<string, string>>;
  @IsOptional() @IsString() @MaxLength(40) cylinderSize?: string;
  @IsOptional() @IsString() @MaxLength(80) cylinderMaterial?: string;
}

class BulkAssetDto {
  @IsArray()
  @IsString({ each: true })
  codes!: string[];

  @IsIn(['MOVE', 'ASSIGN', 'OUT_OF_SERVICE'])
  action!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  to?: string;

  /** Required for OUT_OF_SERVICE; kept in the asset's notes. */
  @IsOptional()
  @IsString()
  @MaxLength(400)
  reason?: string;
}

class CheckoutAssetDto {
  @IsString()
  @MaxLength(80)
  technician!: string;

  @IsOptionalDay()
  due?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string;
}

class AssetNoteDto {
  @IsString()
  @MaxLength(500)
  text!: string;
}

class MoveAssetDto {
  @IsString() @MaxLength(80) to!: string;
  @IsString() @MaxLength(80) reason!: string;
  @IsOptional() @IsString() @MaxLength(80) newParentTruck?: string;
  @IsOptional() @IsString() @MaxLength(80) checkedOutTo?: string;
  @IsOptional() @IsString() @MaxLength(80) movedBy?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

class UndoMoveDto {
  @IsString() @MaxLength(80) from!: string;
  @IsString() @MaxLength(80) to!: string;
}

@ApiTags('fleet-assets')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/assets')
export class AssetsController {
  constructor(private readonly service: AssetsService) {}

  @Get()
  @ApiOperation({ summary: 'Asset register built from inspections, calibrations, repairs, and missing items' })
  list() {
    return this.service.list();
  }

  @Get('list')
  @ApiOperation({ summary: 'One page of the Assets list: filters, sort, and how many assets every filter value gives' })
  page(@Query() query: AssetListQueryDto) {
    return this.service.page(query);
  }

  @Get('types')
  @ApiOperation({ summary: 'The asset types in use' })
  types() {
    return this.service.types();
  }

  @Get('rental-reports')
  @ApiOperation({ summary: 'Client rental check in/out reports: assets still out per the last report, latest check-ins' })
  rentalReports(@Query('q') q?: string) {
    return this.service.rentalReports(q?.slice(0, 80));
  }

  @Post()
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create an asset profile and, when it is not a consumable, a calibration row' })
  create(@Body() body: SaveAssetDto) {
    return this.service.create(body as Parameters<AssetsService["create"]>[0]);
  }

  @Post('bulk')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Move, assign, or mark selected assets out of service' })
  async bulk(@Body() body: BulkAssetDto, @CurrentUser() user: AuthUser) {
    return this.service.bulk(body.codes, body.action, body.to, await this.service.actorName(user.id), body.reason);
  }

  @Get(':code')
  @ApiOperation({ summary: 'Asset profile for edit and move' })
  detail(@Param('code') code: string) {
    return this.service.detail(code);
  }

  @Patch(':code')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Save asset identity, stock, rental terms, clocks, documents, and home' })
  async save(@Param('code') code: string, @Body() body: SaveAssetDto, @CurrentUser() user: AuthUser) {
    return this.service.save(code, body as Parameters<AssetsService["save"]>[1], await this.service.actorName(user.id));
  }

  @Post(':code/move')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Move an asset to a truck or location' })
  async move(@Param('code') code: string, @Body() body: MoveAssetDto, @CurrentUser() user: AuthUser) {
    // "Moved by" is the signed-in user, never a name from the request.
    return this.service.move(code, { ...body, movedBy: await this.service.actorName(user.id) });
  }

  @Post(':code/checkout')
  @UseGuards(ManagerGuard)
  checkout(@Param('code') code: string, @Body() body: CheckoutAssetDto) {
    return this.service.checkout(code, body.technician, body.due, body.reference);
  }

  @Post(':code/check-in')
  @UseGuards(ManagerGuard)
  checkIn(@Param('code') code: string) {
    return this.service.checkIn(code);
  }

  @Post(':code/retire')
  @UseGuards(ManagerGuard)
  retire(@Param('code') code: string) {
    return this.service.retire(code);
  }

  @Post(':code/notes')
  @ApiOperation({ summary: 'Add a note to an asset (any signed-in user)' })
  note(@Param('code') code: string, @Body() body: AssetNoteDto) {
    return this.service.addNote(code, body.text);
  }

  @Post(':code/move/undo')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Return an asset to the location it moved from' })
  async undo(@Param('code') code: string, @Body() body: UndoMoveDto, @CurrentUser() user: AuthUser) {
    return this.service.undoMove(code, body.from, body.to, await this.service.actorName(user.id));
  }
}
