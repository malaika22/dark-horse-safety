import { ArgumentMetadata, BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

// The Safety bodies are plain types, which the global ValidationPipe doesn't check. Any field not named here is text.
const YES_NO = new Set(['recordable', 'privacy', 'atRisk', 'reack', 'complete', 'fatality', 'paused']);
const COUNTS = new Set(['daysAway', 'daysRestricted', 'expected']);
const TEXT_LISTS = new Set(['employees', 'witnesses', 'recipients', 'columns', 'filters']);
const ROW_LISTS = new Set(['actions', 'whys', 'photos', 'documents']);

const isRow = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function field(name: string, value: unknown) {
  const refuse = (what: string): never => {
    throw new BadRequestException(`${name} must be ${what}.`);
  };
  if (YES_NO.has(name)) return typeof value === 'boolean' ? value : refuse('true or false');
  if (COUNTS.has(name)) {
    if (value === '') return undefined;
    const count = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
    return Number.isInteger(count) && count >= 0 ? count : refuse('a whole number, 0 or more');
  }
  if (TEXT_LISTS.has(name)) {
    return Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : refuse('a list of text');
  }
  if (ROW_LISTS.has(name)) {
    const fits = (row: unknown) => isRow(row) && Object.values(row).every((cell) => cell == null || typeof cell === 'string');
    return Array.isArray(value) && value.every(fits) ? (value as unknown[]) : refuse('a list of rows of text');
  }
  return typeof value === 'string' ? value : refuse('text');
}

/** Checks the untyped queries and bodies of the Safety routes, so a wrong type is a clear 400 and is never stored. DTO classes pass through. */
@Injectable()
export class SafetyInputPipe implements PipeTransform {
  transform(value: unknown, { type, metatype, data }: ArgumentMetadata) {
    if (data || (type !== 'body' && type !== 'query') || (metatype && metatype !== Object)) return value;
    if (type === 'query') {
      for (const [name, item] of Object.entries(value ?? {})) {
        if (item !== undefined && typeof item !== 'string') throw new BadRequestException(`${name} must be a single value.`);
      }
      return value;
    }
    if (value === undefined || value === null) return {};
    if (!isRow(value)) throw new BadRequestException('The request body must be an object.');
    // An empty (null) field is the same as one left out.
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== null && item !== undefined)
        .map(([name, item]) => [name, field(name, item)]),
    );
  }
}
