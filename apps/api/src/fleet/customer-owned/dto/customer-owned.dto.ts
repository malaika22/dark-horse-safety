import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { IsOptionalDay } from '../../../common/validators/day.decorator';
import { CO_STATUSES } from '../customer-owned-status';

const STATUS_FILTERS = [...CO_STATUSES, 'OUT_OF_SERVICE'] as const;

export class CustomerOwnedListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ enum: STATUS_FILTERS })
  @IsOptional()
  @IsIn(STATUS_FILTERS)
  status?: (typeof STATUS_FILTERS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  asset?: string;

  @ApiPropertyOptional()
  @IsOptionalDay()
  from?: string;

  @ApiPropertyOptional()
  @IsOptionalDay()
  to?: string;

  @ApiPropertyOptional({
    description:
      'Customer id; rows with no customer link match on customerName',
  })
  @IsOptional()
  @IsString()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerName?: string;
}

export class SaveCustomerOwnedDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsString()
  @MaxLength(40)
  type!: string;

  @IsString()
  @MaxLength(120)
  customerName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  customerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  serial?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  operationalStatus?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  frequency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  formName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  nextDue?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  lastInspected?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  lastResult?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  photoUrl?: string;
}

export class BulkReviewDto {
  @IsArray()
  @IsString({ each: true })
  ids!: string[];

  /** Ignored: the reviewer is the signed-in user. Kept so older clients that still send it are not refused. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reviewedBy?: string;
}
