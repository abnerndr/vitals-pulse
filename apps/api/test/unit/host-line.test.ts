import { describe, expect, it } from 'vitest';
import { hostLineScore } from '../../src/services/queue/locks.js';

describe('hostLineScore (order of the jobs waiting for one site)', () => {
  it('a manual run comes before every cron tick, whatever its age', () => {
    const manual = hostLineScore({ trigger: 'MANUAL', scheduledFor: null }, Date.UTC(2030, 0, 1));
    const oldTick = hostLineScore({ trigger: 'CRON', scheduledFor: '2020-01-01T08:00:00.000Z' }, 0);
    expect(manual).toBeLessThan(oldTick);
  });

  it('manual runs keep their click order; cron ticks their scheduledFor order', () => {
    const first = hostLineScore({ trigger: 'MANUAL', scheduledFor: null }, 1_000);
    const second = hostLineScore({ trigger: 'MANUAL', scheduledFor: null }, 2_000);
    expect(first).toBeLessThan(second);
    const t0745 = hostLineScore(
      { trigger: 'CRON', scheduledFor: '2026-12-08T07:45:00.000Z' },
      9e12,
    );
    const t0800 = hostLineScore({ trigger: 'CRON', scheduledFor: '2026-12-08T08:00:00.000Z' }, 0);
    expect(t0745).toBeLessThan(t0800);
    expect(Number.isSafeInteger(t0800)).toBe(true);
  });
});
