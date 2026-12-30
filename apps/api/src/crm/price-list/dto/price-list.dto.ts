import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class PriceListQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ enum: ['set', 'none'], description: 'Has a list price, or has none' })
  @IsOptional()
  @IsIn(['set', 'none'])
  price?: 'set' | 'none';

  @ApiPropertyOptional({ enum: ['yes', 'no'], description: 'Has a NetSuite ID' })
  @IsOptional()
  @IsIn(['yes', 'no'])
  netsuite?: 'yes' | 'no';

  @ApiPropertyOptional({ enum: ['differs', 'same', 'none'], description: "The list price beside NetSuite's; none: NetSuite has no price for it" })
  @IsOptional()
  @IsIn(['differs', 'same', 'none'])
  compare?: 'differs' | 'same' | 'none';

  @ApiPropertyOptional({ description: 'NONE: the items without a category' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  direction?: 'asc' | 'desc' = 'asc';
}

export class PriceListExportDto extends PriceListQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'pdf', 'xlsx'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv', 'pdf', 'xlsx'])
  format?: 'csv' | 'pdf' | 'xlsx' = 'csv';
}

const given = (_: object, value: unknown) => value !== undefined;
const givenNotNull = (_: object, value: unknown) => value !== undefined && value !== null;

class PriceListItemDto {
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Null: no category' })
  @ValidateIf(givenNotNull)
  @IsString()
  @MaxLength(80)
  category?: string | null;

  @ApiPropertyOptional()
  @ValidateIf(given)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Enter the list price as an amount, like 95.00' })
  @Min(0, { message: 'The list price cannot be below zero' })
  @Max(999_999_999, { message: 'That list price is too high' })
  listPrice?: number;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Null: the unit its name states, if any' })
  @ValidateIf(givenNotNull)
  @IsString()
  @MaxLength(40)
  unit?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Null: take the NetSuite ID off' })
  @ValidateIf(givenNotNull)
  @IsString()
  @Matches(/^\s*(?:\d{1,10}|NS-ITM-[A-Z0-9-]+)\s*$/i, { message: 'The NetSuite ID is the number NetSuite gives the item' })
  netsuiteId?: string | null;
}

export class UpdatePriceListItemDto extends PriceListItemDto {
  @ApiPropertyOptional({ description: 'Items added in the app only' })
  @ValidateIf(given)
  @IsString({ message: 'Enter the item name' })
  @Matches(/\S/, { message: 'Enter the item name' })
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ description: "Make NetSuite's price the list price" })
  @IsOptional()
  @IsBoolean()
  useNetsuitePrice?: boolean;
}

export class CreatePriceListItemDto extends PriceListItemDto {
  @ApiProperty()
  @IsString({ message: 'Enter the item name' })
  @Matches(/\S/, { message: 'Enter the item name' })
  @MaxLength(200)
  name!: string;
}
