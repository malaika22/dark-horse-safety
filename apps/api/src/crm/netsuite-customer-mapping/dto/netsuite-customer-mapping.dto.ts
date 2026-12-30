import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export class MapNetSuiteCustomerDto {
  @ApiPropertyOptional({ example: '1234' })
  @IsString()
  @Matches(/^(?:\d{1,10}|NS-\d{7})$/i, {
    message: 'NetSuite ID must be the numeric NetSuite internal ID',
  })
  netsuiteId!: string;
}
