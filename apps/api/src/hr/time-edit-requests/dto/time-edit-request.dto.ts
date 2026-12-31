import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class TimeEditRequestQueryDto extends ListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  type?: string;
}

/** The client's old correction forms. */
export class CorrectionFormQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ description: 'Employee id, or "name:<name on the form>"' })
  @IsOptional()
  @IsString()
  tech?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  year?: string;
}

export class RejectTimeEditRequestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ClarifyTimeEditRequestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  message?: string;
}

export class SaveTimeEditAdminNoteDto {
  @IsString()
  adminNote!: string;
}

export class AddTimeEditNoteDto {
  @IsString()
  text!: string;

  /** The request the note is for; required, so a note never lands on another request. */
  @IsString()
  @IsNotEmpty()
  requestId!: string;
}

export class AdminOverrideTimeEditDto {
  @ApiPropertyOptional({ description: 'Sent to the technician with the decision.' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ description: 'Only the office sees this.' })
  @IsOptional()
  @IsString()
  adminNote?: string;
}
