import { ConfigService } from '@nestjs/config';

export function requireEnv(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new Error(`${key} is not set — refusing to start.`);
  }
  return value;
}

export function requireSecret(
  config: ConfigService,
  key: string,
  minLength = 32,
): string {
  const value = requireEnv(config, key);
  if (value.length < minLength) {
    throw new Error(
      `${key} must be at least ${minLength} characters — refusing to start.`,
    );
  }
  return value;
}
