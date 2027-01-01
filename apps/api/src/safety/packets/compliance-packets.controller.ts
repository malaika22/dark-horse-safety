import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { ManagerGuard } from '../../auth/guards/admin.guard';
import {
  CurrentUser,
  type AuthUser,
} from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { actorLabel } from '../records/safety-input';
import { SafetyInputPipe } from '../records/safety-input.pipe';
import { CompliancePacketsService } from './compliance-packets.service';

@ApiTags('safety-compliance-packets')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@UsePipes(SafetyInputPipe)
@Controller('safety/compliance-packets')
export class CompliancePacketsController {
  constructor(
    private readonly service: CompliancePacketsService,
    private readonly prisma: PrismaService,
  ) {}

  /** The signed-in user as the safety screens show people ("R. CRAWFORD"). */
  private async actor(user: AuthUser) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true },
    });
    return {
      id: user.id,
      name: actorLabel(row?.firstName, row?.lastName, user.email),
    };
  }

  @Get()
  @ApiOperation({
    summary:
      'Customers with work in a yard month and their packets (read only)',
  })
  list(
    @Query()
    query: {
      q?: string;
      status?: string;
      period?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    return this.service.list(query);
  }

  @Get(':id/export')
  @ApiOperation({ summary: "A generated packet's records as CSV" })
  export(@Param('id') id: string) {
    return this.service.export(id);
  }

  @UseGuards(ManagerGuard)
  @Post('generate')
  @ApiOperation({
    summary:
      "Build (or rebuild) a customer's packet for a month from the records on file",
  })
  async generate(
    @Body() body: { customerId?: string; period?: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.generate(body, await this.actor(user));
  }

  @UseGuards(ManagerGuard)
  @Post(':id/mark-sent')
  @ApiOperation({
    summary:
      'Record that someone sent a generated packet outside the app (no email is sent)',
  })
  async markSent(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.markSent(id, await this.actor(user));
  }
}
