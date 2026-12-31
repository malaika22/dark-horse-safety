import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { SalesActivityType } from '@prisma/client';
import { ExportQueryDto, ListQueryDto } from '../../../common/dto/list-query.dto';
import { SHOWS, WAYS, type Show, type Way } from '../sales-activity-list';

function toOptionalBool(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

export class SalesActivityListQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ description: 'Rep user id, or the name of a rep with no login; several split by commas' })
  @IsOptional()
  @IsString()
  repId?: string;

  @ApiPropertyOptional({ enum: SalesActivityType })
  @IsOptional()
  @IsEnum(SalesActivityType)
  type?: SalesActivityType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  outcome?: string;

  @ApiPropertyOptional({
    description: 'NONE | OPEN | OVERDUE | DONE | DUE (up to this time tomorrow)',
    enum: ['NONE', 'OPEN', 'OVERDUE', 'DONE', 'DUE'],
  })
  @IsOptional()
  @IsString()
  @IsIn(['NONE', 'OPEN', 'OVERDUE', 'DONE', 'DUE'])
  followUpStatus?: 'NONE' | 'OPEN' | 'OVERDUE' | 'DONE' | 'DUE';

  @ApiPropertyOptional({ description: 'What the rep wrote as the next step' })
  @IsOptional()
  @IsString()
  nextAction?: string;

  @ApiPropertyOptional({ enum: WAYS, description: 'How the rep was in touch' })
  @IsOptional()
  @IsIn(WAYS)
  way?: Way;

  @ApiPropertyOptional({ enum: SHOWS, description: 'One figure of the page' })
  @IsOptional()
  @IsIn(SHOWS)
  show?: Show;

  @ApiPropertyOptional({ description: '14d, 30d, 90d, 12m, 2026, 2026-Q1, 2026-05 or all; wins over from and to' })
  @IsOptional()
  @IsString()
  period?: string;

  @ApiPropertyOptional({ enum: ['waiting', 'all'], description: "Left out without it: the app's own notes. waiting: only its open reminders; all: with them" })
  @IsOptional()
  @IsIn(['waiting', 'all'])
  automatic?: 'waiting' | 'all';

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => toOptionalBool(value))
  @IsBoolean()
  hasLinkedQuote?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => toOptionalBool(value))
  @IsBoolean()
  hasExpenseLogged?: boolean;

  @ApiPropertyOptional({ description: 'ISO date YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'ISO date YYYY-MM-DD' })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class SalesActivityExportQueryDto extends IntersectionType(SalesActivityListQueryDto, ExportQueryDto) {}

export class SalesActivityAttendeeDto {
  @ApiProperty()
  @IsString()
  id!: string;

  @ApiProperty()
  @IsString()
  label!: string;

  @ApiPropertyOptional({ enum: ['contact', 'user'] })
  @IsOptional()
  @IsString()
  kind?: string;
}

export class CreateSalesActivityDto {
  @ApiPropertyOptional({ enum: SalesActivityType })
  @IsOptional()
  @IsEnum(SalesActivityType)
  type?: SalesActivityType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  outcome?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  duration?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nextAction?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  followUpAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  createFollowUpTask?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  logExpense?: boolean;

  @ApiPropertyOptional({ type: [SalesActivityAttendeeDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SalesActivityAttendeeDto)
  attendees?: SalesActivityAttendeeDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  repId?: string;

  @ApiPropertyOptional({ description: 'A rep with no login, by name (used when repId is not set)' })
  @IsOptional()
  @IsString()
  repName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  activityAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  linkedQuoteId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;
}

export class UpdateSalesActivityDto extends CreateSalesActivityDto {}

export class FollowUpDto {
  @ApiProperty()
  @IsDateString()
  followUpAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}
