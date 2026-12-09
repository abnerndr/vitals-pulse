import { describe, expect, it } from 'vitest';
import { HttpError } from '../../src/lib/http-error.js';
import { assertPublicHttpUrl, isPrivateAddress } from '../../src/lib/ssrf.js';

const pub = async () => [{ address: '93.184.216.34', family: 4 }];

async function status(url: string, lookup = pub): Promise<number | 'ok'> {
  try {
    await assertPublicHttpUrl(url, { lookup });
    return 'ok';
  } catch (e) {
    if (e instanceof HttpError) return e.statusCode;
    throw e;
  }
}

describe('assertPublicHttpUrl', () => {
  it('accepts public http/https URLs', async () => {
    expect(await status('https://example.com/path?q=1')).toBe('ok');
    expect(await status('http://8.8.8.8/')).toBe('ok');
    expect(await status('http://[2001:4860:4860::8888]/')).toBe('ok');
  });

  it.each([
    'not a url',
    'ftp://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://localhost:3000',
    'http://LOCALHOST./',
    'http://app.localhost',
    'http://printer.local',
    'http://db.internal',
    'http://127.0.0.1',
    'http://127.5.5.5',
    'http://2130706433/', // decimal form of 127.0.0.1
    'http://0x7f.1/',
    'http://10.0.0.1',
    'http://172.16.0.1',
    'http://172.31.255.255',
    'http://192.168.1.10',
    'http://169.254.169.254/latest/meta-data',
    'http://100.64.0.1',
    'http://0.0.0.0',
    'http://224.0.0.1',
    'http://255.255.255.255',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://a@127.0.0.1/',
    'http://localhost../',
    'http://[::ffff:7f00:1]/',
    'http://192.0.0.8',
    'http://192.0.2.1',
    'http://198.18.0.1',
    'http://198.19.255.1',
    'http://198.51.100.7',
    'http://203.0.113.9',
    'http://[2002:7f00:0001::1]/', // 6to4 wrapping 127.0.0.1
    'http://[2002:c0a8:0101::]/', // 6to4 wrapping 192.168.1.1
    'http://[::1]/',
    'http://[::]/',
    'http://[fc00::1]/',
    'http://[fd12:3456::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:10.1.2.3]/',
    'http://[::ffff:c0a8:0101]/',
  ])('rejects %s with 400', async (url) => {
    expect(await status(url)).toBe(400);
  });

  it('does not over-block neighbours of private ranges', async () => {
    expect(await status('http://172.32.0.1')).toBe('ok');
    expect(await status('http://100.128.0.1')).toBe('ok');
    expect(await status('http://169.255.0.1')).toBe('ok');
    expect(await status('http://[::ffff:8.8.8.8]/')).toBe('ok');
  });

  it('rejects hostnames resolving to any private address', async () => {
    const mixed = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ];
    expect(await status('https://rebind.example.com', mixed)).toBe(400);
    expect(await status('https://x.example.com', async () => [{ address: '::1', family: 6 }])).toBe(
      400,
    );
  });

  it('rejects unresolvable hosts and empty results with 400', async () => {
    expect(
      await status('https://nope.example.com', async () => {
        throw new Error('ENOTFOUND');
      }),
    ).toBe(400);
    expect(await status('https://nope.example.com', async () => [])).toBe(400);
  });
});

describe('isPrivateAddress', () => {
  it('flags non-IP input as unsafe', () => {
    expect(isPrivateAddress('garbage')).toBe(true);
  });
});
