import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { from, mergeMap } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { readyForChanges, saveChanges } from './safety-store';

/** Holds a safety write until the records are loaded. After a safety write succeeds, saves the records it changed before answering. */
@Injectable()
export class SafetySaveInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const method = context.switchToHttp().getRequest<Request>().method;
    if (method === 'GET' || method === 'HEAD') return next.handle();
    return from(readyForChanges()).pipe(
      mergeMap(() => next.handle()),
      mergeMap((body: unknown) => from(saveChanges(this.prisma).then(() => body))),
    );
  }
}
