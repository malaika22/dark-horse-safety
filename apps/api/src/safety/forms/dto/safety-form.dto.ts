import { Type } from 'class-transformer';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumberString,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SafetyFormListQueryDto {
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsString()
  status?: string;
}

export class SafetySubmissionListQueryDto {
  @IsOptional()
  @IsString()
  q?: string;

  /** GoCanvas form: CONFINED_SPACE_PERMIT, HOT_WORK_PERMIT, ... or JSA / JSA-NEW. */
  @IsOptional()
  @IsString()
  type?: string;

  /** Yard days, "YYYY-MM-DD". */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  dir?: 'asc' | 'desc';

  @IsOptional()
  @IsNumberString()
  page?: string;

  @IsOptional()
  @IsNumberString()
  pageSize?: string;
}

/** Asked only while another question has this answer. */
export class SafetyFormVisibleWhenDto {
  @IsString()
  @MinLength(1)
  field!: string;

  @Allow()
  equals!: unknown;
}

export class SafetyFormFieldDto {
  @IsString()
  @MinLength(1)
  id!: string;

  @IsString()
  @MinLength(1)
  type!: string;

  @IsString()
  @MinLength(1)
  label!: string;

  @IsOptional()
  @IsString()
  placeholder?: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => SafetyFormVisibleWhenDto)
  visibleWhen?: SafetyFormVisibleWhenDto | null;

  /** Limits the phone checks (min, max, minLength, maxLength, pattern). */
  @IsOptional()
  @IsObject()
  validation?: Record<string, unknown>;

  // Kept as they came: a form made in Settings → Form Builder has these, and saving it here must not lose them.
  @Allow()
  value?: unknown;

  @Allow()
  style?: unknown;

  @Allow()
  conditions?: unknown;
}

export class SafetyFormSectionDto {
  @IsString()
  @MinLength(1)
  id!: string;

  @IsString()
  @MinLength(1)
  title!: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SafetyFormFieldDto)
  fields!: SafetyFormFieldDto[];

  // The Form Builder's screen settings, kept as they came.
  @Allow()
  style?: unknown;

  @Allow()
  conditions?: unknown;

  @Allow()
  showFieldsOnPdf?: unknown;

  @Allow()
  showFieldsOnWeb?: unknown;

  @Allow()
  showScreenName?: unknown;

  @Allow()
  pageBreakAfter?: unknown;
}

/** Not the status: a form goes on the phones and off them through publish and archive, admins only. */
export class UpdateSafetyFormDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  title?: string;

  @IsOptional()
  @IsString()
  version?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SafetyFormSectionDto)
  sections?: SafetyFormSectionDto[];

  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
}
