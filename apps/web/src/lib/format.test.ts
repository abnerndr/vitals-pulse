import { describe, expect, it } from 'vitest';
import {
  formatBucket,
  formatBytes,
  formatCls,
  formatDate,
  formatDateTime,
  formatDateTimeInZone,
  formatDayMonth,
  formatMs,
  formatNumber,
  formatPercent,
  formatRelative,
  formatScoreRange,
  formatSigned,
  ratioOf,
} from './format';

describe('formatNumber', () => {
  it('uses pt-BR grouping', () => {
    expect(formatNumber(25000)).toBe('25.000');
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1234567)).toBe('1.234.567');
  });
});

describe('formatPercent', () => {
  it('formats ratios with pt-BR decimal comma', () => {
    expect(formatPercent(0.125).replace(/\s/g, '')).toBe('12,5%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(1)).toBe('100%');
  });
});

describe('ratioOf', () => {
  it('clamps and guards against zero totals', () => {
    expect(ratioOf(5, 10)).toBe(0.5);
    expect(ratioOf(30, 10)).toBe(1);
    expect(ratioOf(-1, 10)).toBe(0);
    expect(ratioOf(5, 0)).toBe(0);
  });
});

describe('formatDayMonth', () => {
  it('converts ISO dates to dd/MM', () => {
    expect(formatDayMonth('2026-12-02')).toBe('02/12');
    expect(formatDayMonth('2026-01-31T00:00:00.000Z')).toBe('31/01');
  });
  it('returns the input when it is not an ISO date', () => {
    expect(formatDayMonth('abc')).toBe('abc');
  });
});

describe('formatMs', () => {
  it('uses seconds from 1000 ms and ms below', () => {
    expect(formatMs(1800)).toBe('1,8 s');
    expect(formatMs(1000)).toBe('1 s');
    expect(formatMs(2540)).toBe('2,5 s');
    expect(formatMs(999.6)).toBe('1000 ms');
    expect(formatMs(320)).toBe('320 ms');
    expect(formatMs(0)).toBe('0 ms');
  });
  it('shows a dash without a value', () => {
    expect(formatMs(null)).toBe('—');
    expect(formatMs(undefined)).toBe('—');
  });
});

describe('formatCls', () => {
  it('keeps 2 to 3 decimals', () => {
    expect(formatCls(0.1)).toBe('0,10');
    expect(formatCls(0.0453)).toBe('0,045');
    expect(formatCls(0)).toBe('0,00');
    expect(formatCls(null)).toBe('—');
  });
});

describe('formatSigned', () => {
  it('signs non-zero differences', () => {
    expect(formatSigned(1.24)).toBe('+1,2');
    expect(formatSigned(-3)).toBe('-3');
    expect(formatSigned(0)).toBe('0');
    expect(formatSigned(0.01)).toBe('0');
  });
});

describe('formatBucket', () => {
  it('formats by granularity without timezone shifts', () => {
    expect(formatBucket('2026-12-01', 'day')).toBe('01/12');
    expect(formatBucket('2026-11-30', 'week')).toBe('sem 30/11');
    expect(formatBucket('2026-12-01', 'month')).toBe('dez/26');
    expect(formatBucket('2026-01-01', 'month')).toBe('jan/26');
  });
});

describe('formatDate / formatDateTime', () => {
  it('formats ISO dates as dd/MM/yyyy', () => {
    expect(formatDate('2026-12-02')).toBe('02/12/2026');
  });
  it('renders instants in Sao Paulo time', () => {
    expect(formatDateTime('2026-12-02T01:30:00.000Z')).toBe('01/12/2026 22:30');
  });
});

describe('formatBytes / formatRelative / formatDateTimeInZone', () => {
  it('formats bytes in pt-BR', () => {
    expect(formatBytes(340)).toBe('340 B');
    expect(formatBytes(1536)).toBe('1,5 KB');
    expect(formatBytes(2_400_000)).toBe('2,3 MB');
    expect(formatBytes(null)).toBe('—');
  });
  it('formats relative time', () => {
    const now = Date.parse('2026-12-02T12:00:00Z');
    expect(formatRelative('2026-12-02T15:00:00Z', now)).toBe('em 3 horas');
    expect(formatRelative('2026-12-02T11:55:00Z', now)).toBe('há 5 minutos');
    expect(formatRelative('2026-12-05T12:00:00Z', now)).toBe('em 3 dias');
  });
  it('formats an instant in the given timezone', () => {
    const s = formatDateTimeInZone('2026-12-02T11:30:00Z', 'America/Sao_Paulo');
    expect(s).toContain('08:30');
    expect(s).toContain('02/12');
  });
});

describe('formatScoreRange', () => {
  it('shows the sample range, or a dash for single-sample and older runs', () => {
    expect(formatScoreRange({ min: 58, max: 67 })).toBe('58–67');
    expect(formatScoreRange({ min: 57.6, max: 66.5 })).toBe('58–67');
    expect(formatScoreRange(null)).toBe('—');
  });
});
