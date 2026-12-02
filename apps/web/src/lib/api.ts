import axios, { AxiosError } from 'axios';

export interface ApiIssue {
  /** The API sends a joined string ('url', 'a.b'); arrays are tolerated. */
  path?: string | (string | number)[];
  message: string;
  [key: string]: unknown;
}

/** Normalized error thrown by every request made through `api` (API shape: { error, issues }). */
export class ApiError extends Error {
  readonly status: number;
  readonly issues: ApiIssue[];

  constructor(message: string, status: number, issues: ApiIssue[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.issues = issues;
  }
}

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333';

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
});

// 401 on these must not trigger a redirect (wrong credentials / session probe).
const NO_REDIRECT_PATHS = ['/api/auth/login', '/api/auth/me'];

/** First top-level field named by the validation issues ('a.b' -> 'a'), if any. */
export function issueFieldName(issues: ApiIssue[]): string | undefined {
  for (const { path } of issues) {
    const head = String(Array.isArray(path) ? (path[0] ?? '') : (path ?? '')).split('.')[0];
    if (head) return head;
  }
  return undefined;
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof AxiosError) {
    const data = error.response?.data as { error?: unknown; issues?: unknown } | undefined;
    return new ApiError(
      typeof data?.error === 'string'
        ? data.error
        : error.response
          ? error.message
          : 'Could not reach the server',
      error.response?.status ?? 0,
      Array.isArray(data?.issues) ? (data.issues as ApiIssue[]) : [],
    );
  }
  return new ApiError(error instanceof Error ? error.message : 'Unexpected error', 0);
}

function requestPathname(url: string | undefined, baseURL: string | undefined): string {
  try {
    return new URL(url ?? '', baseURL ?? API_URL).pathname;
  } catch {
    return url ?? '';
  }
}

api.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    // Cancelled requests (AbortController / React Query) are not failures.
    if (axios.isCancel(error)) return Promise.reject(error);

    const normalized = normalizeError(error);
    if (normalized.status === 401 && typeof window !== 'undefined') {
      const config = error instanceof AxiosError ? error.config : undefined;
      const pathname = requestPathname(config?.url, config?.baseURL);
      const skip = NO_REDIRECT_PATHS.includes(pathname);
      const here = window.location;
      if (!skip && here.pathname !== '/login') {
        const next = encodeURIComponent(here.pathname + here.search);
        // `expired=1` tells proxy.ts the cookie is stale: it must clear it instead of
        // bouncing /login back to / (which would loop).
        // Intentional hard navigation from non-React code; also resets client state.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(`/login?next=${next}&expired=1`);
      }
    }
    return Promise.reject(normalized);
  },
);
