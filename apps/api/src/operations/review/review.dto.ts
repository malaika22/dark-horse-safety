import { ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto';

/** `correction`: a form the office returned at least once. `request`: a technician asks for a form that was not on the job. */
export const REVIEW_KINDS = ['form', 'correction', 'closeout', 'ticket', 'request'] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

/** `waiting`: the office has to decide now. `held`: the office put it aside. `returned`: the technician has to answer first. The others are decided. */
export const REVIEW_STATES = ['waiting', 'held', 'returned', 'approved', 'denied', 'all'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

export class ReviewQueryDto extends PickType(ListQueryDto, ['q', 'page', 'pageSize'] as const) {
  @ApiPropertyOptional({ enum: REVIEW_KINDS })
  @IsOptional()
  @IsIn(REVIEW_KINDS)
  type?: ReviewKind;

  @ApiPropertyOptional({ enum: REVIEW_STATES, default: 'waiting' })
  @IsOptional()
  @IsIn(REVIEW_STATES)
  state?: ReviewState;
}
