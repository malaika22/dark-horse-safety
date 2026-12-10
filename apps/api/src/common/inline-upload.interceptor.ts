import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { UploadsService } from './services/uploads.service';

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
};

const DATA_URL = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i;
/** Fields that are already consumed as raw payloads by their own services. */
const SKIP_KEYS = new Set(['contentBase64']);

/**
 * Safety net for every JSON write: any inline `data:<image|pdf>;base64,...` string
 * in a request body (logos, contact photos, fleet photos, photo arrays, ...) is
 * uploaded to storage (Cloudflare R2) and replaced with its public URL, so the
 * database never stores image bytes.
 */
@Injectable()
export class InlineUploadInterceptor implements NestInterceptor {
  constructor(private readonly uploads: UploadsService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<{ body?: unknown; method?: string }>();
      if (req.body && typeof req.body === 'object' && req.method !== 'GET') {
        await this.walk(req.body as Record<string, unknown>, new Map(), 0);
      }
    }
    return next.handle();
  }

  private async convert(value: string, cache: Map<string, string>) {
    const match = DATA_URL.exec(value);
    if (!match) return value;
    const mime = match[1]!.toLowerCase();
    if (!mime.startsWith('image/') && mime !== 'application/pdf') return value;
    const cached = cache.get(value);
    if (cached) return cached;
    const month = new Date().toISOString().slice(0, 7);
    const saved = await this.uploads.saveBase64({
      folder: `inline/${month}`,
      fileName: `file.${EXT_BY_MIME[mime] ?? 'bin'}`,
      contentBase64: value,
      mimeType: mime,
    });
    cache.set(value, saved.url);
    return saved.url;
  }

  private async walk(node: unknown, cache: Map<string, string>, depth: number) {
    if (depth > 8 || !node || typeof node !== 'object') return;
    const holder = node as Record<string, unknown>;
    for (const key of Object.keys(holder)) {
      if (SKIP_KEYS.has(key)) continue;
      const v = holder[key];
      if (typeof v === 'string') {
        if (v.length > 64 && v.startsWith('data:')) holder[key] = await this.convert(v, cache);
      } else if (v && typeof v === 'object') {
        await this.walk(v, cache, depth + 1);
      }
    }
  }
}
