import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { testClient, testDatabaseUrl } from './database.js';
const prisma = testClient();
afterAll(() => prisma.$disconnect());
describe('real PostgreSQL integration', () => {
  it('health checks SQL and organization persists through an independent connection', async () => {
    const app = createApp({ prisma, logger: createLogger('silent') });
    expect((await request(app).get('/health')).body).toEqual({ status: 'ok', database: 'ok' });
    const id = randomUUID();
    const second = testClient();
    try {
      await prisma.organization.create({ data: { id, name: 'Synthetic workshop' } });
      expect((await second.organization.findUniqueOrThrow({ where: { id } })).name).toBe('Synthetic workshop');
      await expect(second.organization.create({ data: { id, name: 'Duplicate' } })).rejects.toMatchObject({ code: 'P2002' });
    } finally {
      await prisma.organization.deleteMany({ where: { id } });
      await second.$disconnect();
    }
  });
  it('rejects remote and development DB targets before connecting', () => {
    expect(() => testDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://localhost/ustadesk_dev' })).toThrow();
    expect(() => testDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://example.test/ustadesk_test' })).toThrow();
  });
});
