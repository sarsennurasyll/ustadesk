import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { it, expect } from 'vitest';
import { notificationWorkerFixture, pendingEvents } from './notification-worker-fixture.js';
import { startNotificationWorker } from '../../services/api/src/modules/notifications/worker.js';

async function tenants(h) {
 return [h.recipient, await h.createRecipient(), await h.createRecipient()].sort((a, b) => a.organization.id.localeCompare(b.organization.id));
}
async function stock(prisma, rows) {
 await prisma.inventoryItem.createMany({ data: rows.map(row => ({ organizationId: row.organization.id, name: 'Synthetic interleaved stock', sku: randomUUID(), minimumQuantity: 1, purchasePriceMinor: '100', salePriceMinor: '200' })) });
}
function readBarrier(prisma, target) {
 let release, observed;
 const gate = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const reader = prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'RepairOrder' && operation === 'findMany' && args.where.organizationId === target) { observed(); await gate; }
  return result;
 } } });
 return { reader, release, selected };
}

it('delivers committed inbox and local email before the last tenant finishes without bypassing future retries', async () => {
 const h = await notificationWorkerFixture(); let stop, b;
 try {
  const rows = await tenants(h); b = readBarrier(h.prisma, rows.at(-1).organization.id);
  await h.prisma.organizationSettings.update({ where: { organizationId: h.recipient.organization.id }, data: { notificationEmail: true } });
  const [waiting] = await pendingEvents(h.prisma, h.recipient, 1, { state: 'RETRY', attempts: 1, availableAt: new Date(Date.now() + 60000) });
  await h.prisma.notificationAttempt.create({ data: { eventId: waiting, number: 1, state: 'FAILED', errorCode: 'LOCAL_DELIVERY_FAILED', finishedAt: new Date() } });
  const retry = await h.prisma.notificationEvent.findUniqueOrThrow({ where: { id: waiting } });
  const ids = await pendingEvents(h.prisma, h.recipient, 2);
  stop = startNotificationWorker(b.reader, { error() {} }); await b.selected;
  expect(await h.prisma.notification.count({ where: { eventId: { in: ids } } })).toBe(2);
  expect(await h.prisma.notificationAttempt.count({ where: { eventId: { in: ids }, number: 1, state: 'DELIVERED' } })).toBe(2);
  expect(await h.prisma.notificationDelivery.count({ where: { eventId: { in: ids }, channel: 'EMAIL', state: 'DELIVERED', attempts: 1 } })).toBe(2);
  expect(await h.prisma.notificationEvent.findUniqueOrThrow({ where: { id: waiting } })).toEqual(retry);
  expect(await h.prisma.notification.count({ where: { eventId: waiting } })).toBe(0);
  const origin = new URL(process.env.MAILPIT_URL);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Only loopback Mailpit is allowed');
  const messages = await (await fetch(new URL('/api/v1/search?query=' + encodeURIComponent('to:' + h.recipient.user.email), origin))).json();
  expect(messages.messages).toHaveLength(2);
 } finally { b?.release(); await stop?.(); await h.close(); }
}, 15000);

it('releases the tenant lock before interleaved delivery and stops before another tenant or channel', async () => {
 const h = await notificationWorkerFixture(), db = new PrismaClient({ datasources: { db: { url: h.url } } });
 let stop, closing, observed, release, armed = true;
 const gate = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const reader = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'Notification' && operation === 'upsert' && armed) { armed = false; observed(); await gate; }
  return result;
 } } });
 try {
  const rows = await tenants(h); await stock(h.prisma, rows);
  await h.prisma.organizationSettings.updateMany({ data: { notificationPush: true } });
  stop = startNotificationWorker(reader, { error() {} }); await selected;
  const events = await h.prisma.notificationEvent.findMany();
  expect(events).toHaveLength(1); expect(events[0].organizationId).toBe(rows[0].organization.id);
  const locked = await db.$transaction(tx => tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${rows[0].organization.id}::uuid FOR UPDATE NOWAIT`);
  expect(locked.map(row => row.id)).toEqual([rows[0].organization.id]);
  closing = stop(); release(); await closing;
  expect(await h.prisma.notification.count()).toBe(1);
  expect(await h.prisma.notificationEvent.count()).toBe(1);
  expect(await h.prisma.notificationDelivery.findMany()).toMatchObject([{ state: 'PENDING', attempts: 0, channel: 'EXPO' }]);
 } finally { release(); if (closing) await closing; else await stop?.(); await db.$disconnect(); await h.close(); }
}, 15000);

it('checks an idle queue during a large scan with a time-based budget rather than polling for every tenant', async () => {
 const h = await notificationWorkerFixture(), db = new PrismaClient({ datasources: { db: { url: h.url } }, log: [{ emit: 'event', level: 'query' }] });
 let stop, b, claims = 0;
 db.$on('query', event => { if (event.query.includes('SKIP LOCKED')) claims++; });
 try {
  const extra = Array.from({ length: 149 }, () => ({ id: randomUUID(), name: 'Synthetic empty scan tenant' }));
  await h.prisma.organization.createMany({ data: extra });
  const last = [...extra.map(row => row.id), h.recipient.organization.id].sort().at(-1);
  b = readBarrier(db, last); const start = performance.now();
  stop = startNotificationWorker(b.reader, { error() {} }); await b.selected;
  const elapsed = performance.now() - start;
  expect(claims).toBeGreaterThan(0);
  expect(claims).toBeLessThanOrEqual(2 * (Math.ceil(elapsed / 250) + 1));
  expect(claims).toBeLessThan(150);
  expect(await h.prisma.notificationEvent.count()).toBe(0);
 } finally { b?.release(); await stop?.(); await db.$disconnect(); await h.close(); }
}, 15000);

it('continues tenant scheduling after a real interleaved claim failure and logs only a safe fixed code', async () => {
 const h = await notificationWorkerFixture(); let stop, closing, b; const errors = [];
 try {
  const rows = await tenants(h); await stock(h.prisma, rows);
  const [id] = await pendingEvents(h.prisma, h.recipient, 1);
  // Retain existing synthetic data; a subsequent claim UPDATE hits a real CHECK.
  await h.prisma.$executeRawUnsafe(`ALTER TABLE "NotificationEvent" ADD CONSTRAINT "synthetic_claim_fault" CHECK ("kind" <> 'STATUS') NOT VALID`);
  b = readBarrier(h.prisma, rows.at(-1).organization.id);
  stop = startNotificationWorker(b.reader, { error: (...args) => errors.push(args) }); await b.selected;
  expect(errors.length).toBeGreaterThan(0);
  expect(errors.every(args => JSON.stringify(args) === JSON.stringify([{ code: 'NOTIFICATION_WORKER_FAILED' }, 'Notification worker failed']))).toBe(true);
  expect(await h.prisma.notificationEvent.count({ where: { kind: 'LOW_STOCK' } })).toBe(2);
  closing = stop(); b.release(); await closing;
  expect(await h.prisma.notificationEvent.count({ where: { kind: 'LOW_STOCK' } })).toBe(3);
  expect(await h.prisma.notificationEvent.findUniqueOrThrow({ where: { id } })).toMatchObject({ state: 'PENDING', attempts: 0 });
  expect(await h.prisma.notificationAttempt.count({ where: { eventId: id } })).toBe(0);
 } finally { b?.release(); if (closing) await closing; else await stop?.(); await h.close(); }
}, 15000);
