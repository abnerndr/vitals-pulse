import { z } from 'zod';

export const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

/** Syntactic check only: http/https scheme with a host. SSRF/DNS checks live in the API. */
export const httpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
      } catch {
        return false;
      }
    },
    { message: 'URL must be a valid http or https URL' },
  );

export function isValidTimezone(tz: string): boolean {
  if (tz === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z
  .string()
  .trim()
  .refine(isValidTimezone, { message: 'Invalid IANA timezone' });

export const slugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase letters, digits and single hyphens');

export const idSchema = z.string().min(1);

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email());
