const LOWER = 'abcdefghijkmnopqrstuvwxyz'; // no l (looks like 1/I)
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I, O
const DIGITS = '23456789'; // no 0, 1
const SYMBOLS = '!@#$%&*?-_+=';
const ALL = LOWER + UPPER + DIGITS + SYMBOLS;

/** Uniform random integer in [0, max) from Web Crypto (rejection sampling: no modulo bias). */
function randomInt(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do {
    crypto.getRandomValues(buf);
  } while (buf[0]! >= limit);
  return buf[0]! % max;
}

function pick(chars: string): string {
  return chars[randomInt(chars.length)]!;
}

/** Strong random password: at least one lower, upper, digit and symbol; shuffled (Fisher-Yates). */
export function generateStrongPassword(length = 16): string {
  const size = Math.min(Math.max(length, 12), 64);
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < size) chars.push(pick(ALL));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}
