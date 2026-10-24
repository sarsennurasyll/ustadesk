import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import request from 'supertest';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { portalHarness } from './portal-approval.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { createRecoveryMailer } from '../../services/api/src/modules/auth/mail.js';
import { createAttachmentService } from '../../services/api/src/modules/attachments/service.js';
import { createStorage } from '../../services/api/src/modules/attachments/storage.js';
import { claimAttachmentDeletion, performAttachmentDeletion, runAttachmentDeletionOnce, DELETION_MAX_ATTEMPTS } from '../../services/api/src/modules/attachments/deletion-worker.js';
import { startServer } from '../../services/api/src/server.js';
import { parseEnv } from '../../services/api/src/config.js';
import { attachSynchronization } from '../../services/api/src/modules/synchronization/socket.js';
import { createSynchronization } from '../../apps/mobile/src/synchronization/controller.js';

let h, second, order, bytes, storage;
beforeAll(async () => {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 const url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema);
 second = new PrismaClient({ datasources: { db: { url: url.href } } });
 order = (await h.create()).body.data;
 bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } }).png().toBuffer();
 storage = createStorage();
});
afterAll(async () => { await second?.$disconnect(); await h?.close(); });

const root = () => `/repairs/${order.id}/attachments`;
async function photo() {
 const response = await request(h.app).post('/api/v1' + root() + '?requestId=' + randomUUID())
  .auth(h.actor.accessToken, { type: 'bearer' }).set('Content-Type', 'image/png').send(bytes);
 expect(response.status).toBe(201);
 const item = response.body.data;
 const signed = await h.call(h.actor, 'get', root() + '/' + item.id + '/download');
 expect(signed.status).toBe(200);
 return { ...item, url: signed.body.data.url };
}
const job = attachmentId => h.prisma.attachmentDeletion.findFirstOrThrow({ where: { attachmentId } });
const due = id => h.prisma.attachmentDeletion.update({ where: { id }, data: { availableAt: new Date(0) } });

it('AUD-001 commits logical revocation, audit and one deletion job before touching S3; retries are idempotent', async () => {
 const item = await photo();
 expect((await h.call(h.actor, 'delete', root() + '/' + item.id)).status).toBe(200);
 expect((await h.call(h.actor, 'get', root() + '/' + item.id + '/download')).status).toBe(404);
 const row = await h.prisma.attachment.findUniqueOrThrow({ where: { id: item.id } });
 expect(row.revokedAt).not.toBeNull(); expect(row.customerVisible).toBe(false);
 expect((await fetch(item.url)).status).toBe(200); // Existing capability expires within 60s unless bytes are removed earlier.
 expect(await job(item.id)).toMatchObject({ state: 'PENDING', attempts: 0 });
 await due((await job(item.id)).id);
 expect(await runAttachmentDeletionOnce(second, storage)).toBe(true);
 expect((await fetch(item.url)).status).toBe(404);
 expect(await job(item.id)).toMatchObject({ state: 'COMPLETED', attempts: 1, completedAt: expect.any(Date) });
 expect((await h.call(h.actor, 'delete', root() + '/' + item.id)).status).toBe(200);
 expect(await h.prisma.attachmentDeletion.count({ where: { attachmentId: item.id } })).toBe(1);
 expect(await h.prisma.auditLog.count({ where: { action: 'ATTACHMENT_REVOKED', details: { path: ['attachmentId'], equals: item.id } } })).toBe(1);
});

it('AUD-001 keeps active bytes and metadata when the real PostgreSQL transaction aborts', async () => {
 const item = await photo();
 // Additive, per-fixture constraint only in this dedicated test schema. No reset/drop.
 await h.prisma.$executeRawUnsafe(`ALTER TABLE "AttachmentDeletion" ADD CONSTRAINT "audit_revoke_rollback" CHECK ("attachmentId" <> '${item.id}'::uuid)`);
 expect((await h.call(h.actor, 'delete', root() + '/' + item.id)).status).toBe(500);
 expect((await h.prisma.attachment.findUniqueOrThrow({ where: { id: item.id } })).revokedAt).toBeNull();
 expect(await h.prisma.attachmentDeletion.count({ where: { attachmentId: item.id } })).toBe(0);
 expect(await h.prisma.auditLog.count({ where: { action: 'ATTACHMENT_REVOKED', details: { path: ['attachmentId'], equals: item.id } } })).toBe(0);
 expect((await fetch(item.url)).status).toBe(200);
 expect((await h.call(h.actor, 'get', root() + '/' + item.id + '/download')).status).toBe(200);
});

