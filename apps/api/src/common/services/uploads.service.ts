import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

export type SavedUpload = {
  storagePath: string;
  url: string;
  sizeBytes: number;
  fileName: string;
};

const R2_PREFIX = 'uploads';
const DEFAULT_PUBLIC_BASE =
  'https://pub-d677afd744524026bd18943715cd39ed.r2.dev';

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  csv: 'text/csv',
  txt: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const sha256Hex = (data: Buffer | string) =>
  createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string) =>
  createHmac('sha256', key).update(data).digest();
const encodeRfc3986 = (v: string) =>
  encodeURIComponent(v).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * File storage for every upload (photos, signatures, customer docs, quote attachments).
 *
 * When Cloudflare R2 credentials are set (R2_ACCOUNT_ID, R2_BUCKET,
 * R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) files are PUT to the bucket under
 * `uploads/<folder>/<uuid>-<name>` and the returned URL is the public R2 URL.
 * Without them it falls back to local disk (UPLOADS_DIR) served at /uploads/*.
 * Old `/uploads/...` URLs keep working through the static route.
 */
@Injectable()
export class UploadsService {
  private readonly log = new Logger(UploadsService.name);

  /** True when R2 credentials are configured. */
  r2Enabled() {
    return Boolean(
      process.env.R2_ACCOUNT_ID?.trim() &&
        process.env.R2_BUCKET?.trim() &&
        process.env.R2_ACCESS_KEY_ID?.trim() &&
        process.env.R2_SECRET_ACCESS_KEY?.trim(),
    );
  }

  private publicBase() {
    return (process.env.R2_PUBLIC_BASE_URL?.trim() || DEFAULT_PUBLIC_BASE).replace(
      /\/+$/,
      '',
    );
  }

