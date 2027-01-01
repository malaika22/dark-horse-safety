import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  EquipmentEnforcement,
  EquipmentPerUnit,
  EquipmentRuleStatus,
} from '@prisma/client';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { IsLeftOutOrSet } from '../../../common/validators/day.decorator';

export class EquipmentRuleListQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  jobType?: string;

  @ApiPropertyOptional({ enum: EquipmentEnforcement })
  @IsOptional()
  @IsEnum(EquipmentEnforcement)
  enforcement?: EquipmentEnforcement;

  @ApiPropertyOptional({ enum: EquipmentRuleStatus })
  @IsOptional()
  @IsEnum(EquipmentRuleStatus)
  status?: EquipmentRuleStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupBy?: string;
}

export class CreateEquipmentRuleDto {
  @IsString()
  @MaxLength(200)
  equipment!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  qty?: number;

  @IsOptional()
  @IsEnum(EquipmentPerUnit)
  per?: EquipmentPerUnit;

  @IsOptional()
  @IsEnum(EquipmentEnforcement)
  enforcement?: EquipmentEnforcement;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  substitutes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  appliesTo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  condition?: string;

  @IsString()
  @MaxLength(200)
  jobType!: string;

  @IsOptional()
  @IsEnum(EquipmentRuleStatus)
  status?: EquipmentRuleStatus;
}

export class UpdateEquipmentRuleDto {
  @IsLeftOutOrSet()
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(200)
  equipment?: string;

  @IsLeftOutOrSet()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  qty?: number;

  @IsLeftOutOrSet()
  @IsEnum(EquipmentPerUnit)
  per?: EquipmentPerUnit;

  @IsLeftOutOrSet()
  @IsEnum(EquipmentEnforcement)
  enforcement?: EquipmentEnforcement;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  substitutes?: string;

  @IsLeftOutOrSet()
  @IsString()
  @MaxLength(200)
  appliesTo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  condition?: string;

  @IsLeftOutOrSet()
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(200)
  jobType?: string;

  @IsLeftOutOrSet()
  @IsEnum(EquipmentRuleStatus)
  status?: EquipmentRuleStatus;
}

export class CopyEquipmentRuleDto {
  @IsString()
  @Matches(/\S/, { message: '$property is required' })
  @MaxLength(200)
  jobType!: string;
}

export class AddCustomerOverrideDto {
  @IsString()
  customerId!: string;

  /** The customer's quantity, entered by the user. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  qty!: number;
}

export class TestEquipmentRuleDto {
  /** Work order id or number. */
  @IsString()
  @MaxLength(80)
  workOrderId!: string;
}

export class DeactivateEquipmentRuleDto {
  @IsOptional()
  @IsBoolean()
  forceFail?: boolean;
}