it('AUD-001 recovers a crash after physical delete, fences the old lease and completes through another DB connection', async () => {
 const item = await photo(); await h.call(h.actor, 'delete', root() + '/' + item.id); await due((await job(item.id)).id);
 const old = await claimAttachmentDeletion(h.prisma);
 expect(old.attachmentId).toBe(item.id);
 const row = await h.prisma.attachment.findUniqueOrThrow({ where: { id: item.id } });
 await storage.remove(row.objectKey); // Simulated crash between successful real S3 delete and acknowledgment.
 await h.prisma.attachmentDeletion.update({ where: { id: old.id }, data: { leaseUntil: new Date(0) } });
 const fresh = await claimAttachmentDeletion(second);
 expect(fresh.attempts).toBe(2); expect(fresh.leaseToken).not.toBe(old.leaseToken);
 expect(await performAttachmentDeletion(h.prisma, old, storage)).toBe(false);
 expect(await performAttachmentDeletion(second, fresh, storage)).toBe(true);
 expect((await job(item.id)).state).toBe('COMPLETED'); expect((await fetch(item.url)).status).toBe(404);
});

it('AUD-001 bounds S3 failure retries, stores safe error codes and never restores access', async () => {
 const item = await photo(); await h.call(h.actor, 'delete', root() + '/' + item.id);
 const failedStorage = { async remove() { throw new Error('placeholder-private-transport-error'); } };
 for (let attempt = 1; attempt <= DELETION_MAX_ATTEMPTS; attempt++) {
  await due((await job(item.id)).id);
  const claim = await claimAttachmentDeletion(second); expect(claim.attempts).toBe(attempt);
  expect(await performAttachmentDeletion(second, claim, failedStorage)).toBe(false);
  expect(await job(item.id)).toMatchObject({ state: attempt === DELETION_MAX_ATTEMPTS ? 'DEAD' : 'RETRY', errorCode: 'STORAGE_DELETE_FAILED' });
 }
 expect(await claimAttachmentDeletion(second)).toBeNull();
 expect(JSON.stringify(await job(item.id))).not.toContain('placeholder-private-transport-error');
 expect((await h.call(h.actor, 'get', root() + '/' + item.id + '/download')).status).toBe(404);
 expect((await fetch(item.url)).status).toBe(200);
});

it('AUD-001 admits one concurrent consumer and refuses to delete an unrevoked or foreign attachment', async () => {
 const item = await photo();
 await expect(h.prisma.attachmentDeletion.create({ data: { attachmentId: item.id, organizationId: h.foreign.organization.id } })).rejects.toMatchObject({ code: 'P2003' });
 expect((await h.call(h.foreign, 'delete', root() + '/' + item.id)).status).toBe(404);
 const invalid = await h.prisma.attachmentDeletion.create({ data: { attachmentId: item.id, organizationId: h.actor.organization.id } });
 await due(invalid.id);
 expect(await runAttachmentDeletionOnce(second, storage)).toBe(false);
 expect(await job(item.id)).toMatchObject({ state: 'DEAD', errorCode: 'ATTACHMENT_NOT_REVOKED' });
 expect((await fetch(item.url)).status).toBe(200);
 const next = await photo(); await h.call(h.actor, 'delete', root() + '/' + next.id); await due((await job(next.id)).id);
 const claims = await Promise.all([claimAttachmentDeletion(h.prisma), claimAttachmentDeletion(second)]);
 expect(claims.filter(Boolean)).toHaveLength(1);
 expect(await performAttachmentDeletion(second, claims.find(Boolean), storage)).toBe(true);
 expect((await fetch(next.url)).status).toBe(404);
});

