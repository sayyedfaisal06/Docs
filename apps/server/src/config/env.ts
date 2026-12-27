import { z } from 'zod';

const envSchema = z.object({
  /** Production on Vercel (previews too: they're served over HTTPS), even if it isn't said. */
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default(process.env.VERCEL ? 'production' : 'development'),
  HOST: z.string().default('127.0.0.1'),
  /** Not PORT: tools that run the web app set that for everything they start. */
  API_PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  BODY_LIMIT: z.string().default('100kb'),
  /**
   * Postgres connection string (Supabase's transaction pooler, port 6543). Without one, a Postgres
   * embedded in the server keeps everything in EMBEDDED_DATABASE_PATH; not allowed in production.
   */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  EMBEDDED_DATABASE_PATH: z.string().default('data/postgres'),
  /** Connections per server process: 1 suits serverless, where there are many processes. */
  DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(1),
  /** Document API requests per client IP per minute (saves come every 200 ms while editing). */
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1200),
  /** Max size of document API bodies (Vercel refuses anything over 4.5 MB). */
  API_BODY_LIMIT: z.string().default('4mb'),
  /** Sign-up and sign-in attempts per client IP per minute. */
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

export type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    // The logger depends on env, so fall back to console here.
    console.error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
    process.exit(1);
  }
  return result.data;
}

export const env = parseEnv();
