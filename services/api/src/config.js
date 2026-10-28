import { portalOrigin } from './portal-config.js';
import { validateIntegrationEnv } from './integration-config.js';
import { z } from 'zod';
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().refine(v => {
    try { return ['postgres:', 'postgresql:'].includes(new URL(v).protocol); }
    catch { return false; }
  }),
  JWT_ACCESS_SECRET: z.string().min(32),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});
export function parseEnv(env) {
  const result = schema.safeParse(env);
  if (!result.success) throw new Error(`Invalid environment: ${result.error.issues.map(i => i.path.join('.')).join(', ')}`);
  validateIntegrationEnv(env);
  return { ...result.data, PORTAL_ORIGIN: portalOrigin(env) };
}
