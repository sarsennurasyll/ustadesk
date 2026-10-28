import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { portalHarness } from '../integration/portal-approval.js';
import { enqueueRepairEvent } from '../../services/api/src/modules/notifications/outbox.js';
import { claimNext, deliverClaim, runOnce, MAX_ATTEMPTS } from '../../services/api/src/modules/notifications/worker.js';
let h, second;
beforeAll(async () => {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 const url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema);
 second = new PrismaClient({ datasources: { db: { url: url.href } } });
});
afterAll(async () => { await second?.$disconnect(); await h?.close(); });
const event = () => h.prisma.notificationEvent.findFirstOrThrow({ where: { state: 'PENDING' }, orderBy: { createdAt: 'desc' } });
async function drain() { while (await runOnce(h.prisma)) { /* only real local deliveries */ } }
async function due(id) { await h.prisma.notificationEvent.update({ where: { id }, data: { availableAt: new Date(0) } }); }
async function expired(id) { await h.prisma.notificationEvent.update({ where: { id }, data: { leaseUntil: new Date(0) } }); }

it('commits domain events atomically, deduplicates producers, and rolls back both records on failure', async () => {
 const input = { assignedMemberId: h.member.id, requestId: randomUUID() };
 const first = await h.create(input), retry = await h.create(input);
 expect(first.status).toBe(201);
 expect(retry.status).toBe(201);
 // The raw tracking capability is returned once; domain retry and outbox remain idempotent.
 const { tracking, ...persistedOrder } = first.body.data;
 expect(tracking.url).toBe(new URL('/tracking/' + tracking.token, 'http://127.0.0.1:5173').href);
 expect(retry.body).toEqual({ data: persistedOrder });
 expect(retry.body.data).not.toHaveProperty('tracking');
 expect(await h.prisma.publicTrackingToken.count({ where: { repairOrderId: persistedOrder.id } })).toBe(1);
 const order = first.body.data;
 expect(await h.prisma.notificationEvent.count({ where: { repairOrderId: order.id } })).toBe(1);
 expect(await h.prisma.notification.count()).toBe(0);
 const key = 'rollback:' + randomUUID();
 await expect(h.prisma.$transaction(async tx => {
  await tx.repairOrder.update({ where: { id: order.id }, data: { reportedIssue: 'Must roll back' } });
  await enqueueRepairEvent(tx, { organizationId: order.organizationId, repairOrderId: order.id, kind: 'STATUS', dedupKey: key });
  throw new Error('Synthetic domain failure');
 })).rejects.toThrow('Synthetic domain failure');
 expect((await h.prisma.repairOrder.findUnique({ where: { id: order.id } })).reportedIssue).toBe(order.reportedIssue);
 expect(await h.prisma.notificationEvent.count({ where: { dedupKey: key } })).toBe(0);
 const enqueue = tx => enqueueRepairEvent(tx, { organizationId: order.organizationId, repairOrderId: order.id, kind: 'STATUS', dedupKey: key });
 await Promise.all([h.prisma.$transaction(enqueue), second.$transaction(enqueue)]);
 expect(await h.prisma.notificationEvent.count({ where: { dedupKey: key } })).toBe(2); // owner + assigned technician
 await drain();
});

it('uses independent connections for claims and commits a single local receipt under duplicate consumers', async () => {
 await h.create({ assignedMemberId: h.member.id });
 const row = await event(); await due(row.id);
 const claims = await Promise.all([claimNext(h.prisma), claimNext(second)]);
 const claim = claims.find(Boolean);
 expect(claim.id).toBe(row.id);
 expect(claims.filter(Boolean)).toHaveLength(1);
 expect(await Promise.all([deliverClaim(h.prisma, claim), deliverClaim(second, claim)])).toContain(true);
 expect(await h.prisma.notification.count({ where: { eventId: row.id } })).toBe(1);
 expect(await deliverClaim(second, claim)).toBe(false);
 expect((await h.prisma.notificationAttempt.findMany({ where: { eventId: row.id } })).map(x => x.state)).toEqual(['DELIVERED']);
});

it('recovers a crashed lease with persisted backoff and fences the old worker', async () => {
 await h.create({ assignedMemberId: h.member.id });
 const row = await event(); await due(row.id);
 const old = await claimNext(h.prisma);
 await expired(row.id);
 expect(await claimNext(second)).toBeNull();
 const waiting = await h.prisma.notificationEvent.findUnique({ where: { id: row.id } });
 expect(waiting.state).toBe('RETRY');
 expect(waiting.availableAt.getTime()).toBeGreaterThan(Date.now());
 expect(await claimNext(second)).toBeNull();
 await due(row.id);
 const fresh = await claimNext(second);
 expect(fresh.attempts).toBe(2);
 expect(await deliverClaim(h.prisma, old)).toBe(false);
 expect(await deliverClaim(second, fresh)).toBe(true);
 expect((await h.prisma.notificationAttempt.findMany({ where: { eventId: row.id }, orderBy: { number: 'asc' } })).map(x => x.state)).toEqual(['ABANDONED', 'DELIVERED']);
 expect(await h.prisma.notification.count({ where: { eventId: row.id } })).toBe(1);
});

