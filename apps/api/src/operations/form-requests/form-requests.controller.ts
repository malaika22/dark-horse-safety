import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard, isAdmin } from '../../auth/guards/admin.guard';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  CreateFormCorrectionDto,
  FormCorrectionSourceQueryDto,
  FormRequestActionDto,
} from './dto/form-request.dto';
import { FormRequestsService } from './form-requests.service';

/** Reading requests: any signed-in user. Raising a correction, approve / deny / send back: admins and supervisors. */
@ApiTags('operations-form-requests')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('operations')
export class FormRequestsController {
  constructor(
    private readonly service: FormRequestsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('form-corrections')
  @ApiOperation({ summary: 'Form correction request queue' })
  listCorrections() {
    return this.service.listCorrections();
  }

  @Get('form-corrections/sources')
  @ApiOperation({ summary: 'Submitted forms a correction can be raised on' })
  correctionSources(@Query() query: FormCorrectionSourceQueryDto) {
    return this.service.correctionSources(query);
  }

  @Post('form-corrections')
  @UseGuards(ManagerGuard)
  @ApiOperation({ summary: 'Raise a correction on a submitted form' })
  async createCorrection(
    @Body() dto: CreateFormCorrectionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.createCorrection(
      dto,
      await this.service.actorName(user.id),
    );
  }

  @Get('form-corrections/:id')
  @ApiOperation({
    summary:
      'Form correction request detail; phones in the answers masked, ?reveal=1 shows them to admins only (logged)',
  })
  async getCorrection(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('reveal') reveal?: string,
  ) {
    const admin = await isAdmin(this.prisma, user.id);
    return this.service.getCorrection(
      id,
      admin && (reveal === '1' || reveal === 'true') ? user : null,
      admin,
    );
  }

  @Post('form-corrections/:id/approve')
  @UseGuards(ManagerGuard)
  async approveCorrection(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.approveCorrection(
      id,
      await this.service.actorName(user.id),
    );
  }

  @Post('form-corrections/:id/deny')
  @UseGuards(ManagerGuard)
  async denyCorrection(
    @Param('id') id: string,
    @Body() dto: FormRequestActionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.denyCorrection(
      id,
      await this.service.actorName(user.id),
      dto,
    );
  }

  @Post('form-corrections/:id/more-info')
  @UseGuards(ManagerGuard)
  async moreInfoCorrection(
    @Param('id') id: string,
    @Body() dto: FormRequestActionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.moreInfoCorrection(
      id,
      await this.service.actorName(user.id),
      dto,
    );
  }

  @Get('additional-form-requests')
  @ApiOperation({ summary: 'Additional form request queue' })
  listAdditional() {
    return this.service.listAdditional();
  }

  @Get('additional-form-requests/:id')
  @ApiOperation({ summary: 'Additional form request detail' })
  getAdditional(@Param('id') id: string) {
    return this.service.getAdditional(id);
  }

  @Post('additional-form-requests/:id/approve')
  @UseGuards(ManagerGuard)
  async approveAdditional(
    @Param('id') id: string,
    @Body() dto: FormRequestActionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.approveAdditional(
      id,
      await this.service.actorName(user.id),
      dto,
    );
  }

  @Post('additional-form-requests/:id/deny')
  @UseGuards(ManagerGuard)
  async denyAdditional(
    @Param('id') id: string,
    @Body() dto: FormRequestActionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.denyAdditional(
      id,
      await this.service.actorName(user.id),
      dto,
    );
  }

  @Post('additional-form-requests/:id/more-info')
  @UseGuards(ManagerGuard)
  async moreInfoAdditional(
    @Param('id') id: string,
    @Body() dto: FormRequestActionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.moreInfoAdditional(
      id,
      await this.service.actorName(user.id),
      dto,
    );
  }
}
