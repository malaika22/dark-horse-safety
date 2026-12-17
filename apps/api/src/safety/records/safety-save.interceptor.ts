import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { from, mergeMap } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { saveChanges } from './safety-store';

/** After a safety write succeeds, saves the records it changed before answering. */
@Injectable()
export class SafetySaveInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const method = context.switchToHttp().getRequest<Request>().method;
    if (method === 'GET' || method === 'HEAD') return next.handle();
    return next.handle().pipe(mergeMap((body: unknown) => from(saveChanges(this.prisma).then(() => body))));
  }
}
