import { describe, expect, it } from 'vitest';
import { safeNext } from './safe-next';

describe('safeNext', () => {
  it('keeps same-origin paths with query', () => {
    expect(safeNext('/projects/a?tab=items')).toBe('/projects/a?tab=items');
    expect(safeNext('/')).toBe('/');
  });

  it('falls back to / for empty values', () => {
    expect(safeNext(null)).toBe('/');
    expect(safeNext(undefined)).toBe('/');
    expect(safeNext('')).toBe('/');
  });

  it('rejects absolute and protocol-relative URLs', () => {
    expect(safeNext('https://evil.com')).toBe('/');
    expect(safeNext('//evil.com')).toBe('/');
    expect(safeNext('javascript:alert(1)')).toBe('/');
    expect(safeNext('projects')).toBe('/');
  });

  it('rejects backslashes and control characters', () => {
    expect(safeNext('/\\evil.com')).toBe('/');
    expect(safeNext('/a\\b')).toBe('/');
    expect(safeNext('/a\nb')).toBe('/');
    expect(safeNext('/a\tb')).toBe('/');
    expect(safeNext('/a\u0000b')).toBe('/');
  });
});
