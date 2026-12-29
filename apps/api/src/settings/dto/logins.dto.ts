import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** As the office reads them. WAITING: someone signed up by themself. INVITED: the office made it, never used. */
export const LOGIN_STATES = [
  'ACTIVE',
  'LOCKED',
  'PENDING_PASSWORD',
  'WAITING',
  'INVITED',
  'DISABLED',
] as const;
export type LoginState = (typeof LOGIN_STATES)[number];

export class ListLoginsDto {
  @ApiPropertyOptional({ description: 'Name, employee, email or phone' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: UserRole })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({ enum: LOGIN_STATES })
  @IsOptional()
  @IsIn(LOGIN_STATES)
  state?: LoginState;

  @ApiPropertyOptional({
    enum: ['none'],
    description: 'none: only logins that belong to no employee',
  })
  @IsOptional()
  @IsIn(['none'])
  employee?: 'none';

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  pageSize?: number;
}

export class TieLoginDto {
  @ApiProperty({ description: 'The employee, as chosen by the admin' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  employeeId!: string;
}
