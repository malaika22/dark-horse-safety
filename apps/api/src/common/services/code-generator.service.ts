import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CRM_CODE_PREFIX } from '../utils/code.util';
import { nextCode } from './next-code';

type CodeKind = keyof typeof CRM_CODE_PREFIX;

/** Allocates the next human-readable entity code. */
@Injectable()
export class CodeGeneratorService {
  constructor(private readonly prisma: PrismaService) {}

  next(kind: CodeKind): Promise<string> {
    return nextCode(this.prisma, kind);
  }
}