it('AUD-001 original logout interleaving cannot leave active metadata after physical removal', async () => {
 const item = await photo();
 const actor = (await h.call(null, 'post', '/auth/login', { email: h.actor.user.email, password: 'placeholder-crm-password' })).body.data;
 let removed = 0;
 const interrupted = { ...storage, async remove(key) {
  removed++; await storage.remove(key);
  expect((await h.call(actor, 'post', '/auth/logout', {})).status).toBe(200);
 } };
 const service = createAttachmentService(h.prisma, process.env.JWT_ACCESS_SECRET, interrupted);
 await service.revoke('Bearer ' + actor.accessToken, order.id, item.id);
 expect(removed).toBe(0);
 expect((await h.prisma.attachment.findUniqueOrThrow({ where: { id: item.id } })).revokedAt).not.toBeNull();
 await due((await job(item.id)).id);
 expect(await runAttachmentDeletionOnce(second, interrupted)).toBe(true);
 expect(removed).toBe(1); expect((await job(item.id)).state).toBe('COMPLETED');
 expect((await fetch(item.url)).status).toBe(404);
});

it('AUD-002 returns identical accepted envelopes on real SMTP outage without leaking account or delivery data', async () => {
 let log = '';
 const app = createApp({ prisma: h.prisma, jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  logger: createLogger('warn', { write(value) { log += value; } }),
  recoveryMailer: createRecoveryMailer({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '1' }) });
 const known = await request(app).post('/api/v1/auth/forgot-password').send({ email: h.actor.user.email });
 const unknown = await request(app).post('/api/v1/auth/forgot-password').send({ email: `absent-${randomUUID()}@example.test` });
 expect([known.status, unknown.status]).toEqual([202, 202]);
 expect(known.body).toEqual({ data: { accepted: true } }); expect(unknown.body).toEqual(known.body);
 await app.locals.waitForRecovery();
 const reset = await h.prisma.passwordReset.findFirstOrThrow({ where: { userId: h.actor.user.id }, orderBy: { expiresAt: 'desc' } });
 expect(reset.consumedAt).not.toBeNull();
 expect(log).toContain('RECOVERY_MAIL_UNAVAILABLE'); expect(log).not.toContain(h.actor.user.email); expect(log).not.toContain(reset.tokenHash);
 expect(JSON.stringify(known.body)).not.toContain('delivered');
 const unavailable = createApp({ prisma: h.prisma, logger: createLogger('silent'), recoveryMailer: { configured: false } });
 const responses = await Promise.all([h.actor.user.email, `absent-${randomUUID()}@example.test`].map(email => request(unavailable).post('/api/v1/auth/forgot-password').send({ email })));
 expect(responses.map(r => r.status)).toEqual([503, 503]); expect(responses[0].body).toEqual(responses[1].body);
});

it('AUD-003 rejects missing/short JWT configuration before opening a server without exposing the input', async () => {
 const base = { DATABASE_URL: process.env.TEST_DATABASE_URL, NODE_ENV: 'test', PORT: 0, LOG_LEVEL: 'silent' };
 for (const secret of [undefined, '', 'placeholder-short']) {
  expect(() => parseEnv({ ...base, JWT_ACCESS_SECRET: secret })).toThrow('JWT_ACCESS_SECRET');
  await expect(startServer({ ...base, JWT_ACCESS_SECRET: secret })).rejects.toThrow('JWT_ACCESS_SECRET');
 }
 expect(() => parseEnv({ ...base, JWT_ACCESS_SECRET: 'placeholder-short' })).toThrow(/^Invalid environment: JWT_ACCESS_SECRET$/);
 expect(parseEnv({ ...base, JWT_ACCESS_SECRET: 'placeholder-valid-configuration-secret-32' }).PORT).toBe(0);
});

it('AUD-002 does not hold a known-account HTTP response open while SMTP is stalled', async () => {
 let release, started;
 const sending = new Promise(resolve => { started = resolve; });
 const blocked = new Promise(resolve => { release = resolve; });
 const app = createApp({ prisma: h.prisma, logger: createLogger('silent'), jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  recoveryMailer: { configured: true, async sendReset() { started(); await blocked; throw new Error('placeholder-local-smtp-outage'); } } });
 let timeout;
 try {
  const response = request(app).post('/api/v1/auth/forgot-password').send({ email: h.actor.user.email }).then(value => value);
  const result = await Promise.race([response, new Promise((resolve, reject) => { timeout = setTimeout(() => reject(new Error('HTTP waited for SMTP')), 1500); })]);
  expect(result.status).toBe(202); expect(result.body).toEqual({ data: { accepted: true } });
  await sending;
  const unknown = await request(app).post('/api/v1/auth/forgot-password').send({ email: `absent-${randomUUID()}@example.test` });
  expect(unknown.status).toBe(202); expect(unknown.body).toEqual(result.body);
 } finally { clearTimeout(timeout); release(); await app.locals.waitForRecovery(); }
 const active = await h.prisma.passwordReset.count({ where: { userId: h.actor.user.id, consumedAt: null } });
 expect(active).toBe(0);
});

