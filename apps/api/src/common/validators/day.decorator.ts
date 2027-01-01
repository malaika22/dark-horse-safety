import { ValidateBy, ValidateIf } from 'class-validator';

/** A day that exists, as YYYY-MM-DD. `new Date('2027-02-30')` quietly reads as March 2, or fails later in the database. */
export function isRealDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export const IsDay = () =>
  ValidateBy({
    name: 'isDay',
    validator: { validate: isRealDay, defaultMessage: () => '$property must be a real date (YYYY-MM-DD)' },
  });

/** Left out, null and "" are fine: they leave the date as it is or clear it. */
export function IsOptionalDay(): PropertyDecorator {
  return (target, key) => {
    ValidateIf((_, value) => value !== undefined && value !== null && value !== '')(target, key);
    IsDay()(target, key);
  };
}

/** May be left out, but not sent as null: for columns that always hold a value. */
export const IsLeftOutOrSet = () => ValidateIf((_, value) => value !== undefined);
