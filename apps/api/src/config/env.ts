import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3333),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  // Normalized to a bare origin (no trailing slash/path), like MCP_ALLOWED_ORIGINS.
  WEB_ORIGIN: z.url().transform((v) => new URL(v).origin),
  // false | true | positive hop count (e.g. "1"); passed to Fastify trustProxy. Anything else is an error.
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v, ctx): boolean | number => {
      const raw = v?.trim();
      if (!raw || raw === 'false') return false;
      if (raw === 'true') return true;
      if (/^\d+$/.test(raw) && Number(raw) >= 1) return Number(raw);
      ctx.addIssue({
        code: 'custom',
        message: `invalid value "${raw}" (use true, false or a positive hop count such as 1)`,
      });
      return z.NEVER;
    }),
  // Empty string (as in a blank .env line) means "no Domain attribute".
  COOKIE_DOMAIN: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  // Google PageSpeed Insights (spec §4.1). Key is optional: without it Google applies a tiny shared quota.
  GOOGLE_PSI_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  // Overrides the PSI endpoint URL (default: Google). Local mocks only: must be http(s), rejected in production, and the API key is never sent to it.
  PSI_API_BASE_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined))
    .pipe(z.url({ protocol: /^https?$/ }).optional()),
  // Concurrency of the collect worker (different sites in parallel; same site is always 1 at a time).
  PSI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(4),
  PSI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60000),
  // PSI executions per strategy per collection; the stored run is the median one.
  PSI_SAMPLES_PER_RUN: z.coerce.number().int().min(1).max(5).default(3),
  // Redis backing the BullMQ collect queue (redis:// or rediss://).
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // Browser Origins allowed on /mcp (R7). Requests without Origin (CLI/desktop clients) always pass.
  MCP_ALLOWED_ORIGINS: z
    .string()
    .optional()
    .transform((v, ctx): string[] => {
      const out: string[] = [];
      for (const raw of (v ?? '').split(',')) {
        const entry = raw.trim();
        if (!entry) continue;
        try {
          out.push(new URL(entry).origin);
        } catch {
          ctx.addIssue({ code: 'custom', message: `invalid origin "${entry}"` });
          return z.NEVER;
        }
      }
      return out;
    }),
});

export type Env = z.infer<typeof envSchema>;

const envSchemaChecked = envSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV === 'production' && env.PSI_API_BASE_URL) {
    ctx.addIssue({
      code: 'custom',
      path: ['PSI_API_BASE_URL'],
      message:
        'PSI_API_BASE_URL is for local mocks only and is not allowed in production (it would redirect PSI calls and monitored URLs to another host); unset it',
    });
  }
  if (env.NODE_ENV === 'production' && env.JWT_SECRET.startsWith('replace-with')) {
    ctx.addIssue({
      code: 'custom',
      path: ['JWT_SECRET'],
      message: 'JWT_SECRET is still the .env.example placeholder; set a real random secret',
    });
  }
});

/** Parses and validates the environment once; throws a readable error listing every problem. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchemaChecked.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment: ${details}`);
  }
  return parsed.data;
}
