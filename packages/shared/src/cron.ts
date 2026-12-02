import { z } from 'zod';

interface FieldSpec {
  min: number;
  max: number;
}

// minute, hour, day-of-month, month, day-of-week (0 and 7 both mean Sunday)
const FIELDS: readonly FieldSpec[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12 },
  { min: 0, max: 7 },
];

const INT = /^\d+$/;

function isValidAtom(atom: string, { min, max }: FieldSpec): boolean {
  const [range, step, ...extra] = atom.split('/');
  if (extra.length > 0 || range === undefined) return false;
  if (step !== undefined && (!INT.test(step) || Number(step) < 1)) return false;

  if (range === '*') return true;

  const [from, to, ...rest] = range.split('-');
  if (rest.length > 0 || from === undefined) return false;
  if (!INT.test(from)) return false;
  const start = Number(from);
  if (start < min || start > max) return false;
  if (to === undefined) return true;
  if (!INT.test(to)) return false;
  const end = Number(to);
  return end >= start && end <= max;
}

/** Syntactic validation of a standard 5-field cron expression (no names, no macros). */
export function isValidCron(expression: string): boolean {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) return false;
  return parts.every((part, i) => {
    const spec = FIELDS[i]!;
    return part.split(',').every((atom) => atom !== '' && isValidAtom(atom, spec));
  });
}

export const cronExpressionSchema = z.string().trim().refine(isValidCron, {
  message:
    'Invalid cron expression (expected 5 fields: minute hour day-of-month month day-of-week)',
});
