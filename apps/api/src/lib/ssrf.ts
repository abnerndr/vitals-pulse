import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { HttpError } from './http-error.js';

export type LookupFn = (hostname: string) => Promise<{ address: string; family: number }[]>;

const defaultLookup: LookupFn = (hostname) => dnsLookup(hostname, { all: true });

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal'];

function isPrivateIPv4(o: number[]): boolean {
  const [a, b] = o as [number, number, number, number];
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // 10/8
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) || // 172.16/12
    (a === 192 && b === 168) || // 192.168/16
    (a === 192 && b === 0 && (o[2] === 0 || o[2] === 2)) || // 192.0.0.0/24, 192.0.2.0/24
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 benchmarking
    (a === 198 && b === 51 && o[2] === 100) || // 198.51.100.0/24
    (a === 203 && b === 0 && o[2] === 113) || // 203.0.113.0/24
    a >= 224 // multicast + reserved (224/4, 240/4, broadcast)
  );
}

/** Parses an IPv6 literal (no brackets/zone) into 16 bytes, or null when malformed. */
function parseIPv6(ip: string): number[] | null {
  let s = ip.split('%')[0]!;
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const o = v4[1]!.split('.').map(Number);
    if (o.length !== 4 || o.some((n) => n > 255)) return null;
    s =
      s.slice(0, -v4[1]!.length) +
      ((o[0]! << 8) | o[1]!).toString(16) +
      ':' +
      ((o[2]! << 8) | o[3]!).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  return bytes.length === 16 ? bytes : null;
}

function isPrivateIPv6(ip: string): boolean {
  const b = parseIPv6(ip);
  if (!b) return true; // unparsable -> treat as unsafe
  if (b.every((x) => x === 0)) return true; // ::
  if (b.slice(0, 15).every((x) => x === 0) && b[15] === 1) return true; // ::1
  if ((b[0]! & 0xfe) === 0xfc) return true; // fc00::/7
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) return true; // fe80::/10
  if (b[0] === 0xff) return true; // multicast
  const first80Zero = b.slice(0, 10).every((x) => x === 0);
  if (first80Zero && b[10] === 0xff && b[11] === 0xff) return isPrivateIPv4(b.slice(12)); // ::ffff:a.b.c.d
  if (b.slice(0, 12).every((x) => x === 0)) return true; // deprecated IPv4-compatible ::a.b.c.d
  if (b[0] === 0x20 && b[1] === 0x02) return isPrivateIPv4(b.slice(2, 6)); // 6to4 2002::/16
  // NAT64 64:ff9b::/96 embeds an IPv4 address
  if (
    b[0] === 0 &&
    b[1] === 0x64 &&
    b[2] === 0xff &&
    b[3] === 0x9b &&
    b.slice(4, 12).every((x) => x === 0)
  ) {
    return isPrivateIPv4(b.slice(12));
  }
  return false;
}

/** True when the IP literal (v4 or v6) is not a public unicast address. */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPrivateIPv4(ip.split('.').map(Number));
  if (family === 6) return isPrivateIPv6(ip);
  return true;
}

/**
 * SSRF guard (ruling R6): only http/https, no localhost-ish names, no private/loopback/link-local/
 * CGNAT/ULA/unspecified/multicast addresses, literal or DNS-resolved (any resolved address blocks).
 * Throws HttpError 400. `lookup` is injectable for tests.
 */
export async function assertPublicHttpUrl(
  rawUrl: string,
  opts: { lookup?: LookupFn } = {},
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new HttpError(400, 'URL inválida');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'Apenas URLs http/https são permitidas');
  }
  const forbidden = new HttpError(
    400,
    'URL aponta para um endereço privado ou local, não permitido',
  );
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host) throw new HttpError(400, 'URL inválida');
  if (host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw forbidden;

  if (isIP(host)) {
    if (isPrivateAddress(host)) throw forbidden;
    return url;
  }

  let addresses: { address: string }[];
  try {
    addresses = await (opts.lookup ?? defaultLookup)(host);
  } catch {
    throw new HttpError(400, 'Não foi possível resolver o host da URL');
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) throw forbidden;
  return url;
}
