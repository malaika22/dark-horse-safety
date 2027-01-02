import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto';

/** From `calibration` on: only what is filed in the app; `other` is a form of the office's own, from no ready template. */
export const FORM_KINDS = ['jsa', 'permit', 'air', 'site', 'submittal', 'calibration', 'rental', 'stop-card', 'incident', 'other'] as const;
export type FormKind = (typeof FORM_KINDS)[number];

/** `action`: an item on it is out of service, needs repair or service, or failed. `expiring`: expired or due in 30 days. `mismatch`: no job of ours. */
export const FORM_PROBLEMS = ['waiting', 'action', 'expiring', 'mismatch', 'not-completed'] as const;
export type FormProblem = (typeof FORM_PROBLEMS)[number];

/** A date on the form: `30`, `60` and `90` are due within so many days. A permit: `active` runs now, `ending` runs out within 24 hours. */
export const FORM_DUE = ['expired', '30', '60', '90', 'active', 'ending'] as const;
export type FormDue = (typeof FORM_DUE)[number];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class FiledFormsQueryDto extends ListQueryDto {
  @ApiPropertyOptional({ description: 'One kind or several, separated by commas', example: 'jsa,permit' })
  @IsOptional()
  @Matches(new RegExp(`^(${FORM_KINDS.join('|')})(,(${FORM_KINDS.join('|')}))*$`))
  kind?: string;

  @ApiPropertyOptional({ description: "The form's own name", example: 'HOT WORK PERMIT' })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ enum: FORM_PROBLEMS })
  @IsOptional()
  @IsIn(FORM_PROBLEMS)
  problem?: FormProblem;

  @ApiPropertyOptional({ enum: FORM_DUE })
  @IsOptional()
  @IsIn(FORM_DUE)
  due?: FormDue;

  @ApiPropertyOptional({ description: 'The customer as the list shows it' })
  @IsOptional()
  @IsString()
  customer?: string;

  @ApiPropertyOptional({ description: 'Who filed it' })
  @IsOptional()
  @IsString()
  person?: string;

  @ApiPropertyOptional({ description: 'Who approved the job of a JSA, or reviewed a form' })
  @IsOptional()
  @IsString()
  reviewer?: string;

  @ApiPropertyOptional({ description: 'Work order number, exactly' })
  @IsOptional()
  @IsString()
  wo?: string;

  @ApiPropertyOptional({ description: 'First day, YYYY-MM-DD' })
  @IsOptional()
  @Matches(DAY)
  from?: string;

  @ApiPropertyOptional({ description: 'Last day, YYYY-MM-DD' })
  @IsOptional()
  @Matches(DAY)
  to?: string;
}
