import { describe, expect, it } from 'vitest';
import { scoreBand } from './score';

describe('scoreBand', () => {
  it('maps scores to Lighthouse bands', () => {
    expect(scoreBand(100)).toBe('good');
    expect(scoreBand(90)).toBe('good');
    expect(scoreBand(89)).toBe('average');
    expect(scoreBand(50)).toBe('average');
    expect(scoreBand(49)).toBe('poor');
    expect(scoreBand(0)).toBe('poor');
  });
  it('returns null when there is no score', () => {
    expect(scoreBand(null)).toBeNull();
    expect(scoreBand(undefined)).toBeNull();
  });
});
