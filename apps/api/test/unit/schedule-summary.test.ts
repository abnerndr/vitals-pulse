import { describe, expect, it } from 'vitest';
import { nextRuns, summarizeCron, ticksBetween } from '../../src/services/schedule-summary.js';

const TZ = 'America/Sao_Paulo';

describe('summarizeCron', () => {
  it.each([
    ['30 8 * * 1,3,5', 'Seg, Qua, Sex às 08:30 (America/Sao_Paulo)'],
    ['0 9 * * *', 'Diariamente às 09:00 (America/Sao_Paulo)'],
    ['0 */6 * * *', 'A cada 6 horas'],
    ['0 8 1 * *', 'Mensal, dia 1 às 08:00 (America/Sao_Paulo)'],
    ['*/15 * * * *', 'A cada 15 minutos'],
    ['* * * * *', 'A cada minuto'],
    ['0 * * * *', 'A cada hora'],
    ['5 * * * *', 'A cada hora, no minuto 5'],
    ['0 8 * * 1-5', 'Seg a Sex às 08:00 (America/Sao_Paulo)'],
    ['0 8 * * 0', 'Dom às 08:00 (America/Sao_Paulo)'],
    ['0 8 * * 7,1', 'Seg, Dom às 08:00 (America/Sao_Paulo)'],
    ['5 14 * * 0-6', 'Diariamente às 14:05 (America/Sao_Paulo)'],
    ['0 8 1,15 * *', 'Mensal, dias 1 e 15 às 08:00 (America/Sao_Paulo)'],
    ['15 */4 * * *', 'A cada 4 horas, no minuto 15'],
  ])('%s -> %s', (expr, expected) => {
    expect(summarizeCron(expr, TZ)).toBe(expected);
  });

  it('omits the timezone suffix when none is given', () => {
    expect(summarizeCron('0 9 * * *')).toBe('Diariamente às 09:00');
  });

  it.each(['0 8 * 6 *', '0 8,18 * * *', '0 8 1 * 1', '1-5 8 * * *'])(
    'falls back to Personalizado for %s',
    (expr) => {
      expect(summarizeCron(expr, TZ)).toBe(`Personalizado: ${expr}`);
    },
  );
});

describe('nextRuns', () => {
  it('computes upcoming runs in the given timezone', () => {
    const runs = nextRuns('30 8 * * *', TZ, 3);
    expect(runs).toHaveLength(3);
    for (const r of runs) {
      expect(r.getTime()).toBeGreaterThan(Date.now());
      // 08:30 BRT (UTC-3, no DST) = 11:30 UTC
      expect(r.toISOString().slice(11, 16)).toBe('11:30');
    }
  });
});

describe('ticksBetween', () => {
  const iso = (d: Date[]) => d.map((x) => x.toISOString());

  it('lists every tick from `from` to `to`, inclusive', () => {
    const ticks = ticksBetween(
      '*/15 * * * *',
      TZ,
      new Date('2026-12-08T11:00:00.000Z'), // 08:00 in São Paulo
      new Date('2026-12-08T12:00:00.000Z'),
    );
    expect(iso(ticks)).toEqual([
      '2026-12-08T11:00:00.000Z',
      '2026-12-08T11:15:00.000Z',
      '2026-12-08T11:30:00.000Z',
      '2026-12-08T11:45:00.000Z',
      '2026-12-08T12:00:00.000Z',
    ]);
  });

  it('rounds `from` up to the minute', () => {
    const ticks = ticksBetween(
      '*/15 * * * *',
      TZ,
      new Date('2026-12-08T11:07:30.000Z'),
      new Date('2026-12-08T11:30:00.000Z'),
    );
    expect(iso(ticks)).toEqual(['2026-12-08T11:15:00.000Z', '2026-12-08T11:30:00.000Z']);
  });

  it('one tick per day across the end of daylight saving time', () => {
    const ticks = ticksBetween(
      '30 2 * * *',
      'America/New_York',
      new Date('2026-10-30T00:00:00.000Z'),
      new Date('2026-11-03T00:00:00.000Z'),
    );
    const days = ticks.map((d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }));
    expect(days).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
  });

  it('empty when `from` is after `to`', () => {
    expect(
      ticksBetween(
        '* * * * *',
        TZ,
        new Date('2026-12-08T12:00:00Z'),
        new Date('2026-12-08T11:00:00Z'),
      ),
    ).toEqual([]);
  });
});
