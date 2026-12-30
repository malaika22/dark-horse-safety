import { BadRequestException, Controller, Get, Module, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { AssetsModule } from '../assets/assets.module';
import { ReadinessService } from './readiness.service';

class ReadinessQuery {
  @IsOptional() @IsString() @MaxLength(80) truck?: string;
  @IsOptional() @IsString() @MaxLength(80) asset?: string;
}

@ApiTags('fleet-readiness')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('fleet/readiness')
export class ReadinessController {
  constructor(private readonly service: ReadinessService) {}

  @Get()
  @ApiOperation({ summary: 'Can this truck, or this item, go out? Block, Warning, Not checked or OK, each with a sentence and a link' })
  readiness(@Query() query: ReadinessQuery) {
    if (!query.truck?.trim() && !query.asset?.trim()) throw new BadRequestException('Say which truck or which asset.');
    return this.service.answer(query);
  }
}

@Module({ imports: [AssetsModule], controllers: [ReadinessController], providers: [ReadinessService], exports: [ReadinessService] })
export class ReadinessModule {}
