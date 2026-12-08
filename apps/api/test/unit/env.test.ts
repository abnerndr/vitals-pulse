import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const base = {
  DATABASE_URL: 'postgresql://x',
  JWT_SECRET: 'x'.repeat(32),
  WEB_ORIGIN: 'http://localhost:3000',
  REDIS_URL: 'redis://localhost:6379',
};

describe('loadEnv', () => {
  it('applies defaults and treats empty COOKIE_DOMAIN as unset', () => {
    const env = loadEnv({ ...base, COOKIE_DOMAIN: '' });
    expect(env).toMatchObject({ PORT: 3333, NODE_ENV: 'development', COOKIE_DOMAIN: undefined });
  });
  it('rejects a short JWT_SECRET and missing vars', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({})).toThrow(/Invalid environment/);
  });
});

describe('PSI_API_BASE_URL', () => {
  it('is optional and empty means unset', () => {
    expect(loadEnv(base).PSI_API_BASE_URL).toBeUndefined();
    expect(loadEnv({ ...base, PSI_API_BASE_URL: ' ' }).PSI_API_BASE_URL).toBeUndefined();
  });
  it('accepts an http(s) URL in development and rejects garbage or other schemes', () => {
    expect(
      loadEnv({ ...base, PSI_API_BASE_URL: 'http://localhost:4010/psi' }).PSI_API_BASE_URL,
    ).toBe('http://localhost:4010/psi');
    expect(() => loadEnv({ ...base, PSI_API_BASE_URL: 'not a url' })).toThrow(/PSI_API_BASE_URL/);
    expect(() => loadEnv({ ...base, PSI_API_BASE_URL: 'ftp://x.test/psi' })).toThrow(
      /PSI_API_BASE_URL/,
    );
  });
  it('is rejected in production with a clear error', () => {
    expect(() =>
      loadEnv({ ...base, NODE_ENV: 'production', PSI_API_BASE_URL: 'https://evil.test/psi' }),
    ).toThrow(/PSI_API_BASE_URL.*not allowed in production/);
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', PSI_API_BASE_URL: '' })).not.toThrow();
  });
});

describe('production hardening', () => {
  it('rejects the .env.example JWT_SECRET placeholder in production only', () => {
    const secret = 'replace-with-a-long-random-string-min-32-chars';
    expect(() => loadEnv({ ...base, JWT_SECRET: secret, NODE_ENV: 'production' })).toThrow(
      /placeholder/,
    );
    expect(() => loadEnv({ ...base, JWT_SECRET: secret, NODE_ENV: 'development' })).not.toThrow();
  });
  it('parses TRUST_PROXY as boolean or hop count (default false)', () => {
    expect(loadEnv(base).TRUST_PROXY).toBe(false);
    expect(loadEnv({ ...base, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(loadEnv({ ...base, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
  });
  it('rejects an invalid TRUST_PROXY (only true, false or a positive integer)', () => {
    expect(loadEnv({ ...base, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false);
    expect(loadEnv({ ...base, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    for (const bad of ['yes', '0', '-1', '1.5', 'TRUE', '10.0.0.1']) {
      expect(() => loadEnv({ ...base, TRUST_PROXY: bad })).toThrow(/TRUST_PROXY/);
    }
  });
  it('normalizes WEB_ORIGIN to a bare origin', () => {
    expect(loadEnv({ ...base, WEB_ORIGIN: 'https://App.example.com/' }).WEB_ORIGIN).toBe(
      'https://app.example.com',
    );
    expect(loadEnv({ ...base, WEB_ORIGIN: 'http://localhost:3000/some/path?x=1' }).WEB_ORIGIN).toBe(
      'http://localhost:3000',
    );
    expect(() => loadEnv({ ...base, WEB_ORIGIN: 'nope' })).toThrow(/WEB_ORIGIN/);
  });
  it('parses MCP_ALLOWED_ORIGINS as a normalized comma list (default empty)', () => {
    expect(loadEnv(base).MCP_ALLOWED_ORIGINS).toEqual([]);
    expect(loadEnv({ ...base, MCP_ALLOWED_ORIGINS: '' }).MCP_ALLOWED_ORIGINS).toEqual([]);
    expect(
      loadEnv({
        ...base,
        MCP_ALLOWED_ORIGINS: ' https://App.example.com/ , http://localhost:6274,',
      }).MCP_ALLOWED_ORIGINS,
    ).toEqual(['https://app.example.com', 'http://localhost:6274']);
    expect(() => loadEnv({ ...base, MCP_ALLOWED_ORIGINS: 'not a url' })).toThrow(
      /MCP_ALLOWED_ORIGINS/,
    );
  });
});

describe('PageSpeed env', () => {
  it('defaults concurrency 4, timeout 60000 and treats blank key as unset', () => {
    const env = loadEnv({ ...base, GOOGLE_PSI_API_KEY: '' });
    expect(env).toMatchObject({
      GOOGLE_PSI_API_KEY: undefined,
      PSI_MAX_CONCURRENCY: 4,
      PSI_REQUEST_TIMEOUT_MS: 60000,
    });
  });
  it('parses explicit values and rejects invalid concurrency', () => {
    const env = loadEnv({
      ...base,
      GOOGLE_PSI_API_KEY: 'k',
      PSI_MAX_CONCURRENCY: '3',
      PSI_REQUEST_TIMEOUT_MS: '30000',
    });
    expect(env).toMatchObject({
      GOOGLE_PSI_API_KEY: 'k',
      PSI_MAX_CONCURRENCY: 3,
      PSI_REQUEST_TIMEOUT_MS: 30000,
    });
    expect(() => loadEnv({ ...base, PSI_MAX_CONCURRENCY: '0' })).toThrow(/PSI_MAX_CONCURRENCY/);
  });
});

describe('queue env', () => {
  it('requires REDIS_URL with redis/rediss protocol', () => {
    expect(() => loadEnv({ ...base, REDIS_URL: undefined })).toThrow(/REDIS_URL/);
    expect(() => loadEnv({ ...base, REDIS_URL: 'http://x:6379' })).toThrow(/REDIS_URL/);
    expect(loadEnv({ ...base, REDIS_URL: 'rediss://:pw@h:6380' }).REDIS_URL).toBe(
      'rediss://:pw@h:6380',
    );
  });
  it('PSI_SAMPLES_PER_RUN defaults to 3 and accepts 1..5', () => {
    expect(loadEnv(base).PSI_SAMPLES_PER_RUN).toBe(3);
    expect(loadEnv({ ...base, PSI_SAMPLES_PER_RUN: '5' }).PSI_SAMPLES_PER_RUN).toBe(5);
    expect(() => loadEnv({ ...base, PSI_SAMPLES_PER_RUN: '0' })).toThrow();
    expect(() => loadEnv({ ...base, PSI_SAMPLES_PER_RUN: '6' })).toThrow();
  });
  it('PSI_MAX_CONCURRENCY defaults to 4', () => {
    expect(loadEnv(base).PSI_MAX_CONCURRENCY).toBe(4);
  });
});
