import { describe, expect, it } from 'vitest';
import { issueFieldName } from './api';

describe('issueFieldName', () => {
  it('reads joined string paths and takes the head', () => {
    expect(issueFieldName([{ path: 'url', message: 'x' }])).toBe('url');
    expect(issueFieldName([{ path: 'a.b', message: 'x' }])).toBe('a');
  });
  it('tolerates array paths and skips empty ones', () => {
    expect(
      issueFieldName([
        { path: [], message: 'x' },
        { path: ['cronExpression', 0], message: 'y' },
      ]),
    ).toBe('cronExpression');
    expect(issueFieldName([{ message: 'x' }, { path: '', message: 'y' }])).toBeUndefined();
    expect(issueFieldName([])).toBeUndefined();
  });
});
