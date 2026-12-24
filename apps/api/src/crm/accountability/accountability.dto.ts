import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class WeeklyReportDto {
  @ApiPropertyOptional({ description: 'Defaults to the signed-in user' })
  @IsOptional()
  @IsUUID()
  repId?: string;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD; defaults to this week' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  weekEnding?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(1000)
  wins!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(999)
  issuesCount?: number;

  @ApiProperty()
  @IsString()
  @MaxLength(1000)
  nextFocus!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  pipelineCommentary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  pipelineAreas?: string;
}

export class BookClubDto {
  @ApiPropertyOptional({ description: 'Defaults to the signed-in user' })
  @IsOptional()
  @IsUUID()
  repId?: string;

  @ApiPropertyOptional({ description: 'YYYY-MM; defaults to this month' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/)
  month?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  book!: string;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  takeaway?: string;
}

export class ReviewDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ReminderTargetDto {
  @ApiProperty({ description: 'Rep user id, or the name of a rep with no login (skipped)' })
  @IsString()
  @MaxLength(200)
  repId!: string;

  @ApiProperty({ enum: ['EOD', 'WEEKLY', 'MONTHLY'] })
  @IsIn(['EOD', 'WEEKLY', 'MONTHLY'])
  kind!: 'EOD' | 'WEEKLY' | 'MONTHLY';

  @ApiPropertyOptional({ description: 'Which report, e.g. "DEC 18"' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string;
}

export class RemindDto {
  @ApiProperty({ type: [ReminderTargetDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReminderTargetDto)
  targets!: ReminderTargetDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;

  @ApiPropertyOptional({ description: 'Email the reps (default true)' })
  @IsOptional()
  @IsBoolean()
  viaEmail?: boolean;

  @ApiPropertyOptional({ description: 'Add an in-app reminder to each rep (default false)' })
  @IsOptional()
  @IsBoolean()
  viaPush?: boolean;
}
