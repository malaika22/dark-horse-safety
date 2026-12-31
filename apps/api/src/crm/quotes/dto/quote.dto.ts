import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { AFTER_QUOTE, type AfterQuote } from '../quote-list';

export class QuoteListQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: 'Quotes for this contact: picked on it, or named on the client\'s form' })
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({ description: 'Quotes that became a job at this site' })
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ description: 'Owner id, the name of a rep with no login, or "unassigned"' })
  @IsOptional()
  @IsString()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  valueMin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  valueMax?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  createdMin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  createdMax?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresMin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresMax?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  hasPo?: string;

  @ApiPropertyOptional({ enum: ['yes'], description: 'Sent lately, no work order, and no job for the customer since' })
  @IsOptional()
  @IsIn(['yes'])
  followUp?: string;

  @ApiPropertyOptional({ enum: AFTER_QUOTE, description: "What the customer's jobs say after the quote" })
  @IsOptional()
  @IsIn(AFTER_QUOTE)
  after?: AfterQuote;

  @ApiPropertyOptional({ description: 'Quote dates by name: 30d, 12m, 2026, 2026-Q3, 2026-07 (instead of createdMin / createdMax)' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  period?: string;
}

export class QuoteLineItemInputDto {
  @ApiProperty()
  @IsString()
  item!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  quantity?: number;

  @ApiProperty()
  @IsNumber()
  @Type(() => Number)
  rate!: number;
}

export class CreateQuoteDto {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  terms?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ type: [QuoteLineItemInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuoteLineItemInputDto)
  lineItems?: QuoteLineItemInputDto[];
}

export class UpdateQuoteDto {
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
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  terms?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  hasPo?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  poNumber?: string;

  @ApiPropertyOptional({ type: [QuoteLineItemInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuoteLineItemInputDto)
  lineItems?: QuoteLineItemInputDto[];
}

export class UpdateQuoteLineItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  item?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  rate?: number;
}

export class SendQuoteDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  message?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  attachmentIds?: string[];

  @ApiPropertyOptional({ description: 'Attach generated PDF summary to email' })
  @IsOptional()
  attachPdf?: boolean | string;

  @ApiPropertyOptional({ description: 'A copy for the office: the quote stays as it was, not marked sent' })
  @IsOptional()
  @IsBoolean()
  copyOnly?: boolean;

  @ApiPropertyOptional({ enum: ['now', 'later'] })
  @IsOptional()
  @IsIn(['now', 'later'])
  schedule?: 'now' | 'later';

  @ApiPropertyOptional({ description: 'ISO datetime when schedule=later' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;
}

export class AddQuoteAttachmentDto {
  @ApiProperty()
  @IsString()
  fileName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  mimeType?: string;

  @ApiProperty({ description: 'Base64-encoded file contents' })
  @IsString()
  contentBase64!: string;
}

export class LinkChoicesQueryDto {
  @ApiPropertyOptional({ description: 'Part of the number, the site or the items; without it and without a day only the ones that match by item and price' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD: only of that day' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Pick a day' })
  date?: string;
}

export class UnlinkQuoteDto {
  @ApiPropertyOptional({ description: 'Why the work order does not belong to the quote; refused when empty' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
