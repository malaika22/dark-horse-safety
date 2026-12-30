import { BadRequestException, Body, Controller, Get, Injectable, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import { AdminGuard } from '../../auth/guards/admin.guard';
import { JwtAuthGuard } from '../../auth/guards/auth.guards';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { GLOBAL_DEFAULTS } from '../../settings/settings.defaults';
import { RESPONSE_MINUTES } from './response-window';
import { CHECK_SETTINGS, LEVEL_WORDS, LEVELS, levelsFrom, levelsOf, SETTING_IDS, type Level, type SettingId } from './check-levels';

/** The history of these settings: /history/SETTING/dispatch-checks. */
const HISTORY_ID = 'dispatch-checks';

export class CheckLevelDto {
  @ApiProperty({ enum: SETTING_IDS })
  @IsIn(SETTING_IDS)
  id!: SettingId;

  @ApiProperty({ enum: LEVELS })
  @IsIn(LEVELS)
  level!: Level;
}

export class ResponseTimeDto {
  @ApiProperty({ description: 'Minutes a technician has to answer a posted job; 0 for no limit', example: RESPONSE_MINUTES })
  @IsInt()
  @Min(0)
  @Max(7 * 1440)
  minutes!: number;
}

const timeWords = (minutes: number) => (!minutes ? 'no limit' : minutes % 60 ? `${minutes} minutes` : `${minutes / 60} hour${minutes === 60 ? '' : 's'}`);

@Injectable()
export class CheckSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
  ) {}

  async list() {
    const row = await this.prisma.globalDefaults.findUnique({ where: { id: 'default' }, select: { dispatchChecks: true, dispatchResponseMinutes: true } });
    const levels = levelsFrom(row?.dispatchChecks);
    return {
      data: {
        /** Minutes a technician has to answer a posted job. 0: no limit. */
        responseMinutes: row?.dispatchResponseMinutes ?? RESPONSE_MINUTES,
        items: CHECK_SETTINGS.map(({ id, label, standard, ...one }) => ({ id, label, note: 'note' in one ? one.note : null, level: levels[id], standard, levels: levelsOf(id) })),
      },
    };
  }

  async set({ id, level }: CheckLevelDto, user: AuthUser) {
    const { label } = CHECK_SETTINGS.find((one) => one.id === id)!;
    if (!levelsOf(id).includes(level)) throw new BadRequestException({ code: 'LEVEL_NOT_POSSIBLE', message: `"${label}" can't be set to ${LEVEL_WORDS[level].toLowerCase()}.` });
    await this.prisma.$transaction(async (tx) => {
      // The row may not be there yet. Locked, so of two admins at once neither undoes the other's change.
      await tx.globalDefaults.upsert({ where: { id: 'default' }, update: {}, create: GLOBAL_DEFAULTS });
      const [row] = await tx.$queryRaw<Array<{ dispatchChecks: unknown }>>`SELECT "dispatchChecks" FROM "GlobalDefaults" WHERE id = 'default' FOR UPDATE`;
      const before = levelsFrom(row.dispatchChecks);
      if (before[id] === level) return;
      await tx.globalDefaults.update({ where: { id: 'default' }, data: { dispatchChecks: { ...before, [id]: level } } });
      await this.events.record(tx, { type: 'SETTING', id: HISTORY_ID, action: 'SETTING_CHANGED', old: { level: LEVEL_WORDS[before[id]] }, new: { check: label, level: LEVEL_WORDS[level] }, user });
    });
    return this.list();
  }

  /** For jobs posted from now on; those already sent keep their time. */
  async setResponseTime({ minutes }: ResponseTimeDto, user: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await tx.globalDefaults.upsert({ where: { id: 'default' }, update: {}, create: GLOBAL_DEFAULTS });
      const [row] = await tx.$queryRaw<Array<{ minutes: number }>>`SELECT "dispatchResponseMinutes" AS minutes FROM "GlobalDefaults" WHERE id = 'default' FOR UPDATE`;
      if (row.minutes === minutes) return;
      await tx.globalDefaults.update({ where: { id: 'default' }, data: { dispatchResponseMinutes: minutes } });
      await this.events.record(tx, { type: 'SETTING', id: HISTORY_ID, action: 'SETTING_CHANGED', old: { level: timeWords(row.minutes) }, new: { check: 'Time to answer a posted job', level: timeWords(minutes) }, user });
    });
    return this.list();
  }
}

@ApiTags('settings')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('settings/dispatch-checks')
export class CheckSettingsController {
  constructor(private readonly settings: CheckSettingsService) {}

  @Get()
  @ApiOperation({ summary: 'What each check does when somebody is put on a job: off, warn or block' })
  list() {
    return this.settings.list();
  }

  @UseGuards(AdminGuard)
  @Patch()
  @ApiOperation({ summary: 'Set one check to off, warn or block' })
  set(@Body() dto: CheckLevelDto, @CurrentUser() user: AuthUser) {
    return this.settings.set(dto, user);
  }

  @UseGuards(AdminGuard)
  @Patch('response-time')
  @ApiOperation({ summary: 'Set how long a technician has to answer a posted job' })
  setResponseTime(@Body() dto: ResponseTimeDto, @CurrentUser() user: AuthUser) {
    return this.settings.setResponseTime(dto, user);
  }
}
