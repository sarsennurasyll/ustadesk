import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { testClient } from './database.js';
import { isolatedTestUrl } from './test-schema-url.js';
import { prepareTestSchema } from './prepare-test-schema.js';
import { repairHarness } from './repair-workplace.js';
let h;
const origin = 'https://portal.example.test';
const root = order => '/repairs/' + order.id + '/tracking-links';
const view = token => h.call(null, 'get', '/public/tracking/' + token);
beforeAll(async () => {
 const url = isolatedTestUrl(process.env.TEST_DATABASE_URL);
 await prepareTestSchema(url);
 vi.stubEnv('TEST_DATABASE_URL', url); vi.stubEnv('PORTAL_ORIGIN', origin);
 h = await repairHarness();
}, 120000);
afterAll(async () => { await h?.close(); vi.unstubAllEnvs(); });
it('creates a live absolute tracking capability atomically with intake and stores only its hash', async () => {
 const response = await h.create().set('Host', 'spoofed.example.test').set('X-Forwarded-Host', 'spoofed.example.test'); expect(response.status).toBe(201);
 const order = response.body.data;
 expect(order.tracking?.url).toMatch(/^https:\/\/portal\.example\.test\/tracking\/[a-f0-9]{64}$/);
 expect(order.tracking.url).toBe(origin + '/tracking/' + order.tracking.token);
 expect((await view(order.tracking.token)).status).toBe(200);
 const row = await h.prisma.publicTrackingToken.findFirstOrThrow({ where: { repairOrderId: order.id } });
 expect(row.tokenHash).toBe(createHash('sha256').update(order.tracking.token).digest('hex'));
 expect(JSON.stringify(row)).not.toContain(order.tracking.token);
 const audit = await h.prisma.auditLog.findFirstOrThrow({ where: { repairOrderId: order.id, action: 'REPAIR_CREATED' } });
 expect(audit.details.trackingId).toBe(row.id); expect(JSON.stringify(audit)).not.toContain(order.tracking.token);
});
it('does not issue or reveal another capability on an identical or concurrent intake retry', async () => {
 const requestId = randomUUID();
 const responses = await Promise.all([h.create({ requestId }), h.create({ requestId })]);
 expect(responses.map(r => r.status)).toEqual([201, 201]);
 expect(responses[0].body.data.id).toBe(responses[1].body.data.id);
 expect(responses.filter(r => r.body.data.tracking?.token)).toHaveLength(1);
 const order = responses[0].body.data;
 expect(await h.prisma.publicTrackingToken.count({ where: { repairOrderId: order.id } })).toBe(1);
 const retry = await h.create({ requestId });
 expect(retry.body.data.id).toBe(order.id); expect(retry.body.data.tracking).toBeUndefined();
 expect((await h.call(h.actor, 'get', '/repairs/' + order.id)).body.data.tracking).toBeUndefined();
});
it('rotates all previous live links and audits the replacement without storing raw capabilities', async () => {
 const order = (await h.create()).body.data;
 const old = (await h.call(h.actor, 'post', root(order), {})).body.data;
 expect((await view(old.token)).status).toBe(200);
 const result = await h.call(h.actor, 'post', root(order) + '/rotate', {});
 expect(result.status).toBe(201); expect(result.body.data.url).toBe(origin + '/tracking/' + result.body.data.token);
 expect((await view(old.token)).status).toBe(404);
 expect((await view(result.body.data.token)).status).toBe(200);
 expect(await h.prisma.publicTrackingToken.count({ where: { repairOrderId: order.id, revokedAt: null } })).toBe(1);
 const audit = await h.prisma.auditLog.findFirstOrThrow({ where: { repairOrderId: order.id, action: 'TRACKING_ROTATED' } });
 expect(JSON.stringify(audit)).not.toContain(result.body.data.token);
});
it('denies technician, foreign organization and anonymous rotation without changing links', async () => {
 const order = (await h.create()).body.data, path = root(order) + '/rotate';
 const before = await h.prisma.publicTrackingToken.findMany({ where: { repairOrderId: order.id } });
 expect((await h.call(h.technician, 'post', path, {})).status).toBe(403);
 expect((await h.call(h.foreign, 'post', path, {})).status).toBe(404);
 expect((await h.call(null, 'post', path, {})).status).toBe(401);
 expect(await h.prisma.publicTrackingToken.findMany({ where: { repairOrderId: order.id } })).toEqual(before);
});
it('serializes competing rotations so only the latest committed capability remains usable', async () => {
 const order = (await h.create()).body.data;
 const results = await Promise.all([h.call(h.actor, 'post', root(order) + '/rotate', {}), h.call(h.actor, 'post', root(order) + '/rotate', {})]);
 expect(results.map(r => r.status)).toEqual([201, 201]);
 const states = await Promise.all(results.map(r => view(r.body.data.token)));
 expect(states.map(r => r.status).sort()).toEqual([200, 404]);
 expect(await h.prisma.publicTrackingToken.count({ where: { repairOrderId: order.id, revokedAt: null } })).toBe(1);
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'TRACKING_ROTATED' } })).toBe(2);
});

