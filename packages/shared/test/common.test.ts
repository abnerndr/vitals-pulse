import { describe, expect, it } from 'vitest';
import { httpUrlSchema, slugSchema, timezoneSchema } from '../src/common.js';

describe('httpUrlSchema', () => {
  it.each([
    'http://example.com',
    'https://example.com/path?q=1#x',
    'https://sub.example.com:8443/',
  ])('accepts %s', (u) => expect(httpUrlSchema.safeParse(u).success).toBe(true));
  it.each([
    'ftp://example.com',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'example.com',
    '',
    'data:text/html,hi',
    'https://',
  ])('rejects %j', (u) => expect(httpUrlSchema.safeParse(u).success).toBe(false));
});

describe('timezoneSchema', () => {
  it('accepts IANA zones', () => {
    expect(timezoneSchema.safeParse('America/Sao_Paulo').success).toBe(true);
    expect(timezoneSchema.safeParse('UTC').success).toBe(true);
  });
  it('rejects bogus zones', () => {
    expect(timezoneSchema.safeParse('Mars/Olympus').success).toBe(false);
    expect(timezoneSchema.safeParse('').success).toBe(false);
  });
});

describe('slugSchema', () => {
  it('accepts kebab slugs', () => {
    expect(slugSchema.safeParse('meu-ecommerce').success).toBe(true);
    expect(slugSchema.safeParse('a1').success).toBe(true);
  });
  it.each(['Meu', 'a_b', '-a', 'a-', 'a--b', '', 'a b'])('rejects %j', (s) =>
    expect(slugSchema.safeParse(s).success).toBe(false),
  );
});
