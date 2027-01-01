import { PartialType } from '@nestjs/swagger';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { toOptionalBool } from '../../../common/utils/optional-bool.util';
import { WORK_FILTERS, type WorkFilter } from '../../common/customer-book';

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;
/** An emptied field is cleared; a field that is not sent stays as it is. */
const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' && !value.trim() ? null : value;

export class CustomerListQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'Rep user id, a rep name (reps with no login), or "unassigned"' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  assignedRepId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  industry?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customerType?: string;

  @ApiPropertyOptional({ enum: ['current', 'expiring', 'expired', 'none'] })
  @IsOptional()
  @IsIn(['current', 'expiring', 'expired', 'none'])
  msaStatus?: string;

  @ApiPropertyOptional({ enum: ['yes'] })
  @IsOptional()
  @IsIn(['yes'])
  hasOpenJobs?: string;

  @ApiPropertyOptional({ enum: ['yes', 'no'] })
  @IsOptional()
  @IsIn(['yes', 'no'])
  hasPricing?: string;

  @ApiPropertyOptional({ enum: ['yes', 'no'] })
  @IsOptional()
  @IsIn(['yes', 'no'])
  hasRequirements?: string;

  @ApiPropertyOptional({ enum: ['yes', 'no'], description: 'Has a live form rule (Req. forms filter)' })
  @IsOptional()
  @IsIn(['yes', 'no'])
  hasFormRules?: string;

  @ApiPropertyOptional({ enum: ['yes', 'no'] })
  @IsOptional()
  @IsIn(['yes', 'no'])
  hasRouteRules?: string;

  @ApiPropertyOptional({ enum: ['yes', 'no'], description: 'Has a NetSuite ID' })
  @IsOptional()
  @IsIn(['yes', 'no'])
  netsuite?: string;

  @ApiPropertyOptional({ description: 'Include archived records' })
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => toOptionalBool(value))
  includeArchived?: boolean;

  @ApiPropertyOptional({ enum: WORK_FILTERS, description: 'Had jobs, first jobs, repeat jobs or billed work between `from` and `to`' })
  @IsOptional()
  @IsIn(WORK_FILTERS)
  work?: WorkFilter;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['yes'], description: 'Regular work before, none lately' })
  @IsOptional()
  @IsIn(['yes'])
  quiet?: string;

  @ApiPropertyOptional({ enum: ['owed', 'overdue'], description: 'Has a balance on file' })
  @IsOptional()
  @IsIn(['owed', 'overdue'])
  balance?: 'owed' | 'overdue';
}

export class CustomerTicketsQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ description: 'Job year' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1990)
  @Max(2100)
  year?: number;
}

/** Only the name is required; every other field is checked when it is filled in. */
export class CreateCustomerDto {
  @ApiProperty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Enter a customer name.' })
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(200)
  legalEntityName?: string | null;

  @ApiPropertyOptional({ example: 'ACTIVE', description: 'A new customer is Active unless this says otherwise' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['ACTIVE', 'INACTIVE', 'NEEDS_REVIEW'], {
    message: 'Status must be Active, Inactive, or Needs review.',
  })
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID('4', { message: 'Select an assigned rep.' })
  assignedRepId?: string | null;

  /** A rep known only by name (handoff reps have no login): becomes the account owner, with no user assigned. */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(120)
  accountOwnerName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  industry?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @Matches(/^https?:\/\/([\w-]+\.)+[\w-]{2,}(\/\S*)?$/i, {
    message: 'Enter a valid URL, e.g. https://example.com',
  })
  website?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({ example: 'OPERATOR' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() || null : value,
  )
  @IsString()
  @MaxLength(80)
  customerType?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(80)
  source?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(5000)
  accountNotes?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(2000)
  logoUrl?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID('4')
  parentCompanyId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(1000)
  billingAddress?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(1000)
  mailingAddress?: string | null;

  @ApiPropertyOptional({ example: 'Net 30' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(80)
  paymentTerms?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  // No @Type(Number): it would turn "" into 0 before this runs.
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value === 'string') {
      const cleaned = value.replace(/[$,\s]/g, '');
      if (!cleaned) return null;
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : value;
    }
    return value;
  })
  @IsNumber({}, { message: 'Enter a number.' })
  @Min(0, { message: 'Enter a number.' })
  creditLimit?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  taxExempt?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(80)
  taxId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(80)
  pricingTier?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @Matches(/^(?:\d{1,10}|NS-\d{7})$/i, { message: 'Use the numeric NetSuite internal ID.' })
  netsuiteId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @Matches(/^ISN-\d{8}$/i, { message: 'Must match format ISN-########.' })
  isnId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @Matches(/^VF-\d{7}$/i, { message: 'Must match format VF-#######.' })
  veriforceId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  msaOnFile?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsDateString({}, { message: 'Enter a valid date.' })
  msaExpiry?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsDateString({}, { message: 'Enter a valid date.' })
  coiExpiry?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(300)
  w9OnFile?: string | null;

  @ApiPropertyOptional({ description: 'null or "" clears it (the system default applies)' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @IsString()
  @MaxLength(80)
  clockInRadius?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(80)
  minBillableBlock?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(80)
  autoFlagNoShow?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresPo?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(500)
  defaultRequiredForms?: string | null;
}

export class UpdateCustomerDto extends PartialType(CreateCustomerDto) {}

export class BulkCustomerIdsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  ids!: string[];
}

const BULK_STATUSES = ['ACTIVE', 'INACTIVE', 'NEEDS_REVIEW'] as const;

export class BulkUpdateCustomersDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  ids!: string[];

  @ApiPropertyOptional({ enum: BULK_STATUSES, description: 'Archiving has its own route, which also stamps the date' })
  @IsOptional()
  @IsIn(BULK_STATUSES)
  status?: (typeof BULK_STATUSES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedRepId?: string;
}

export class CreateCustomerDocumentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  kind?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  mimeType?: string;

  @ApiPropertyOptional({ description: 'Base64 file contents (optional)' })
  @IsOptional()
  @IsString()
  contentBase64?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsDateString()
  expiresAt?: string | null;
}

export class UpdateCustomerDocumentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  url?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  kind?: string;

  @ApiPropertyOptional({ description: 'ISO date or null to clear' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsDateString()
  expiresAt?: string | null;
}
