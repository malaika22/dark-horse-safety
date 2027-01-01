import { BadRequestException } from '@nestjs/common';

/** A filter value from the address bar as the enum value it names; anything else is a 400, not a database error. */
export function knownValue<T extends string>(value: string, allowed: Record<string, T>, what: string): T {
  const found = Object.values(allowed).find((v) => v === value.trim().toUpperCase());
  if (!found) throw new BadRequestException(`Unknown ${what}: ${value.slice(0, 40)}`);
  return found;
}
