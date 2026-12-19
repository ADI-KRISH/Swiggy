// @ts-check
import { z } from 'zod';

const schema = z.object({
  OLLAMA_URL: z.string().url().default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().default(''),
  SWIGGY_ORIGIN: z.string().url().optional(),
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  PORT: z.coerce.number().default(8080),
  SIM_ENABLED: z.enum(['true', 'false']).default('true'),
  SIM_TICK_MS: z.coerce.number().default(5000),
  RATE_AUTH_MAX: z.coerce.number().default(20),
  RATE_RSVP_MAX: z.coerce.number().default(30),
  LOG_LEVEL: z.string().default('info'),
});

/** Reads and validates the environment once; fails fast with a readable message. */
export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${msg}`);
  }
  const c = parsed.data;
  return { ...c, isProd: c.NODE_ENV === 'production', simEnabled: c.SIM_ENABLED === 'true' };
}
