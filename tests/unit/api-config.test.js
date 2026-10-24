import { describe, it, expect } from 'vitest';
import { parseEnv } from '../../services/api/src/config.js';
import { createLogger } from '../../services/api/src/logger.js';
describe('API configuration and safe logging', () => {
  it('validates required database and bounded listener port without exposing input', () => {
    expect(() => parseEnv({})).toThrow('DATABASE_URL');
    expect(() => parseEnv({ DATABASE_URL: 'https://example.test', PORT: -1 })).toThrow('PORT');
    const JWT_ACCESS_SECRET = 'placeholder-configuration-secret-at-least-32';
    expect(parseEnv({ DATABASE_URL: 'postgresql://localhost/example', JWT_ACCESS_SECRET }).PORT).toBe(3000);
    expect(() => parseEnv({ DATABASE_URL: 'secret-placeholder', JWT_ACCESS_SECRET })).toThrow(/^Invalid environment: DATABASE_URL$/);
  });
  it('redacts credentials from structured records', () => {
    let output = '';
    const logger = createLogger('info', { write(chunk) { output += chunk; } });
    logger.info({ password: 'PASSWORD_PLACEHOLDER', req: { headers: { authorization: 'TOKEN_PLACEHOLDER', cookie: 'COOKIE_PLACEHOLDER' } } });
    expect(output).not.toContain('PASSWORD_PLACEHOLDER');
    expect(output).not.toContain('TOKEN_PLACEHOLDER');
    expect(output).not.toContain('COOKIE_PLACEHOLDER');
    expect(JSON.parse(output).password).toBe('[REDACTED]');
  });
});