  private r2Key(storagePath: string) {
    const clean = storagePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean.split('/').some((p) => p === '..')) {
      throw new BadRequestException({
        code: 'INVALID_PATH',
        message: 'Invalid storage path',
      });
    }
    return `${R2_PREFIX}/${clean}`;
  }

  /** Public URL for a stored file. */
  urlFor(storagePath: string) {
    if (!this.r2Enabled()) return `/uploads/${storagePath}`;
    const key = this.r2Key(storagePath)
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    return `${this.publicBase()}/${key}`;
  }

  /** Signed (AWS SigV4) request to the R2 S3 endpoint. No SDK dependency. */
  private async r2Request(
    method: 'PUT' | 'GET' | 'DELETE',
    key: string,
    body?: Buffer,
    contentType?: string,
  ): Promise<Response> {
    const account = process.env.R2_ACCOUNT_ID!.trim();
    const bucket = process.env.R2_BUCKET!.trim();
    const accessKey = process.env.R2_ACCESS_KEY_ID!.trim();
    const secret = process.env.R2_SECRET_ACCESS_KEY!.trim();
    const host = `${account}.r2.cloudflarestorage.com`;
    const canonicalUri = `/${bucket}/${key
      .split('/')
      .map(encodeRfc3986)
      .join('/')}`;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(body ?? '');
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
    const canonicalRequest = [
      method,
      canonicalUri,
      '',
      `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const scope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');
    const kDate = hmac(`AWS4${secret}`, dateStamp);
    const kSigning = hmac(hmac(hmac(kDate, 'auto'), 's3'), 'aws4_request');
    const signature = createHmac('sha256', kSigning)
      .update(stringToSign)
      .digest('hex');
    const headers: Record<string, string> = {
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    if (contentType) headers['Content-Type'] = contentType;
    return fetch(`https://${host}${canonicalUri}`, {
      method,
      headers,
      body: body ? new Uint8Array(body) : undefined,
    });
  }

  private mimeFor(fileName: string, base64: string, hint?: string) {
    if (hint?.trim()) return hint.trim();
    const m = /^data:([^;,]+)[;,]/.exec(base64);
    if (m?.[1]) return m[1];
    const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
    return MIME_BY_EXT[ext] ?? 'application/octet-stream';
  }

  async onModuleInit() {
    if (this.r2Enabled()) {
      this.log.log(
        `Uploads go to Cloudflare R2 bucket ${process.env.R2_BUCKET} (public ${this.publicBase()})`,
      );
    } else {
      this.log.warn(
        'R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY not set. Uploads fall back to local disk.',
      );
    }
  }

  root() {
    return (
      process.env.UPLOADS_DIR?.trim() || path.join(process.cwd(), 'uploads')
    );
  }

  absolute(storagePath: string) {
    const normalized = storagePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const absolute = path.resolve(this.root(), normalized);
    const rootResolved = path.resolve(this.root());
    if (
      absolute !== rootResolved &&
      !absolute.startsWith(rootResolved + path.sep)
    ) {
      throw new BadRequestException({
        code: 'INVALID_PATH',
        message: 'Invalid storage path',
      });
    }
    return absolute;
  }

  sanitizeFileName(fileName: string) {
    return (
      fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180) || 'file'
    );
  }

  /** Allow only safe relative folder segments (no ..). */
  sanitizeFolder(folder: string) {
    const cleaned = folder
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => s !== '.' && s !== '..')
      .map((s) => s.replace(/[^a-zA-Z0-9._-]/g, '_'))
      .join('/');
    if (!cleaned) {
      throw new BadRequestException({
        code: 'INVALID_FOLDER',
        message: 'Enter an upload folder.',
      });
    }
    return cleaned;
  }

  decodeBase64(contentBase64: string): Buffer {
    const raw = contentBase64.includes(',')
      ? contentBase64.split(',').pop()!
      : contentBase64;
    let buffer: Buffer;
    try {
      buffer = Buffer.from(raw, 'base64');
    } catch {
      throw new BadRequestException({
        code: 'INVALID_BASE64',
        message: 'contentBase64 is not valid base64',
      });
    }
    if (!buffer.length) {
      throw new BadRequestException({
        code: 'EMPTY_FILE',
        message: 'File content is empty',
      });
    }
    return buffer;
  }

  async saveBase64(opts: {
    folder: string;
    fileName: string;
    contentBase64: string;
    mimeType?: string;
  }): Promise<SavedUpload> {
    const folder = this.sanitizeFolder(opts.folder);
    const buffer = this.decodeBase64(opts.contentBase64);
    const safeName = this.sanitizeFileName(opts.fileName);
    const storagePath = path
      .join(folder, `${randomUUID()}-${safeName}`)
      .replace(/\\/g, '/');
    if (this.r2Enabled()) {
      const res = await this.r2Request(
        'PUT',
        this.r2Key(storagePath),
        buffer,
        this.mimeFor(opts.fileName, opts.contentBase64, opts.mimeType),
      );
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        this.log.error(`R2 upload failed (${res.status}): ${detail}`);
        throw new BadRequestException({
          code: 'UPLOAD_FAILED',
          message: 'Could not store the file. Try again.',
        });
      }
    } else {
      const absolute = this.absolute(storagePath);
      await fs.mkdir(path.dirname(absolute), { recursive: true });
      await fs.writeFile(absolute, buffer);
    }
    return {
      storagePath,
      url: this.urlFor(storagePath),
      sizeBytes: buffer.length,
      fileName: opts.fileName,
    };
  }

  async deleteIfExists(storagePath: string) {
    if (this.r2Enabled()) {
      try {
        await this.r2Request('DELETE', this.r2Key(storagePath));
      } catch {
        // object may already be missing
      }
    }
    try {
      await fs.unlink(this.absolute(storagePath));
    } catch {
      // file may already be missing
    }
  }

  /** Read a stored file (R2 first, then legacy local disk). */
  async read(storagePath: string): Promise<Buffer> {
    if (this.r2Enabled()) {
      try {
        const res = await this.r2Request('GET', this.r2Key(storagePath));
        if (res.ok) return Buffer.from(await res.arrayBuffer());
      } catch {
        // fall through to local copy
      }
    }
    return fs.readFile(this.absolute(storagePath));
  }
}
