import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  FleetInspectionResult,
  FleetInspectionStatus,
  FleetRepairPriority,
} from '@prisma/client';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { toOptionalBool } from '../../../common/utils/optional-bool.util';
import { IsOptionalDay } from '../../../common/validators/day.decorator';

/** The stored statuses, and what happened after a client's inspection that did not simply pass. */
export const INSPECTION_LIST_STATUSES = [
  ...Object.values(FleetInspectionStatus),
  'NO_NEWER_PASS',
  'PASSED_SINCE',
] as const;

export class InspectionListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ enum: INSPECTION_LIST_STATUSES })
  @IsOptional()
  @IsIn(INSPECTION_LIST_STATUSES)
  status?: (typeof INSPECTION_LIST_STATUSES)[number];

  /** FAILED_OR_FINDINGS: failed, or passed with findings. */
  @ApiPropertyOptional({ enum: [...Object.values(FleetInspectionResult), 'FAILED_OR_FINDINGS'] })
  @IsOptional()
  @IsIn([...Object.values(FleetInspectionResult), 'FAILED_OR_FINDINGS'])
  result?: FleetInspectionResult | 'FAILED_OR_FINDINGS';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  asset?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentTruck?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  inspector?: string;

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
  hasLinkedRepair?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ obj, key }) => toOptionalBool((obj as Record<string, unknown>)[key]))
  @IsBoolean()
  payrollBlocking?: boolean;
}

export class BulkReviewDto {
  @IsArray()
  @IsString({ each: true })
  ids!: string[];

  /** Ignored: the reviewer is the signed-in user. Kept so older clients that send it are not refused. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reviewedBy?: string;
}

export class ApproveInspectionDto {
  @ApiProperty({ description: 'The `version` the reviewer has on the screen. 409 when the inspection was changed since' })
  @IsInt()
  @Min(1)
  version!: number;
}

export class CreateCorrectiveActionDto {
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(500)
  rootCause!: string;

  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(2000)
  description!: string;

  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(120)
  assignedTo!: string;

  @IsOptional()
  @IsString()
  dueAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  priority?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  findings?: string[];
}

export class ReinspectDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  recheckLabels?: string[];

  @IsOptional()
  @IsBoolean()
  includeAll?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  inspectorName?: string;

  @IsOptional()
  @IsString()
  dueAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class EditChecklistItemDto {
  @IsString()
  @MaxLength(120)
  label!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  result?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class EditInspectionDto {
  @IsString()
  @MaxLength(80)
  reason!: string;

  @IsString()
  @MaxLength(4000)
  details!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  result?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  findingsSummary?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EditChecklistItemDto)
  checklistItems?: EditChecklistItemDto[];

  /** Ignored: the editor is the signed-in user. Kept so older clients that send it are not refused. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  editedBy?: string;
}

export class InspectionNoteDto {
  @IsString()
  @MaxLength(2000)
  text!: string;
}

export class CreateChecklistItemDto {
  @IsString()
  @MaxLength(120)
  label!: string;

  @IsIn(['PASS', 'FAIL', 'N/A', 'NA'])
  result!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  tag?: string;
}

export class CreateInspectionRecordDto {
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

  @IsString()
  @MaxLength(120)
  inspectorName!: string;

  @IsString()
  inspectedAt!: string;

  /** One of the client's inspection forms, or RE-INSPECTION (checked against the data in the service). */
  @IsString()
  @MaxLength(120)
  type!: string;

  @IsIn(['MOBILE_APP', 'WEB'])
  source!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateChecklistItemDto)
  checklistItems?: CreateChecklistItemDto[];

  /** The overall result when there is no checklist for the asset type. */
  @IsOptional()
  @IsIn(['PASS', 'PASS_WITH_FINDINGS', 'FAILED'])
  result?: 'PASS' | 'PASS_WITH_FINDINGS' | 'FAILED';

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  findingsSummary?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photoUrls?: string[];

  @IsOptional()
  @IsBoolean()
  createRepair?: boolean;

  @IsOptional()
  @IsBoolean()
  markOutOfService?: boolean;

  @IsOptional()
  @IsBoolean()
  reinspectionRequired?: boolean;

  @IsOptional()
  @IsString()
  reinspectionDueAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  parentInspectionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  incidentReference?: string;
}

export class CreateRepairFromInspectionDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  issue?: string;

  @IsOptional()
  @IsEnum(FleetRepairPriority)
  priority?: FleetRepairPriority;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  vendorName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  assignedName?: string;
}
