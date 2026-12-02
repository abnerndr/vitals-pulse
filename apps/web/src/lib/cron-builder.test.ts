import { describe, expect, it } from 'vitest';
import { buildCron, CRON_PRESETS, parseCron, switchMode, type BuilderState } from './cron-builder';

const expr = (s: BuilderState) => {
  const r = buildCron(s);
  if (!r.ok) throw new Error(r.reason);
  return r.expression;
};

describe('buildCron', () => {
  it('daily with one or several times sharing a minute', () => {
    expect(expr({ mode: 'daily', times: ['08:30'] })).toBe('30 8 * * *');
    expect(expr({ mode: 'daily', times: ['18:30', '08:30', '08:30'] })).toBe('30 8,18 * * *');
  });

  it('weekly: Seg/Qua/Sex 08:30 (spec example)', () => {
    expect(expr({ mode: 'weekly', days: [5, 1, 3], times: ['08:30'] })).toBe('30 8 * * 1,3,5');
    expect(expr({ mode: 'weekly', days: [0, 6], times: ['00:00'] })).toBe('0 0 * * 0,6');
  });

  it('weekly with all seven days collapses to every day', () => {
    expect(expr({ mode: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], times: ['07:05'] })).toBe(
      '5 7 * * *',
    );
  });

  it('monthly and interval', () => {
    expect(expr({ mode: 'monthly', day: 15, time: '09:45' })).toBe('45 9 15 * *');
    expect(expr({ mode: 'interval', every: 6, minute: 0 })).toBe('0 */6 * * *');
    expect(expr({ mode: 'interval', every: 1, minute: 15 })).toBe('15 * * * *');
  });

  it('rejects states that cannot be built', () => {
    expect(buildCron({ mode: 'daily', times: [] }).ok).toBe(false);
    expect(buildCron({ mode: 'daily', times: ['25:00'] }).ok).toBe(false);
    expect(buildCron({ mode: 'daily', times: ['08:00', '18:30'] }).ok).toBe(false);
    expect(buildCron({ mode: 'weekly', days: [], times: ['08:00'] }).ok).toBe(false);
    expect(buildCron({ mode: 'monthly', day: 31, time: '08:00' }).ok).toBe(false);
    expect(buildCron({ mode: 'monthly', day: 0, time: '08:00' }).ok).toBe(false);
    expect(buildCron({ mode: 'interval', every: 6, minute: 60 }).ok).toBe(false);
    expect(buildCron({ mode: 'advanced', expression: '' }).ok).toBe(false);
    expect(buildCron({ mode: 'advanced', expression: '61 * * * *' }).ok).toBe(false);
    expect(buildCron({ mode: 'advanced', expression: '* * *' }).ok).toBe(false);
  });

  it('advanced normalizes whitespace', () => {
    expect(expr({ mode: 'advanced', expression: '  0   9  * *  1-5 ' })).toBe('0 9 * * 1-5');
  });
});

describe('parseCron', () => {
  it('parses each representable shape', () => {
    expect(parseCron('30 8 * * *')).toEqual({ mode: 'daily', times: ['08:30'] });
    expect(parseCron('30 8,18 * * *')).toEqual({ mode: 'daily', times: ['08:30', '18:30'] });
    expect(parseCron('30 8 * * 1,3,5')).toEqual({
      mode: 'weekly',
      days: [1, 3, 5],
      times: ['08:30'],
    });
    expect(parseCron('0 9 * * 1-5')).toEqual({
      mode: 'weekly',
      days: [1, 2, 3, 4, 5],
      times: ['09:00'],
    });
    expect(parseCron('45 9 15 * *')).toEqual({ mode: 'monthly', day: 15, time: '09:45' });
    expect(parseCron('0 */6 * * *')).toEqual({ mode: 'interval', every: 6, minute: 0 });
    expect(parseCron('15 * * * *')).toEqual({ mode: 'interval', every: 1, minute: 15 });
  });

  it('treats 7 as Sunday and collapses all-days to daily', () => {
    expect(parseCron('0 8 * * 7')).toEqual({ mode: 'weekly', days: [0], times: ['08:00'] });
    expect(parseCron('0 8 * * 0-6')).toEqual({ mode: 'daily', times: ['08:00'] });
    expect(parseCron('0 8 * * 1-7')).toEqual({ mode: 'daily', times: ['08:00'] });
  });

  it('falls back to advanced for anything else', () => {
    for (const e of [
      '*/15 * * * *', // minute step
      '0 */5 * * *', // unsupported interval
      '0 8 1 1 *', // month restriction
      '0 8 31 * *', // day 29-31
      '0 8,18 15 * *', // monthly with several times
      '0 8 1 * 1', // dom + dow
      '0 8-20/2 * * *', // range with step
      '0 8 * * 1/2',
    ]) {
      expect(parseCron(e), e).toEqual({ mode: 'advanced', expression: e });
    }
  });

  it('invalid or empty input becomes advanced and keeps the text', () => {
    expect(parseCron('')).toEqual({ mode: 'advanced', expression: '' });
    expect(parseCron('nope')).toEqual({ mode: 'advanced', expression: 'nope' });
    expect(parseCron('61 8 * * *')).toEqual({ mode: 'advanced', expression: '61 8 * * *' });
  });
});

describe('round trips', () => {
  const states: BuilderState[] = [
    { mode: 'daily', times: ['00:00'] },
    { mode: 'daily', times: ['06:10', '12:10', '23:10'] },
    { mode: 'weekly', days: [1, 3, 5], times: ['08:30'] },
    { mode: 'weekly', days: [0, 6], times: ['10:00', '22:00'] },
    { mode: 'monthly', day: 1, time: '03:00' },
    { mode: 'monthly', day: 28, time: '23:59' },
    { mode: 'interval', every: 2, minute: 5 },
    { mode: 'interval', every: 12, minute: 0 },
  ];
  it.each(states)('build -> parse -> build is stable (%j)', (state) => {
    const built = expr(state);
    const parsed = parseCron(built);
    expect(parsed).toEqual(state);
    expect(expr(parsed)).toBe(built);
  });

  it('presets produce valid expressions that parse back to themselves', () => {
    for (const p of CRON_PRESETS) {
      expect(parseCron(expr(p.state))).toEqual(p.state);
    }
  });
});

describe('switchMode', () => {
  it('keeps time between daily and weekly', () => {
    const next = switchMode({ mode: 'daily', times: ['07:15'] }, 'weekly');
    expect(next).toEqual({ mode: 'weekly', days: [1, 2, 3, 4, 5], times: ['07:15'] });
  });
  it('advanced starts from the current expression', () => {
    expect(switchMode({ mode: 'weekly', days: [1], times: ['08:30'] }, 'advanced')).toEqual({
      mode: 'advanced',
      expression: '30 8 * * 1',
    });
  });
  it('monthly takes the first time and interval its minute', () => {
    expect(switchMode({ mode: 'daily', times: ['09:20', '18:20'] }, 'monthly')).toEqual({
      mode: 'monthly',
      day: 1,
      time: '09:20',
    });
    expect(switchMode({ mode: 'daily', times: ['09:20'] }, 'interval')).toEqual({
      mode: 'interval',
      every: 6,
      minute: 20,
    });
  });
});
