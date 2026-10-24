import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { startServer } from '../../services/api/src/server.js';
import { testClient, testDatabaseUrl } from '../integration/database.js';
const prisma = testClient();
const logger = createLogger('silent');
const app = createApp({ prisma, logger });
afterAll(() => prisma.$disconnect());
describe('01-02 API foundation', () => {
  it('returns the required live health contract', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', database: 'ok' });
  });
  it('returns a stable JSON route error without trusting tenant input', async () => {
    const res = await request(app).get('/api/v1/organizations?organizationId=foreign');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });
  it('handles malformed JSON without echoing its content', async () => {
    const res = await request(app).post('/missing').set('Content-Type', 'application/json').send('{"password":"PLACEHOLDER"');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
    expect(res.text).not.toContain('PLACEHOLDER');
  });
  it('reports a real connection failure as 503', async () => {
    const url = new URL(testDatabaseUrl());
    url.port = '1';
    url.searchParams.set('connect_timeout', '1');
    const unavailable = new PrismaClient({ datasources: { db: { url: url.href } } });
    try {
      const res = await request(createApp({ prisma: unavailable, logger })).get('/health');
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('DATABASE_UNAVAILABLE');
    } finally { await unavailable.$disconnect(); }
  });
  it('closes its HTTP listener and tolerates repeated shutdown', async () => {
    const runtime = await startServer({ DATABASE_URL: testDatabaseUrl(), JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET, NODE_ENV: 'test', PORT: 0, LOG_LEVEL: 'silent' });
    expect(runtime.server.listening).toBe(true);
    await Promise.all([runtime.shutdown(), runtime.shutdown()]);
    expect(runtime.server.listening).toBe(false);
  });
});
