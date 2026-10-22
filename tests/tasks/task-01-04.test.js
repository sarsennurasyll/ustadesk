import { describe, expect, it } from 'vitest';
import { healthResponseSchema, apiErrorSchema, foundationErrorCodeSchema } from '@ustadesk/shared';
import { apiBaseUrl, createApiClient } from '@ustadesk/shared/client';
describe('01-04 shared wire contracts', () => {
  it('accepts healthy readiness and rejects partial or leaking responses', () => {
    expect(healthResponseSchema.parse({ status: 'ok', database: 'ok' })).toEqual({ status: 'ok', database: 'ok' });
    for (const data of [{ status: 'ok' }, { status: 'ok', database: 'down' }, { status: 'ok', database: 'ok', secret: 'placeholder' }]) expect(healthResponseSchema.safeParse(data).success).toBe(false);
  });
  it('validates error envelopes and rejects missing messages', () => {
    expect(apiErrorSchema.parse({ error: { code: 'NOT_FOUND', message: 'Route not found' } }).error.code).toBe('NOT_FOUND');
    expect(apiErrorSchema.safeParse({ error: { code: 'NOT_FOUND' } }).success).toBe(false);
  });
  it('bounds foundation error codes without restricting future domain codes', () => {
    expect(foundationErrorCodeSchema.parse('DATABASE_UNAVAILABLE')).toBe('DATABASE_UNAVAILABLE');
    expect(foundationErrorCodeSchema.safeParse('ok').success).toBe(false);
    expect(apiErrorSchema.safeParse({ error: { code: 'FUTURE_DOMAIN_ERROR', message: 'Conflict' } }).success).toBe(true);
  });
  it('configures shared client and rejects credential-bearing origins', () => {
    const client = createApiClient('http://127.0.0.1:3000/');
    expect(client.defaults.baseURL).toBe('http://127.0.0.1:3000');
    expect(client.defaults.timeout).toBe(10000);
    expect(() => apiBaseUrl('http://user:placeholder@localhost')).toThrow();
  });
});
