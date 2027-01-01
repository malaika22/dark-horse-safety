import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { FleetRepairPriority, FleetRepairStatus } from '@prisma/client';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { toOptionalBool } from '../../../common/utils/optional-bool.util';
import { IsLeftOutOrSet, IsOptionalDay } from '../../../common/validators/day.decorator';

export class RepairListQueryDto extends ListQueryDto {
  /** NOT_CLOSED: open, in repair or awaiting parts. */
  @ApiPropertyOptional({ enum: [...Object.values(FleetRepairStatus), 'NOT_CLOSED'] })
  @IsOptional()
  @IsIn([...Object.values(FleetRepairStatus), 'NOT_CLOSED'])
  status?: FleetRepairStatus | 'NOT_CLOSED';

  @ApiPropertyOptional({ enum: FleetRepairPriority })
  @IsOptional()
  @IsEnum(FleetRepairPriority)
  priority?: FleetRepairPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  asset?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentTruck?: string;

  @ApiPropertyOptional()
  @IsOptionalDay()
  from?: string;

  @ApiPropertyOptional()
  @IsOptionalDay()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ obj, key }) => toOptionalBool((obj as Record<string, unknown>)[key]))
  @IsBoolean()
  overdueVsEta?: boolean;
}

export class UpdateRepairDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  vendorName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  assignedName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  etaLabel?: string;

  /** ETA as a yard day, "YYYY-MM-DD"; drives "Overdue vs ETA". Empty string clears it. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  etaAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  purchaseOrder?: string;

  @IsLeftOutOrSet()
  @IsEnum(FleetRepairStatus)
  status?: FleetRepairStatus;

  @IsLeftOutOrSet()
  @IsEnum(FleetRepairPriority)
  priority?: FleetRepairPriority;

  @IsLeftOutOrSet()
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(4000)
  issue?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  serial?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;
}

export class CreateRepairDto {
  @IsString()
  @MaxLength(40)
  assetCode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  assetLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  serial?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  parentTruck?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  location?: string;

  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(4000)
  issue!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  issueType?: string;

  @IsOptional()
  @IsEnum(FleetRepairPriority)
  priority?: FleetRepairPriority;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  vendorName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  assignedName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  etaLabel?: string;

  /** ETA as a yard day, "YYYY-MM-DD"; drives "Overdue vs ETA". Empty string clears it. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  etaAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  inspectionCode?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photoUrls?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000_000)
  estimatedCost?: number;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  partsNeeded?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  expectedDowntime?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  reportedBy?: string;

  /** The day the issue was reported, "YYYY-MM-DD" (yard day); defaults to now. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  reportedAt?: string;
}

export class RepairPartDto {
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sku?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  vendor?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10_000_000)
  cost?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  po?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  expectedAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  workOrder?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  customer?: string;

  @IsOptional()
  @IsBoolean()
  billable?: boolean;
}

export class RepairNoteDto {
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(2000)
  text!: string;
}

export class ResolveRepairDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  resolution?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  resolvedBy?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10_000_000)
  actualCost?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  partsUsed?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  returnTo?: string;

  @IsOptional()
  @IsBoolean()
  requiresReinspection?: boolean;

  @IsOptional()
  @IsBoolean()
  closeFollowUp?: boolean;
}

export class CancelRepairDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
