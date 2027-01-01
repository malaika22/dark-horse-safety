import { ArgumentMetadata, BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

function hasNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\u0000');
  if (!value || typeof value !== 'object' || Buffer.isBuffer(value)) return false;
  return Object.values(value).some(hasNul);
}

/** Postgres can't store a null character in text: without this it fails halfway through a save, as a 500. */
@Injectable()
export class NoNulPipe implements PipeTransform {
  transform(value: unknown, { type, metatype }: ArgumentMetadata) {
    if (type !== 'custom' && hasNul(value)) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The text has a character that cannot be saved. Type it again.' });
    }
    // A list where a form's fields belong passes the field checks unread.
    if (type === 'body' && Array.isArray(value) && metatype !== Array) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Send the fields as one object, not as a list.' });
    }
    return value;
  }
}
