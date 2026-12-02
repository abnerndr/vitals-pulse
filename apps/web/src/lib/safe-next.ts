/**
 * Validates a post-login `?next=` target. Only same-origin absolute paths are allowed:
 * must start with a single '/', no '//' (protocol-relative), no backslashes or control
 * characters. Anything else falls back to '/'.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return '/';
  return next;
}
