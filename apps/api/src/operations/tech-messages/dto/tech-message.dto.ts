import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { SENT_KINDS, type SentKind } from '../sent';

export class TechMessagesQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ enum: SENT_KINDS })
  @IsOptional()
  @IsIn(SENT_KINDS)
  kind?: SentKind;

  @ApiPropertyOptional({ enum: ['open', 'done'], description: 'done: answered, approved or rejected. A check-in is neither' })
  @IsOptional()
  @IsIn(['open', 'done'])
  state?: 'open' | 'done';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workOrderId?: string;
}

export class ReplyDto {
  @ApiProperty({ description: 'The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  text?: string;

  @ApiPropertyOptional({ description: 'How many answers the person has on the screen. 409 when there are more by now' })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedReplies?: number;
}

export class NoteDto {
  @ApiPropertyOptional({ description: 'The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RejectDto {
  @ApiProperty({ description: 'Why. The technician reads it on the phone', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
