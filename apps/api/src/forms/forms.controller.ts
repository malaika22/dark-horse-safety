import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/auth.guards';
import { FormsService } from './forms.service';

@ApiTags('forms')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('forms')
export class FormsController {
  constructor(private readonly service: FormsService) {}

  @Get()
  @ApiOperation({ summary: "A customer's JSAs and permits, newest first, paged" })
  list(@Query() query: { customerId?: string; q?: string; page?: string; pageSize?: string }) {
    return this.service.list(query);
  }

  @Get('find')
  @ApiOperation({ summary: 'The filed forms with this number or code, or the newest one of a form: where old addresses lead' })
  find(@Query() query: { number?: string; form?: string }) {
    return this.service.find(query);
  }

  @Get('problems')
  @ApiOperation({ summary: "What is wrong on a job's forms, by form id; forms without a problem are left out" })
  problems(@Query('workOrderId') workOrderId: string) {
    return this.service.problemsOfJob(workOrderId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One filed form as it was filled in: its sections, questions in order, answers, pictures and signatures' })
  one(@Param('id') id: string) {
    return this.service.one(id);
  }
}
