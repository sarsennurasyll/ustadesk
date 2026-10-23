import { beforeAll, afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { isolatedTestUrl } from './test-schema-url.js';
import { prepareTestSchema } from './prepare-test-schema.js';
let first, second, reconnected, firstUrl;
const app = prisma => createApp({ prisma, logger: createLogger('silent') });
beforeAll(async () => {
  firstUrl = isolatedTestUrl(process.env.TEST_DATABASE_URL);
  const secondUrl = isolatedTestUrl(process.env.TEST_DATABASE_URL);
  await prepareTestSchema(firstUrl);
  await prepareTestSchema(secondUrl);
  first = new PrismaClient({ datasources: { db: { url: firstUrl } } });
  second = new PrismaClient({ datasources: { db: { url: secondUrl } } });
}, 120000);
afterAll(async () => { await Promise.all([first?.$disconnect(), second?.$disconnect(), reconnected?.$disconnect()]); });

it('keeps HTTP IP limits across app/client restart and rejects spoofing while isolating another run', async () => {
  const api = app(first);
  // Malformed requests count before validation, avoiding 300 expensive password hashes.
  for (let i = 0; i < 300; i++) {
    expect((await request(api).post('/api/v1/auth/register').send({})).status).toBe(400);
  }
  const blocked = await request(api).post('/api/v1/auth/register').send({});
  expect(blocked.status).toBe(429);
  expect(blocked.body.error.code).toBe('RATE_LIMITED');
  expect((await request(api).post('/api/v1/auth/register').set('X-Forwarded-For', '192.0.2.1').send({})).status).toBe(429);
  reconnected = new PrismaClient({ datasources: { db: { url: firstUrl } } });
  expect((await request(app(reconnected)).post('/api/v1/auth/register').send({})).status).toBe(429);
  expect((await request(app(second)).post('/api/v1/auth/register').send({})).status).toBe(400);
  expect((await second.authRateLimit.findMany()).map(row => row.count)).toEqual([1]);
  expect((await first.authRateLimit.findMany()).some(row => row.count > 300)).toBe(true);
}, 30000);
