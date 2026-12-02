import { describe, expect, it } from 'vitest';
import { cronExpressionSchema, isValidCron } from '../src/cron.js';

describe('isValidCron', () => {
  it.each([
    '* * * * *',
    '0 8 * * 1-5',
    '30 8 * * 1,3,5',
    '*/15 * * * *',
    '0 0 1 1 *',
    '0 9-17/2 * * *',
    '5-10/2 * * * *',
    '0 0 * * 7',
    '0 0 * * 0',
    '0 8 1,15 * *',
    '0 0 31 12 *',
    '10/5 * * * *',
  ])('accepts %s', (expr) => {
    expect(isValidCron(expr)).toBe(true);
  });

  it.each([
    '',
    '* * * *',
    '* * * * * *',
    '60 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    '* * 32 * *',
    '* * * 0 *',
    '* * * 13 *',
    '* * * * 8',
    '*/0 * * * *',
    '5-1 * * * *',
    '1,,2 * * * *',
    '1- * * * *',
    'a * * * *',
    '*/x * * * *',
    '-1 * * * *',
    '1.5 * * * *',
  ])('rejects %j', (expr) => {
    expect(isValidCron(expr)).toBe(false);
  });

  it('tolerates surrounding/multiple whitespace', () => {
    expect(isValidCron('  0   8 * * *  ')).toBe(true);
  });

  it('schema trims and reports an error message', () => {
    expect(cronExpressionSchema.parse(' 0 8 * * * ')).toBe('0 8 * * *');
    const r = cronExpressionSchema.safeParse('nope');
    expect(r.success).toBe(false);
  });
});