it('records real PostgreSQL delivery failures, stops at the retry ceiling, and never reports delivery', async () => {
 await h.create({ assignedMemberId: h.member.id });
 const row = await event(); await due(row.id);
 // A real database fault, scoped to this event in the isolated test schema; no mock consumer.
 await h.prisma.$executeRawUnsafe(`ALTER TABLE "NotificationEvent" ADD CONSTRAINT "task_delivery_fault" CHECK (state <> 'DELIVERED' OR "id" <> '${row.id}'::uuid)`);
 for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  await due(row.id);
  const claim = await claimNext(second);
  expect(claim.attempts).toBe(attempt);
  expect(await deliverClaim(h.prisma, claim)).toBe(false);
 }
 expect((await h.prisma.notificationEvent.findUnique({ where: { id: row.id } })).state).toBe('DEAD');
 expect(await claimNext(second)).toBeNull();
 expect(await h.prisma.notification.count({ where: { eventId: row.id } })).toBe(0);
 const attempts = await h.prisma.notificationAttempt.findMany({ where: { eventId: row.id } });
 expect(attempts).toHaveLength(MAX_ATTEMPTS);
 expect(attempts.every(x => x.state === 'FAILED' && x.errorCode === 'LOCAL_DELIVERY_FAILED')).toBe(true);
});

it('stops recovering crashed consumers at the claim ceiling without creating a receipt', async () => {
 await h.create({ assignedMemberId: h.member.id });
 const row = await event();
 for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  await due(row.id);
  const claim = await claimNext(second);
  expect(claim.attempts).toBe(attempt);
  await expired(row.id);
  expect(await claimNext(h.prisma)).toBeNull();
  expect(await deliverClaim(second, claim)).toBe(false);
 }
 const terminal = await h.prisma.notificationEvent.findUnique({ where: { id: row.id } });
 expect(terminal.state).toBe('DEAD');
 expect(terminal.leaseToken).toBeNull();
 await due(row.id);
 expect(await claimNext(second)).toBeNull();
 expect(await h.prisma.notification.count({ where: { eventId: row.id } })).toBe(0);
 const attempts = await h.prisma.notificationAttempt.findMany({ where: { eventId: row.id } });
 expect(attempts).toHaveLength(MAX_ATTEMPTS);
 expect(attempts.every(x => x.state === 'ABANDONED' && x.errorCode === 'LEASE_EXPIRED')).toBe(true);
});

it('filters HTTP history by tenant and recipient, rejects forged scope, malformed queries and anonymous access', async () => {
 const result = await h.call(h.technician, 'get', '/notifications?pageSize=1');
 expect(result.status).toBe(200);
 expect(result.body.data.items).toHaveLength(1);
 expect(result.body.data.pagination.total).toBeGreaterThan(1);
 const id = result.body.data.items[0].id;
 expect((await h.call(h.technician, 'get', '/notifications/' + id)).status).toBe(200);
 expect((await h.call(h.foreign, 'get', '/notifications/' + id)).status).toBe(404);
 expect((await h.call(h.actor, 'get', '/notifications/' + id)).status).toBe(404);
 expect((await h.call(h.foreign, 'get', '/notifications')).body.data.items).toEqual([]);
 expect((await h.call(h.actor, 'get', '/notifications?organizationId=' + h.foreign.organization.id)).status).toBe(400);
 expect((await h.call(h.actor, 'get', '/notifications?pageSize=101')).status).toBe(400);
 expect((await h.call(h.actor, 'get', '/notifications/not-a-uuid')).status).toBe(400);
 expect((await h.call(null, 'get', '/notifications')).status).toBe(401);
 expect(result.headers['cache-control']).toBe('no-store');
 expect(JSON.stringify(result.body)).not.toContain('leaseToken');
});

it('produces status and approval events with domain writes and no duplicate approval on HTTP retry', async () => {
 const { order, row } = await h.draft();
 expect(await h.prisma.notificationEvent.count({ where: { repairOrderId: order.id, kind: 'STATUS' } })).toBe(2);
 const payload = { version: row.version, decision: 'APPROVE', comment: '', confirmed: true, requestId: randomUUID() };
 expect((await h.publicCall(row, 'post', payload)).status).toBe(200);
 expect((await h.publicCall(row, 'post', payload)).status).toBe(200);
 expect(await h.prisma.notificationEvent.count({ where: { repairOrderId: order.id, kind: 'APPROVAL' } })).toBe(1);
 const assignment = await h.call(h.actor, 'patch', '/repairs/' + order.id + '/assignment', { assignedMemberId: h.member.id });
 expect(assignment.status).toBe(200);
 expect((await h.call(h.actor, 'patch', '/repairs/' + order.id + '/assignment', { assignedMemberId: h.member.id })).status).toBe(200);
 expect(await h.prisma.notificationEvent.count({ where: { repairOrderId: order.id, kind: 'ASSIGNMENT' } })).toBe(1);
 await drain();
});

it('enforces composite tenant FKs and skips revoked recipients without a false receipt', async () => {
 await expect(h.prisma.notificationEvent.create({ data: { organizationId: h.foreign.organization.id, recipientId: h.member.id, kind: 'STATUS', dedupKey: randomUUID() } })).rejects.toThrow();
 await h.create({ assignedMemberId: h.member.id });
 const row = await event(); await due(row.id);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: false } });
 expect(await runOnce(second)).toBe(true);
 expect((await h.prisma.notificationEvent.findUnique({ where: { id: row.id } })).state).toBe('SKIPPED');
 expect(await h.prisma.notification.count({ where: { eventId: row.id } })).toBe(0);
});
