import { SafetyFormStatus } from '@prisma/client';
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
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class SafetyFormListQueryDto {
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsIn(['', ...Object.values(SafetyFormStatus)])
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

  /** Of a form made in the app: the version they were filled in on, "V2.0". */
  @IsOptional()
  @IsString()
  version?: string;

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

/** The list of everything that was filed. */
export class FiledListQueryDto extends SafetySubmissionListQueryDto {
  /** "rig-inspection", or the code of a form made in the app. */
  @IsOptional()
  @IsString()
  kind?: string;

  /** The form's own name: RIG_INSPECTION___AXIS. */
  @IsOptional()
  @IsString()
  form?: string;

  /** What the form says (PASS, NOT COMPLETED), or NONE. */
  @IsOptional()
  @IsString()
  result?: string;
}

export class CreateSafetyFormDto {
  @IsString()
  @Matches(/\S/, { message: 'Give the form a name' })
  @MaxLength(120)
  title!: string;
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

  /** Empty while the draft is being written; the phone check asks for it before the form is published. */
  @IsString()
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

  // Kept as they came: a form made in the former Settings builder has these, and saving it here must not lose them.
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
  title!: string;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SafetyFormFieldDto)
  fields!: SafetyFormFieldDto[];

  // That builder's screen settings, kept as they came.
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

/** The questions on the screen, as far as they are written: nothing is asked of them but a list. */
export class CheckSafetyFormDto {
  @IsArray()
  @IsObject({ each: true })
  sections!: Record<string, unknown>[];
}

/** Not the status or the version: publish and archive move a form on the phones and off them, and every version is counted. */
export class UpdateSafetyFormDto {
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: 'Give the form a name' })
  @MaxLength(120)
  title?: string;

  /** A filing waits in the review queue until someone approves it. */
  @IsOptional()
  @IsBoolean()
  needsApproval?: boolean;

  /** Only admins and supervisors can file it; anybody else only when their job requires it. */
  @IsOptional()
  @IsBoolean()
  managersOnly?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SafetyFormSectionDto)
  sections?: SafetyFormSectionDto[];

  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
}
