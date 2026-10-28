import { expect, it } from 'vitest';
import { portalOrigin } from '../../services/api/src/portal-config.js';
import { parseEnv } from '../../services/api/src/config.js';
const base = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://localhost/ustadesk_test', JWT_ACCESS_SECRET: 'placeholder-portal-config-secret-at-least-32' };
it('uses a local development default and a canonical explicit HTTPS production origin', () => {
 expect(portalOrigin({})).toBe('http://127.0.0.1:5173');
 expect(portalOrigin({ NODE_ENV: 'test', PORTAL_ORIGIN: 'http://192.0.2.1:5173/' })).toBe('http://192.0.2.1:5173');
 expect(parseEnv({ ...base, PORTAL_ORIGIN: 'https://portal.example.test/' }).PORTAL_ORIGIN).toBe('https://portal.example.test');
});
it('rejects missing or insecure production origins and malformed capability bases without exposing their values', () => {
 for (const PORTAL_ORIGIN of ['', 'http://portal.example.test', 'javascript:placeholder', 'https://placeholder-user:placeholder-password@portal.example.test', 'https://portal.example.test/subpath', 'https://portal.example.test/?placeholder-secret=value', 'https://portal.example.test/#placeholder']) {
  try { parseEnv({ ...base, PORTAL_ORIGIN }); throw new Error('Expected rejection'); }
  catch (error) { expect(error.message).toBe('Invalid environment: PORTAL_ORIGIN'); expect(error.message).not.toContain('placeholder-password'); }
 }
});
