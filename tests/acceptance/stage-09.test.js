import { beforeAll, afterAll, it, expect } from 'vitest';
import request from 'supertest';
import { repairHarness } from '../integration/repair-workplace.js';
import { testClient } from '../integration/database.js';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
// Retain complete two-tenant lifecycle, concurrency and lost-response regression.
import '../tasks/task-09-01.test.js';
let h, order;
beforeAll(async () => {
 // This acceptance probe must not inherit other suites' loopback IP buckets.
 const previous = process.env.TEST_DATABASE_URL, url = isolatedTestUrl(previous);
 await prepareTestSchema(url);
 process.env.TEST_DATABASE_URL = url;
 try { h = await repairHarness(); } finally { process.env.TEST_DATABASE_URL = previous; }
 order = (await h.create()).body.data;
});
afterAll(async () => h?.close());
it('reads real database readiness', async () => { expect((await request(h.app).get('/health')).status).toBe(200); });
it('requires authentication for repairs', async () => { expect((await h.call(null, 'get', '/repairs/workspace')).status).toBe(401); });
it('returns tenant repair', async () => { expect((await h.call(h.actor, 'get', '/repairs/' + order.id)).body.data.id).toBe(order.id); });
it('isolates foreign repair reads', async () => { expect((await h.call(h.foreign, 'get', '/repairs/' + order.id)).status).toBe(404); });
it('restricts unassigned technician reads', async () => { expect((await h.call(h.technician, 'get', '/repairs/' + order.id)).status).toBe(404); });
it('validates bounded pagination', async () => { expect((await h.call(h.actor, 'get', '/repairs/workspace?pageSize=1000')).status).toBe(400); });
it('returns no cross-tenant list records', async () => { expect((await h.call(h.foreign, 'get', '/repairs/workspace')).body.data.items).toEqual([]); });
it('keeps money reports admin only', async () => { expect((await h.call(h.technician, 'get', '/reports/financial')).status).toBe(403); });
it('preserves exact stock reconciliation', async () => { expect((await h.call(h.actor, 'get', '/reports/stock-reconciliation')).status).toBe(200); });
it('disables response caching', async () => { expect((await request(h.app).get('/health')).headers['cache-control']).toBe('no-store'); });
it('rejects unknown public capabilities', async () => { expect((await h.call(null, 'get', '/public/tracking/' + 'a'.repeat(64))).status).toBe(404); });
it('does not grant arbitrary browser origins', async () => { expect((await request(h.app).get('/health').set('Origin', 'https://example.test')).headers['access-control-allow-origin']).toBeUndefined(); });
it('isolates its persisted IP bucket while retaining the public tracking rate limit', async () => {
 const shared = testClient();
 try {
  const [ownSchema, sharedSchema] = await Promise.all([h.prisma.$queryRaw`SELECT current_schema() AS name`, shared.$queryRaw`SELECT current_schema() AS name`]);
  expect(ownSchema[0].name).not.toBe(sharedSchema[0].name);
  let response;
  for (let i = 0; i < 120; i++) response = await h.call(null, 'get', '/public/tracking/' + 'b'.repeat(64));
  expect(response.status).toBe(429);
  const bucket = await h.prisma.authRateLimit.findFirstOrThrow({ where: { count: { gt: 120 } } });
  expect(bucket.count).toBeGreaterThan(120);
  expect(bucket.expiresAt.getTime()).toBeGreaterThan(Date.now());
 } finally { await shared.$disconnect(); }
});
