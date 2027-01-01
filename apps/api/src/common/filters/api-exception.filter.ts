import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload =
        typeof body === 'string'
          ? { code: 'INTERNAL_ERROR', message: body }
          : (body as Record<string, unknown>);

      const code =
        (payload.code as string) ??
        (status === 401
          ? 'UNAUTHORIZED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 429
                ? 'RATE_LIMITED'
                : status === 409
                  ? 'CONFLICT'
                : status === 423
                  ? 'ACCOUNT_LOCKED'
                  : status === 400
                    ? 'VALIDATION_ERROR'
                    : 'INTERNAL_ERROR');

      return response.status(status).json({
        error: {
          code,
          message: (payload.message as string) ?? exception.message,
          details: payload.details,
          attemptsLeft: payload.attemptsLeft,
          lockedUntil: payload.lockedUntil,
          lockDurationMinutes: payload.lockDurationMinutes,
          maxLoginAttempts: payload.maxLoginAttempts,
        },
      });
    }

    // The body named a record that isn't there (a deleted rep, customer, site…): the sender's mistake, not a crash.
    if (exception instanceof Prisma.PrismaClientKnownRequestError && exception.code === 'P2003') {
      return response.status(HttpStatus.BAD_REQUEST).json({
        error: {
          code: 'RELATED_RECORD',
          message: 'A linked record (customer, contact, location or rep) could not be found, or is still in use. Reload and try again.',
        },
      });
    }

    // Someone else deleted it between the check and the save.
    if (exception instanceof Prisma.PrismaClientKnownRequestError && exception.code === 'P2025') {
      return response.status(HttpStatus.NOT_FOUND).json({
        error: { code: 'NOT_FOUND', message: 'This record no longer exists. Reload and try again.' },
      });
    }

    console.error(exception);
    return response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
      },
    });
  }
}