it('AUD-004 refreshes a second client on committed unassigned intake without exposing it to a technician or foreign organization', async () => {
 const server = h.app.listen(0, '127.0.0.1'); await once(server, 'listening');
 const origin = `http://127.0.0.1:${server.address().port}`;
 const stop = attachSynchronization(server, { prisma: second, secret: process.env.JWT_ACCESS_SECRET, pollMs: 25 });
 const sockets = [], client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
 const key = ['repairs', h.actor.organization.id, 'workspace'];
 const observer = new QueryObserver(client, { queryKey: key, queryFn: async () => {
  const response = await fetch(origin + '/api/v1/repairs/workspace', { headers: { Authorization: 'Bearer ' + h.actor.accessToken } });
  expect(response.status).toBe(200); return (await response.json()).data;
 } });
 const unsubscribe = observer.subscribe(() => {}), sync = createSynchronization({ queryClient: client, organizationId: h.actor.organization.id });
 async function connect(actor) {
  const socket = io(origin, { autoConnect: false, reconnection: false, transports: ['websocket'], auth: { accessToken: actor.accessToken } }), events = [];
  sockets.push(socket); socket.on('sync:invalidate', event => events.push(event)); const ready = once(socket, 'sync:ready'); socket.connect(); await ready;
  return events;
 }
 async function until(fn) { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('Committed intake hint missing'); }
 try {
  await sync.ready();
  const registered = (await h.call(null, 'post', '/auth/register', { name: 'Synthetic admin', organizationName: 'Synthetic independent', email: `admin-${randomUUID()}@example.test`, password: 'placeholder-crm-password' })).body.data;
  await h.prisma.organizationMember.create({ data: { userId: registered.user.id, organizationId: h.actor.organization.id, role: 'ADMINISTRATOR' } });
  const admin = (await h.call(registered, 'post', '/auth/switch-organization', { organizationId: h.actor.organization.id })).body.data;
  const own = await connect(h.actor), administrator = await connect(admin), technician = await connect(h.technician), foreign = await connect(h.foreign);
  const response = await h.call(admin, 'post', '/repairs', { customerId: h.customer.id, deviceId: h.device.id, requestId: randomUUID(), reportedIssue: 'Synthetic realtime intake' });
  expect(response.status).toBe(201); const created = response.body.data;
  expect(client.getQueryData(key).items.some(row => row.id === created.id)).toBe(false);
  await until(() => own.some(event => event.eventId === created.id) && administrator.some(event => event.eventId === created.id));
  const hint = own.find(event => event.eventId === created.id);
  expect(hint.topics).toEqual(['repairs']); expect(hint.kind).toBe('STATUS');
  await sync.invalidate(hint);
  expect(client.getQueryData(key).items.some(row => row.id === created.id)).toBe(true);
  expect(technician.some(event => event.eventId === created.id)).toBe(false); expect(foreign.some(event => event.eventId === created.id)).toBe(false);
  expect(JSON.stringify(hint)).not.toContain(created.reportedIssue);
  const before = own.filter(event => event.eventId === created.id).length;
  await new Promise(r => setTimeout(r, 100)); expect(own.filter(event => event.eventId === created.id)).toHaveLength(before);
  let rolledBackId;
  await expect(h.prisma.$transaction(async tx => {
   const row = await tx.repairOrder.create({ data: { organizationId: h.actor.organization.id, customerId: h.customer.id, deviceId: h.device.id,
    requestId: randomUUID(), number: 'AUD-' + randomUUID().slice(0, 8), fingerprint: 'synthetic-rollback', reportedIssue: 'Synthetic uncommitted intake' } });
   rolledBackId = row.id; await new Promise(r => setTimeout(r, 100));
   expect(own.some(event => event.eventId === rolledBackId)).toBe(false);
   throw new Error('synthetic intake rollback');
  })).rejects.toThrow('synthetic intake rollback');
  expect(await h.prisma.repairOrder.findUnique({ where: { id: rolledBackId } })).toBeNull();
  expect(own.some(event => event.eventId === rolledBackId)).toBe(false);
 } finally { unsubscribe(); sync.stop(); client.clear(); sockets.forEach(socket => socket.disconnect()); await stop(); }
});
