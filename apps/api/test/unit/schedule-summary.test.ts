import { describe, expect, it } from 'vitest';
import { nextRuns, summarizeCron } from '../../src/services/schedule-summary.js';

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
