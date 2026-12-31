import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import {
  CreateExpenseDto,
  ExpenseExportDto,
  ExpenseListQueryDto,
  ReturnExpenseDto,
  UpdateExpenseDto,
} from './dto/expense.dto';
import { ExpensesService } from './expenses.service';

@ApiTags('crm-expenses')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('crm/expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @ApiOperation({ summary: 'Every company expense: filters, period, the total money and the filter choices with their counts' })
  list(@Query() query: ExpenseListQueryDto, @CurrentUser() user: AuthUser) {
    return this.expenses.list(query, user);
  }

  @Get('export')
  @ApiOperation({ summary: 'All filtered expenses as CSV, Excel or PDF' })
  export(@Query() query: ExpenseExportDto, @CurrentUser() user: AuthUser) {
    return this.expenses.export(query, user);
  }

  @Post()
  @ApiOperation({ summary: 'Add an expense; the server decides its status' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateExpenseDto) {
    return this.expenses.create(dto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Expense detail' })
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.expenses.getById(id, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change an expense made in the app (operators: their own, until it is approved)' })
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.expenses.update(id, dto, user);
  }

  @UseGuards(ManagerGuard)
  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive expense' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.expenses.archive(id, user);
  }

  @UseGuards(ManagerGuard)
  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve expense' })
  approve(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.expenses.approve(id, user);
  }

  @UseGuards(ManagerGuard)
  @Post(':id/return')
  @ApiOperation({ summary: 'Send an expense back with a written reason' })
  sendBack(@Param('id') id: string, @Body() dto: ReturnExpenseDto, @CurrentUser() user: AuthUser) {
    return this.expenses.sendBack(id, dto.reason, user);
  }
}
