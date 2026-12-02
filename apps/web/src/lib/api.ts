import axios, { AxiosError } from 'axios';

export interface ApiIssue {
  path?: (string | number)[];
  message: string;
  [key: string]: unknown;
}

/** Normalized error thrown by every request made through `api`. */
export interface ApiError {
  message: string;
  status: number;
  issues: ApiIssue[];
}

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333';

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
});

// 401 on these must not trigger a redirect (wrong credentials / session probe).
const NO_REDIRECT_PATHS = ['/api/auth/login', '/api/auth/me'];

export function isApiError(error: unknown): error is ApiError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    'message' in error &&
    'issues' in error
  );
}

export function normalizeError(error: unknown): ApiError {
  if (error instanceof AxiosError) {
    const data = error.response?.data as { error?: unknown; issues?: unknown } | undefined;
    return {
      message:
        typeof data?.error === 'string'
          ? data.error
          : error.response
            ? error.message
            : 'Could not reach the server',
      status: error.response?.status ?? 0,
      issues: Array.isArray(data?.issues) ? (data.issues as ApiIssue[]) : [],
    };
  }
  return {
    message: error instanceof Error ? error.message : 'Unexpected error',
    status: 0,
    issues: [],
  };
}

api.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    const normalized = normalizeError(error);
    if (normalized.status === 401 && typeof window !== 'undefined') {
      const url = error instanceof AxiosError ? (error.config?.url ?? '') : '';
      const skip = NO_REDIRECT_PATHS.some((p) => url.startsWith(p));
      const { pathname, search } = window.location;
      if (!skip && pathname !== '/login') {
        const next = encodeURIComponent(pathname + search);
        // Intentional hard navigation from non-React code; also resets client state.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(`/login?next=${next}`);
      }
    }
    return Promise.reject(normalized);
  },
);
