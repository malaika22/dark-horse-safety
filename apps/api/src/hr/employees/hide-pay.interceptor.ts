import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { from, map, switchMap } from 'rxjs';
import { isAdmin } from '../../auth/guards/admin.guard';
import { PrismaService } from '../../prisma/prisma.service';

// Restricted inputs (pay rate, personal phone, address, birth date, emergency phone, card): admins only.
const PAY_INPUTS = [
  'payRate',
  'payRateEffectiveDate',
  'newPayRate',
  'phone',
  'homeAddress',
  'dateOfBirth',
  'emergencyContactPhone',
  'cardLast4',
];

/** Pay data is for admins only: drop pay rate and its history from responses, and ignore restricted edits, for anyone else. */
export function hidePay(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hidePay);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'payRate') out[key] = null;
    else if (key === 'payHistory') out[key] = [];
    else out[key] = key === 'data' || key === 'items' ? hidePay(inner) : inner;
  }
  return out;
}

@Injectable()
export class HidePayInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: { id: string }; body?: Record<string, unknown> }>();
    return from(isAdmin(this.prisma, request.user?.id)).pipe(
      switchMap((admin) => {
        if (!admin && request.body && typeof request.body === 'object') {
          for (const key of PAY_INPUTS) delete request.body[key];
        }
        return next
          .handle()
          .pipe(map((result: unknown) => (admin ? result : hidePay(result))));
      }),
    );
  }
}
