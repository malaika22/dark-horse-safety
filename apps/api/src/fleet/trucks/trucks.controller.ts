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
import { Transform, Type, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { ListQueryDto } from '../../common/dto/list-query.dto';
import { TrucksService } from './trucks.service';

class TrucksQuery {
  /** YYYY-MM: also say which trucks filed no truck form that month. */
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) noFormIn?: string;
}

/** A cleared number box is "no number", not 0. */
const blankToNull = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? (value.trim() ? Number(value) : null) : value;

class AssignTruckDto {
  @IsString()
  @MaxLength(80)
  employeeId!: string;

  @IsString()
  @MaxLength(80)
  truckName!: string;
}

class UnassignTruckDto {
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(80)
  truckName!: string;
}

class SaveLocationDto {
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(80)
  name!: string;

  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(40)
  type!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  state?: string;

  @IsOptional()
  @Transform(blankToNull)
  @IsLatitude()
  latitude?: number;

  @IsOptional()
  @Transform(blankToNull)
  @IsLongitude()
  longitude?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  responsibleName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  accessHours?: string;

  @IsOptional()
  @Transform(blankToNull)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  maxCapacity?: number;

  @IsOptional()
  @Transform(blankToNull)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  bayCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  emergencyContact?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

class AddDocumentDto {
  @IsString() @MinLength(1) @MaxLength(160) name!: string;
  @IsString() @Matches(/\S/, { message: '$property is required' }) @MaxLength(2000) url!: string;
}

class AddInventoryDto {
  @IsString() @MinLength(1) @MaxLength(120) item!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) qty!: number;
  // Left out = no minimum (par level) set.
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) minimum?: number | null;
  @IsOptional() @IsString() @MaxLength(80) sku?: string;
  @IsOptional() @IsString() @MaxLength(40) unit?: string;
  @IsOptional() @IsString() @MaxLength(120) preferredVendor?: string;
}

class UpdateInventoryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) qty?: number;
  // null clears the minimum.
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) minimum?: number | null;
  @IsOptional() @IsString() @MaxLength(80) sku?: string;
  @IsOptional() @IsString() @MaxLength(40) unit?: string;
  @IsOptional() @IsString() @MaxLength(120) preferredVendor?: string;
  @IsOptional() @IsBoolean() tracked?: boolean;
}

class StockQueryDto extends ListQueryDto {
  @IsOptional() @IsString() @MaxLength(80) truck?: string;
  @IsOptional() @IsString() @MaxLength(160) item?: string;
  @IsOptional() @IsIn(['ON', 'OFF', 'LOW', 'UNTRACKED']) show?: string;
  @IsOptional() @IsString() @MaxLength(4) year?: string;
  @IsOptional() @IsIn(['item', 'truck', 'checked']) declare sort?: string;
}

class MoveInventoryDto {
  @IsString() @MinLength(1) @MaxLength(80) to!: string;
  @Type(() => Number) @IsInt() @Min(1) qty!: number;
}

class InventoryDocumentDto {
  @IsOptional() @IsString() @MaxLength(40) type?: string;
  @IsString() @MinLength(1) @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(2000) url?: string;
}

class IssueInventoryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) qty?: number;
}

class MoveTruckAssetDto {
  @IsString() @MinLength(1) @MaxLength(80) assetCode!: string;
  @IsString() @MinLength(1) @MaxLength(80) to!: string;
  @IsOptional() @IsString() @MaxLength(200) why?: string;
}

class MarkMissingDto {
  @IsString() @MinLength(1) @MaxLength(80) assetCode!: string;
  @IsOptional() @IsString() @MaxLength(200) assetLabel?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) value?: number;
  @IsOptional() @IsString() @MaxLength(80) holder?: string;
}

@ApiTags('fleet-trucks')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
// Reads stay open to any signed-in user. Writes (drivers, locations, stock, moves, missing): admins and supervisors.
// Who else may do them is a client question.
@Controller('fleet/trucks')
export class TrucksController {
  constructor(private readonly service: TrucksService) {}

  @Get()
  @ApiOperation({ summary: 'Truck and location cards from live fleet records' })
  overview(@Query() { noFormIn }: TrucksQuery) {
    return this.service.overview(noFormIn);
  }