it('uses bounded owner settings for intake and rotation and enforces the bound in PostgreSQL', async () => {
 const path = '/organizations/' + h.actor.organization.id + '/settings';
 const settings = trackingExpiresInDays => ({ locale: 'ru', timeZone: 'Asia/Almaty', trackingExpiresInDays });
 expect((await h.call(h.actor, 'patch', path, settings(7))).status).toBe(200);
 const now = Date.now(), order = (await h.create()).body.data;
 const initial = await h.prisma.publicTrackingToken.findFirstOrThrow({ where: { repairOrderId: order.id } });
 expect(initial.expiresAt.getTime() - now).toBeGreaterThan(6.99 * 86400000);
 expect(initial.expiresAt.getTime() - now).toBeLessThan(7 * 86400000 + 1000);
 for (const invalid of [0, 31, 1.5]) expect((await h.call(h.actor, 'patch', path, settings(invalid))).status).toBe(400);
 await expect(h.prisma.organizationSettings.update({ where: { organizationId: h.actor.organization.id }, data: { trackingExpiresInDays: 0 } })).rejects.toThrow();
 expect((await h.prisma.organizationSettings.findUniqueOrThrow({ where: { organizationId: h.actor.organization.id } })).trackingExpiresInDays).toBe(7);
 expect((await h.call(h.technician, 'patch', path, settings(2))).status).toBe(403);
 expect((await h.call(h.foreign, 'patch', path, settings(2))).status).toBe(404);
 expect((await h.call(h.actor, 'patch', path, settings(2))).status).toBe(200);
 const result = await h.call(h.actor, 'post', root(order) + '/rotate', {});
 expect(result.status).toBe(201);
 const latest = await h.prisma.publicTrackingToken.findFirstOrThrow({ where: { repairOrderId: order.id, revokedAt: null } });
 expect(latest.expiresAt.getTime() - Date.now()).toBeGreaterThan(1.99 * 86400000);
 expect(latest.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(2 * 86400000);
});
it('reauthenticates rotation after a real Repair lock wait and leaves previous links intact on downgrade', async () => {
 const order = (await h.create()).body.data;
 const before = await h.prisma.publicTrackingToken.findMany({ where: { repairOrderId: order.id } });
 const label = 'cx04-' + randomUUID();
 const url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('application_name', label); url.searchParams.set('connection_limit', '1');
 const waitingDb = new PrismaClient({ datasources: { db: { url: url.href } } }), holder = testClient();
 const held = Promise.withResolvers(), release = Promise.withResolvers();
 let pending;
 const holding = holder.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${order.id}::uuid FOR UPDATE`;
  held.resolve(); await release.promise;
 }, { timeout: 10000 });
 try {
  await held.promise;
  pending = h.call(h.actor, 'post', root(order) + '/rotate', {}, h.restart(waitingDb)).then(r => r);
  let blocked = false;
  for (let i = 0; i < 100; i++) {
   const rows = await h.prisma.$queryRaw`SELECT pid FROM pg_stat_activity WHERE application_name = ${label} AND wait_event_type = 'Lock'`;
   if (rows.length) { blocked = true; break; }
   await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(blocked).toBe(true);
  await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'TECHNICIAN' } });
  release.resolve(); await holding;
  expect((await pending).status).toBe(403);
  expect(await h.prisma.publicTrackingToken.findMany({ where: { repairOrderId: order.id } })).toEqual(before);
  expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'TRACKING_ROTATED' } })).toBe(0);
  expect((await view(order.tracking.token)).status).toBe(200);
 } finally {
  release.resolve(); await Promise.allSettled([holding, ...(pending ? [pending] : [])]);
  await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'OWNER' } });
  await waitingDb.$disconnect(); await holder.$disconnect();
 }
}, 15000);
it('rolls back order, number allocation, history and audit when capability persistence fails', async () => {
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 expect(schema).toMatch(/^test_run_[a-f0-9]{32}$/);
 await h.prisma.$executeRawUnsafe(`CREATE FUNCTION "${schema}"."reject_synthetic_tracking_intake"() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF EXISTS (SELECT 1 FROM "${schema}"."RepairOrder" WHERE id = NEW."repairOrderId" AND "reportedIssue" = 'Synthetic tracking rollback') THEN
   RAISE EXCEPTION 'Synthetic tracking insert rejection';
  END IF;
  RETURN NEW;
 END $$`);
 await h.prisma.$executeRawUnsafe(`CREATE TRIGGER reject_synthetic_tracking_intake BEFORE INSERT ON "${schema}"."PublicTrackingToken" FOR EACH ROW EXECUTE FUNCTION "${schema}"."reject_synthetic_tracking_intake"()`);
 const organizationId = h.actor.organization.id, year = new Date().getUTCFullYear();
 const before = { orders: await h.prisma.repairOrder.count({ where: { organizationId } }),
  audit: await h.prisma.auditLog.count({ where: { organizationId } }),
  history: await h.prisma.repairStatusHistory.count({ where: { organizationId } }),
  counter: await h.prisma.repairCounter.findUniqueOrThrow({ where: { organizationId_year: { organizationId, year } } }) };
 expect((await h.create({ reportedIssue: 'Synthetic tracking rollback' })).status).toBe(500);
 expect(await h.prisma.repairOrder.count({ where: { organizationId } })).toBe(before.orders);
 expect(await h.prisma.auditLog.count({ where: { organizationId } })).toBe(before.audit);
 expect(await h.prisma.repairStatusHistory.count({ where: { organizationId } })).toBe(before.history);
 expect(await h.prisma.repairCounter.findUniqueOrThrow({ where: { organizationId_year: { organizationId, year } } })).toEqual(before.counter);
});
