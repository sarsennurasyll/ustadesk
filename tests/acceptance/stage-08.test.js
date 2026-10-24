import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createFormControl } from 'react-hook-form';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { enqueueScheduledNotifications } from '../../services/api/src/modules/notifications/scheduled.js';
import { enqueueRepairEvent } from '../../services/api/src/modules/notifications/outbox.js';
import { runOnce, claimNext, deliverClaim, MAX_ATTEMPTS } from '../../services/api/src/modules/notifications/worker.js';
import { runDeliveryOnce } from '../../services/api/src/modules/notifications/delivery-worker.js';
import { attachSynchronization } from '../../services/api/src/modules/synchronization/socket.js';
import { createSynchronization } from '../../apps/mobile/src/synchronization/controller.js';
import { createApiClient } from '../../packages/shared/src/client.js';
let h, server, stop, url;
const clients = [];
const now = new Date('2030-01-01T12:00:00Z');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) { for (let i = 0; i < 100; i++) { if (fn()) return; await pause(20); } throw new Error('Condition timed out'); }
beforeAll(async () => {
 // This suite scans every tenant and drains every due job in its schema.
 // Match portalHarness isolation rather than consuming parallel suites' events.
 const previous = process.env.TEST_DATABASE_URL, database = isolatedTestUrl(previous);
 await prepareTestSchema(database);
 process.env.TEST_DATABASE_URL = database;
 try { h = await repairHarness(); } finally { process.env.TEST_DATABASE_URL = previous; }
 server = h.app.listen(0, '127.0.0.1'); await once(server, 'listening');
 stop = attachSynchronization(server, { prisma: h.prisma, secret: process.env.JWT_ACCESS_SECRET, pollMs: 30 });
 url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => { clients.forEach(socket => socket.disconnect()); await stop?.(); await h?.close(); });
async function event() {
 const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
 const row = await h.prisma.notificationEvent.findFirstOrThrow({ where: { repairOrderId: order.id } });
 await h.prisma.notificationEvent.update({ where: { id: row.id }, data: { availableAt: new Date(0) } });
 return row;
}
async function drain() { while (await runOnce(h.prisma)) { /* committed inbox */ } }
const rows = (order, kind) => h.prisma.notificationEvent.findMany({ where: { repairOrderId: order.id, kind } });
async function item(quantity, minimumQuantity) {
 return h.prisma.inventoryItem.create({ data: { organizationId: h.actor.organization.id, name: 'Synthetic part', sku: randomUUID(), purchasePriceMinor: '100', salePriceMinor: '200', quantity, minimumQuantity, stockValueMinor: String(quantity * 100) } });
}
it('enqueues approaching repair deadlines to the owner and assigned technician exactly once', async () => {
 const order = (await h.create({ assignedMemberId: h.member.id, expectedAt: '2030-01-02T00:00:00Z' })).body.data;
 await enqueueScheduledNotifications(h.prisma, now); await enqueueScheduledNotifications(h.prisma, now);
 expect(await rows(order, 'DEADLINE')).toHaveLength(2);
});
it('does not notify completed, cancelled or declined repair deadlines', async () => {
 for (const status of ['DELIVERED', 'CANCELLED', 'DECLINED']) {
  const order = (await h.create({ expectedAt: '2030-01-02T00:00:00Z' })).body.data;
  await h.prisma.repairOrder.update({ where: { id: order.id }, data: { status } });
  await enqueueScheduledNotifications(h.prisma, now); expect(await rows(order, 'DEADLINE')).toEqual([]);
 }
});
it('ignores deadlines beyond the next 24 hours and absent deadlines', async () => {
 for (const extra of [{}, { expectedAt: '2030-01-04T00:00:00Z' }]) {
  const order = (await h.create(extra)).body.data;
  await enqueueScheduledNotifications(h.prisma, now); expect(await rows(order, 'DEADLINE')).toEqual([]);
 }
});
it('deduplicates daily low-stock notifications and includes reserved stock in availability', async () => {
 const part = await item(3, 1);
 await h.prisma.inventoryItem.update({ where: { id: part.id }, data: { reservedQuantity: 2 } });
 await Promise.all([enqueueScheduledNotifications(h.prisma, now), enqueueScheduledNotifications(h.prisma, now)]);
 const events = await h.prisma.notificationEvent.findMany({ where: { dedupKey: `low-stock:${part.id}:2030-01-01` } });
 expect(events).toHaveLength(1); expect(events[0].recipientId).toBe(h.actor.membership.id);
});
it('does not produce low-stock reminders for sufficient stock', async () => {
 const part = await item(3, 1); await enqueueScheduledNotifications(h.prisma, now);
 expect(await h.prisma.notificationEvent.count({ where: { dedupKey: `low-stock:${part.id}:2030-01-01` } })).toBe(0);
});
it('keeps scheduled inbox records scoped to tenant and recipient', async () => {
 await drain();
 const own = await h.call(h.actor, 'get', '/notifications');
 expect(own.status).toBe(200); expect(own.body.data.items.length).toBeGreaterThan(0);
 const id = own.body.data.items[0].id;
 expect((await h.call(h.foreign, 'get', '/notifications/' + id)).status).toBe(404);
 expect((await h.call(h.technician, 'get', '/notifications/' + id)).status).toBe(404);
});
it('commits one receipt despite repeated consumers', async () => {
 await drain(); const row = await event(), claim = await claimNext(h.prisma);
 expect(claim.id).toBe(row.id);
 await Promise.all([deliverClaim(h.prisma, claim), deliverClaim(h.prisma, claim)]);
 expect(await h.prisma.notification.count({ where: { eventId: row.id } })).toBe(1);
 expect(await deliverClaim(h.prisma, claim)).toBe(false);
});
it('rolls back outbox records with their domain transaction', async () => {
 const order = (await h.create()).body.data, dedupKey = randomUUID();
 await expect(h.prisma.$transaction(async tx => {
  await enqueueRepairEvent(tx, { organizationId: order.organizationId, repairOrderId: order.id, kind: 'STATUS', dedupKey });
  throw new Error('Synthetic rollback');
 })).rejects.toThrow('Synthetic rollback');
 expect(await h.prisma.notificationEvent.count({ where: { dedupKey } })).toBe(0);
});
it('fences crashed workers and stops retrying at the ceiling without false delivery', async () => {
 await drain(); const row = await event();
 for (let i = 0; i < MAX_ATTEMPTS; i++) {
  await h.prisma.notificationEvent.update({ where: { id: row.id }, data: { availableAt: new Date(0) } });
  const claim = await claimNext(h.prisma);
  await h.prisma.notificationEvent.update({ where: { id: row.id }, data: { leaseUntil: new Date(0) } });
  expect(await claimNext(h.prisma)).toBeNull(); expect(await deliverClaim(h.prisma, claim)).toBe(false);
 }
 expect((await h.prisma.notificationEvent.findUniqueOrThrow({ where: { id: row.id } })).state).toBe('DEAD');
 expect(await h.prisma.notification.count({ where: { eventId: row.id } })).toBe(0);
});
it('records unconfigured Expo delivery without reporting external success', async () => {
 await drain();
 await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty', notificationPush: true });
 const row = await event(); await drain();
 await h.prisma.notificationDelivery.updateMany({ where: { eventId: row.id }, data: { availableAt: new Date(0) } });
 while (await runDeliveryOnce(h.prisma)) { /* no external transport */ }
 expect((await h.prisma.notificationDelivery.findFirstOrThrow({ where: { eventId: row.id, channel: 'EXPO' } })).state).toBe('UNCONFIGURED');
});
it('refuses anonymous sockets and arbitrary foreign room subscriptions', async () => {
 const anonymous = io(url, { autoConnect: false, reconnection: false }); clients.push(anonymous);
 const error = once(anonymous, 'connect_error'); anonymous.connect(); expect((await error)[0].message).toBe('UNAUTHORIZED');
 const socket = io(url, { autoConnect: false, auth: { accessToken: h.actor.accessToken } }); clients.push(socket);
 const ready = once(socket, 'sync:ready'); socket.connect(); await ready;
 expect(await socket.timeout(1000).emitWithAck('subscribe', `tenant:${h.foreign.organization.id}`)).toMatchObject({ error: { code: 'FORBIDDEN' } });
 socket.disconnect();
});
it('reconnect restores real REST data missed while disconnected and deduplicates hints', async () => {
 const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
 let reads = 0;
 const key = ['repairs', h.actor.organization.id];
 const observer = new QueryObserver(client, { queryKey: key, queryFn: async () => { reads++; return (await h.call(h.actor, 'get', '/repairs/workspace')).body.data; } });
 const unsubscribe = observer.subscribe(() => {}), sync = createSynchronization({ queryClient: client, organizationId: h.actor.organization.id });
 const socket = io(url, { autoConnect: false, auth: { accessToken: h.actor.accessToken } }); clients.push(socket);
 socket.on('sync:ready', () => sync.ready()); socket.on('sync:invalidate', event => sync.invalidate(event));
 try {
  socket.connect(); await until(() => sync.store.getState().state === 'ready'); socket.disconnect(); sync.offline();
  const order = (await h.create()).body.data;
  socket.connect(); await until(() => client.getQueryData(key)?.items.some(row => row.id === order.id));
  expect(client.getQueryData(key).items.some(row => row.id === order.id)).toBe(true);
  await sync.ready(); await sync.invalidate({ sequence: 100000, topics: ['repairs'] }); const count = reads;
  await sync.invalidate({ sequence: 100000, topics: ['repairs'] }); expect(reads).toBe(count);
 } finally { socket.disconnect(); sync.stop(); unsubscribe(); client.clear(); }
});
it('failed offline mutation retains RHF input and never creates a repair or success state', async () => {
 const client = new QueryClient({ defaultOptions: { mutations: { retry: false, networkMode: 'always' } } });
 const form = createFormControl({ defaultValues: { reportedIssue: '' } });
 const unsubscribe = form.subscribe({ formState: { values: true }, callback: () => {} });
 form.register('reportedIssue'); form.setValue('reportedIssue', 'Synthetic unsaved draft');
 const where = { organizationId: h.actor.organization.id };
 const before = await h.prisma.repairOrder.count({ where });
 const mutation = client.getMutationCache().build(client, { mutationFn: data => createApiClient('http://127.0.0.1:1').post('/api/v1/repairs', data) });
 await expect(mutation.execute(form.getValues())).rejects.toThrow();
 expect(mutation.state.status).toBe('error'); expect(form.getValues('reportedIssue')).toBe('Synthetic unsaved draft');
 expect(await h.prisma.repairOrder.count({ where })).toBe(before); unsubscribe(); client.clear();
});
it('delivers email to local Mailpit with a persisted channel receipt', async () => {
 await drain();
 await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'en', timeZone: 'Asia/Almaty', notificationEmail: true });
 const row = await event(); await drain();
 await h.prisma.notificationDelivery.updateMany({ where: { eventId: row.id }, data: { availableAt: new Date(0) } });
 while (await runDeliveryOnce(h.prisma)) { /* Mailpit only */ }
 const receipt = await h.prisma.notificationDelivery.findFirstOrThrow({ where: { eventId: row.id, channel: 'EMAIL' } });
 expect(receipt.state).toBe('DELIVERED');
 const origin = new URL(process.env.MAILPIT_URL);
 if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Local Mailpit required');
 const recipient = row.recipientId === h.member.id ? h.foreign.user.email : h.actor.user.email;
 const search = await (await fetch(new URL('/api/v1/search?query=' + encodeURIComponent(`to:${recipient}`), origin))).json();
 let found = false;
 for (const summary of search.messages) {
  const message = await (await fetch(new URL(`/api/v1/message/${summary.ID}`, origin))).json();
  if (JSON.stringify(message).includes(receipt.id + '@notifications.example.test')) { expect(message.Text.trim()).toBe('Order assigned'); found = true; break; }
 }
 expect(found).toBe(true);
});
it('disconnects a revoked socket without any client traffic', async () => {
 const response = await h.call(null, 'post', '/auth/register', { name: 'Synthetic socket', organizationName: 'Synthetic socket workshop', email: `socket-${randomUUID()}@example.test`, password: 'placeholder-socket-password' });
 expect(response.status).toBe(201);
 const actor = response.body.data;
 const socket = io(url, { autoConnect: false, auth: { accessToken: actor.accessToken } }); clients.push(socket);
 const ready = once(socket, 'sync:ready'); socket.connect(); await ready;
 await h.prisma.session.updateMany({ where: { membershipId: actor.membership.id }, data: { revokedAt: new Date() } });
 await until(() => !socket.connected); expect(socket.connected).toBe(false);
});