  @Get('choices')
  @ApiOperation({ summary: 'The current trucks a job can be given, each with what needs attention on it' })
  choices() {
    return this.service.choices();
  }

  @Get('locations')
  listLocations() {
    return this.service.listLocations();
  }

  @Post('locations')
  @UseGuards(ManagerGuard)
  createLocation(@Body() dto: SaveLocationDto) {
    return this.service.saveLocation(dto);
  }

  @Get('locations/:id')
  getLocation(@Param('id') id: string) {
    return this.service.getLocation(id);
  }

  @Patch('locations/:id')
  @UseGuards(ManagerGuard)
  updateLocation(@Param('id') id: string, @Body() dto: SaveLocationDto) {
    return this.service.saveLocation(dto, id);
  }

  @Post('assign')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: "Make an employee the truck's driver" })
  async assign(@Body() dto: AssignTruckDto, @CurrentUser() user: AuthUser) {
    return this.service.assign(dto.employeeId, dto.truckName, await this.service.actorName(user));
  }

  @Post('unassign')
  @UseGuards(ManagerGuard)
  async unassign(@Body() dto: UnassignTruckDto, @CurrentUser() user: AuthUser) {
    return this.service.unassign(dto.truckName, await this.service.actorName(user));
  }

  @Post(':id/documents')
  @UseGuards(ManagerGuard)
  addDocument(@Param('id') id: string, @Body() body: AddDocumentDto) {
    return this.service.addDocument(id, body.name, body.url);
  }

  @Post(':id/inventory')
  @UseGuards(ManagerGuard)
  async addInventory(@Param('id') id: string, @Body() body: AddInventoryDto, @CurrentUser() user: AuthUser) {
    return this.service.addInventory(id, body.item, body.qty, body.minimum ?? null, await this.service.actorName(user), body);
  }

  @Patch(':id/inventory/:itemId')
  @UseGuards(ManagerGuard)
  async updateInventory(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: UpdateInventoryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.updateInventory(id, itemId, body, await this.service.actorName(user));
  }

  @Post(':id/inventory/:itemId/move')
  @UseGuards(ManagerGuard)
  async moveInventory(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: MoveInventoryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.moveInventory(id, itemId, body.to, body.qty, await this.service.actorName(user));
  }

  @Post(':id/inventory/:itemId/documents')
  @UseGuards(ManagerGuard)
  addInventoryDocument(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: InventoryDocumentDto,
  ) {
    return this.service.addInventoryDocument(id, itemId, { type: body.type, name: body.name, url: body.url });
  }

  @Post(':id/inventory/:itemId/issue')
  @UseGuards(ManagerGuard)
  async issueInventory(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: IssueInventoryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.issueInventory(id, itemId, body.qty ?? 1, await this.service.actorName(user));
  }

  @Post(':id/move')
  @UseGuards(ManagerGuard)
  async move(@Param('id') id: string, @Body() body: MoveTruckAssetDto, @CurrentUser() user: AuthUser) {
    return this.service.moveAsset(id, body.assetCode, body.to, body.why ?? '', await this.service.actorName(user));
  }

  @Post(':id/missing')
  @UseGuards(ManagerGuard)
  async missing(@Param('id') id: string, @Body() body: MarkMissingDto, @CurrentUser() user: AuthUser) {
    return this.service.markMissing(
      id,
      body.assetCode,
      body.assetLabel ?? '',
      body.value ?? null,
      body.holder ?? null,
      await this.service.actorName(user),
    );
  }

  @Get('inventory')
  @ApiOperation({ summary: 'Consumable lines stored on truck and location profiles' })
  inventory() {
    return this.service.listInventory();
  }

  @Get('stock')
  @ApiOperation({ summary: 'One page of Truck stock: who counted each line and on which form, filters with their counts' })
  stock(@Query() query: StockQueryDto) {
    return this.service.stock(query);
  }

  @Get(':id/equipment-jobs')
  @ApiOperation({ summary: 'Jobs that used equipment kept on the truck and do not name the truck itself, newest first (paged)' })
  equipmentJobs(@Param('id') id: string, @Query() query: ListQueryDto) {
    return this.service.equipmentJobs(id, query);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.service.detail(id);
  }
}
