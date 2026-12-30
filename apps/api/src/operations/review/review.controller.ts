import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ReviewQueryDto } from './review.dto';
import { ReviewService } from './review.service';

/** Read only: each kind is decided where it always was (forms, hr/closeouts, sales tickets, additional form requests). */
@ApiTags('operations-review')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('operations/review')
export class ReviewController {
  constructor(private readonly service: ReviewService) {}

  @Get()
  @ApiOperation({ summary: 'What came in from the phone and needs a decision of the office, oldest first' })
  list(@Query() query: ReviewQueryDto) {
    return this.service.list(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'The same list with its filters, as a CSV file' })
  export(@Query() query: ReviewQueryDto) {
    return this.service.export(query);
  }

  @Get('waiting')
  @ApiOperation({ summary: 'How many of them wait now' })
  async waiting() {
    return { data: { count: (await this.service.counts()).filter((row) => row.state === 'waiting').reduce((sum, row) => sum + row.n, 0) } };
  }
}
