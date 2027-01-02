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
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import {
  CreateOnCallSwapDto,
  DecideOnCallSwapDto,
  GenerateOnCallDto,
  OnCallMonthQueryDto,
  UpdateOnCallAssignmentDto,
} from './dto/on-call.dto';
import { OnCallService } from './on-call.service';

@ApiTags('hr-on-call')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('hr/on-call')
export class OnCallController {
  constructor(private readonly service: OnCallService) {}

  @Get()
  @ApiOperation({ summary: 'On-call month dashboard' })
  month(@Query() query: OnCallMonthQueryDto) {
    return this.service.getMonth(query);
  }

  @Get('pool')
  @ApiOperation({ summary: 'Eligible technicians & certifications' })
  pool() {
    return this.service.poolOptions();
  }

  // Before ":id", which would take "swaps" for an assignment.
  @Get('swaps')
  @ApiOperation({ summary: 'Swap requests: every one that waits, and the last ones decided' })
  swaps() {
    return this.service.listSwaps();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get on-call assignment' })
  getOne(@Param('id') id: string) {
    return this.service.getOne(id);
  }

  @Get(':id/jobs')
  @ApiOperation({ summary: 'Jobs the shift can be linked to' })
  jobs(@Param('id') id: string) {
    return this.service.jobs(id);
  }

  @Patch(':id')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Update on-call assignment' })
  update(@Param('id') id: string, @Body() dto: UpdateOnCallAssignmentDto) {
    return this.service.update(id, dto);
  }

  @Post('swaps')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Submit swap request' })
  swap(@Body() dto: CreateOnCallSwapDto) {
    return this.service.createSwap(dto);
  }

  @Post('swaps/:id/approve')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Approve a swap: the other technician takes the shift' })
  approveSwap(@Param('id') id: string, @Body() dto: DecideOnCallSwapDto, @CurrentUser() user: AuthUser) {
    return this.service.decideSwap(id, 'APPROVED', dto.note, user);
  }

  @Post('swaps/:id/decline')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Decline a swap: the shift stays as it is' })
  declineSwap(@Param('id') id: string, @Body() dto: DecideOnCallSwapDto, @CurrentUser() user: AuthUser) {
    return this.service.decideSwap(id, 'REJECTED', dto.note, user);
  }

  @Post('generate/preview')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Preview generated rotation' })
  preview(@Body() dto: GenerateOnCallDto) {
    return this.service.previewGenerate(dto);
  }

  @Post('generate')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Create generated rotation assignments' })
  generate(@Body() dto: GenerateOnCallDto) {
    return this.service.generate(dto);
  }

  @Post('publish')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Publish month to mobile' })
  publish(@Query() query: OnCallMonthQueryDto) {
    return this.service.publish(query.year, query.month);
  }
}
