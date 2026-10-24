import { PrismaClient } from '@prisma/client';
import { it, expect } from 'vitest';
import { startNotificationWorker } from '../../services/api/src/modules/notifications/worker.js';
import { notificationWorkerFixture, pendingEvents } from './notification-worker-fixture.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const logger = { error() {} };
async function delivered(prisma, ids) {
 return prisma.notificationEvent.count({ where: { id: { in: ids }, state: 'DELIVERED' } });
}
async function until(check, timeout = 3000) {
 const end = Date.now() + timeout;
 while (Date.now() < end) { if (await check()) return; await pause(20); }
 throw new Error('Notification queue condition timed out');
}

it('drains a committed backlog without sleeping for each queued receipt', async () => {
 const h = await notificationWorkerFixture(); let stop;
 try {
  const ids = await pendingEvents(h.prisma, h.recipient, 24);
  stop = startNotificationWorker(h.prisma, logger);
  await until(async () => await delivered(h.prisma, ids) === ids.length);
  expect(await h.prisma.notification.count({ where: { eventId: { in: ids } } })).toBe(24);
  expect(await h.prisma.notificationAttempt.count({ where: { eventId: { in: ids }, number: 1, state: 'DELIVERED' } })).toBe(24);
  expect(await h.prisma.notificationEvent.count({ where: { id: { in: ids }, attempts: { gt: 1 } } })).toBe(0);
 } finally { await stop?.(); await h.close(); }
}, 15000);

it('retains an idle polling delay rather than spinning when no work is eligible', async () => {
 const h = await notificationWorkerFixture(); let stop, claims = 0;
 const db = new PrismaClient({ datasources: { db: { url: h.url } }, log: [{ emit: 'event', level: 'query' }] });
 db.$on('query', e => { if (e.query.includes('SKIP LOCKED')) claims++; });
 try {
  stop = startNotificationWorker(db, logger); await pause(300); claims = 0; await pause(600);
  expect(claims).toBeGreaterThan(0); expect(claims).toBeLessThanOrEqual(12);
  await stop(); stop = null;
  claims = 0; await pause(300); expect(claims).toBe(0);
 } finally { await stop?.(); await db.$disconnect(); await h.close(); }
}, 15000);

it('keeps claims and receipts unique across independent consumers and organizations', async () => {
 const h = await notificationWorkerFixture(); let stopFirst, stopSecond;
 const db = new PrismaClient({ datasources: { db: { url: h.url } } });
 try {
  const foreign = await h.createRecipient();
  const first = await pendingEvents(h.prisma, h.recipient, 12), second = await pendingEvents(h.prisma, foreign, 12);
  const ids = [...first, ...second];
  stopFirst = startNotificationWorker(h.prisma, logger); stopSecond = startNotificationWorker(db, logger);
  await until(async () => await delivered(h.prisma, ids) === ids.length, 5000);
  const receipts = await h.prisma.notification.findMany({ where: { eventId: { in: ids } }, include: { event: true } });
  expect(new Set(receipts.map(row => row.eventId)).size).toBe(24);
  expect(receipts.every(row => row.event.attempts === 1)).toBe(true);
  expect(receipts.filter(row => first.includes(row.eventId)).every(row => row.event.organizationId === h.recipient.organization.id && row.event.recipientId === h.recipient.member.id)).toBe(true);
  expect(receipts.filter(row => second.includes(row.eventId)).every(row => row.event.organizationId === foreign.organization.id && row.event.recipientId === foreign.member.id)).toBe(true);
 } finally { await Promise.all([stopFirst?.(), stopSecond?.()]); await db.$disconnect(); await h.close(); }
}, 15000);

it('does not bypass persisted retry availability while draining healthy work', async () => {
 const h = await notificationWorkerFixture(); let stop;
 try {
  const [waiting] = await pendingEvents(h.prisma, h.recipient, 1, { state: 'RETRY', attempts: 1, availableAt: new Date(Date.now() + 60000) });
  await h.prisma.notificationAttempt.create({ data: { eventId: waiting, number: 1, state: 'FAILED', errorCode: 'LOCAL_DELIVERY_FAILED', finishedAt: new Date() } });
  const healthy = await pendingEvents(h.prisma, h.recipient, 4);
  stop = startNotificationWorker(h.prisma, logger);
  await until(async () => await delivered(h.prisma, healthy) === healthy.length);
  await pause(300); await stop(); stop = null;
  expect(await h.prisma.notificationEvent.findUnique({ where: { id: waiting } })).toMatchObject({ state: 'RETRY', attempts: 1 });
  expect(await h.prisma.notification.count({ where: { eventId: waiting } })).toBe(0);
  // Explicitly advance only this synthetic job; the worker never changes its backoff.
  await h.prisma.notificationEvent.update({ where: { id: waiting }, data: { availableAt: new Date(0) } });
  stop = startNotificationWorker(h.prisma, logger);
  await until(async () => await delivered(h.prisma, [waiting]) === 1);
  expect((await h.prisma.notificationAttempt.findMany({ where: { eventId: waiting }, orderBy: { number: 'asc' } })).map(row => row.state)).toEqual(['FAILED', 'DELIVERED']);
 } finally { await stop?.(); await h.close(); }
}, 15000);

it('stops after an in-flight inbox transaction without claiming another channel', async () => {
 const h = await notificationWorkerFixture(); let stop, closing, release;
 const barrier = new Promise(resolve => { release = resolve; });
 let observed, armed = true;
 const selected = new Promise(resolve => { observed = resolve; });
 const db = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'Notification' && operation === 'upsert' && armed) { armed = false; observed(); await barrier; }
  return result;
 } } });
 try {
  const [eventId] = await pendingEvents(h.prisma, h.recipient, 1);
  const delivery = await h.prisma.notificationDelivery.create({ data: { eventId, channel: 'EXPO', locale: 'ru' } });
  stop = startNotificationWorker(db, logger); await selected;
  let drained = false; closing = stop().then(() => { drained = true; });
  await pause(100); expect(drained).toBe(false);
  release(); await closing;
  expect(await delivered(h.prisma, [eventId])).toBe(1);
  expect(await h.prisma.notificationDelivery.findUnique({ where: { id: delivery.id } })).toMatchObject({ state: 'PENDING', attempts: 0 });
 } finally { release(); if (closing) await closing; else await stop?.(); await h.close(); }
}, 15000);

it('does not claim new inbox work when stopped during a scheduled scan', async () => {
 const h = await notificationWorkerFixture(); let stop, closing, release, observed, armed = true;
 const barrier = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const db = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'Organization' && operation === 'findMany' && armed) { armed = false; observed(); await barrier; }
  return result;
 } } });
 try {
  const ids = await pendingEvents(h.prisma, h.recipient, 1);
  stop = startNotificationWorker(db, logger); await selected;
  closing = stop(); release(); await closing;
  expect(await h.prisma.notificationEvent.findUnique({ where: { id: ids[0] } })).toMatchObject({ state: 'PENDING', attempts: 0 });
  expect(await h.prisma.notification.count({ where: { eventId: { in: ids } } })).toBe(0);
 } finally { release(); if (closing) await closing; else await stop?.(); await h.close(); }
}, 15000);

it('drains inbox and local email fairly while push remains honestly unconfigured', async () => {
 const h = await notificationWorkerFixture(); let stop;
 try {
  await h.prisma.organizationSettings.update({ where: { organizationId: h.recipient.organization.id }, data: { notificationEmail: true, notificationPush: true, locale: 'en' } });
  const ids = await pendingEvents(h.prisma, h.recipient, 6);
  stop = startNotificationWorker(h.prisma, logger);
  await until(async () => await h.prisma.notificationDelivery.count({ where: { eventId: { in: ids }, state: { in: ['DELIVERED', 'UNCONFIGURED'] } } }) === 12, 5000);
  await stop(); stop = null;
  expect(await delivered(h.prisma, ids)).toBe(6);
  const channels = await h.prisma.notificationDelivery.findMany({ where: { eventId: { in: ids } } });
  expect(channels.filter(row => row.channel === 'EMAIL').every(row => row.state === 'DELIVERED' && row.attempts === 1)).toBe(true);
  expect(channels.filter(row => row.channel === 'EXPO').every(row => row.state === 'UNCONFIGURED' && row.history[0].errorCode === 'EXPO_UNCONFIGURED')).toBe(true);
  const origin = new URL(process.env.MAILPIT_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) throw new Error('Only local Mailpit is allowed');
  const search = await (await fetch(new URL('/api/v1/search?query=' + encodeURIComponent(`to:${h.recipient.user.email}`), origin))).json();
  expect(search.messages).toHaveLength(6);
  const messages = await Promise.all(search.messages.map(async row => (await fetch(new URL(`/api/v1/message/${row.ID}`, origin))).json()));
  for (const channel of channels.filter(row => row.channel === 'EMAIL')) {
   expect(messages.filter(message => JSON.stringify(message).includes(channel.id + '@notifications.example.test'))).toHaveLength(1);
  }
 } finally { await stop?.(); await h.close(); }
}, 15000);

it('preserves a real delivery failure and retry backoff without starving healthy events', async () => {
 const h = await notificationWorkerFixture(); let stop;
 try {
  const [fault] = await pendingEvents(h.prisma, h.recipient, 1);
  // A generated UUID and an additive CHECK in this suite's private test schema.
  await h.prisma.$executeRawUnsafe(`ALTER TABLE "NotificationEvent" ADD CONSTRAINT "worker_delivery_fault" CHECK (state <> 'DELIVERED' OR "id" <> '${fault}'::uuid)`);
  const healthy = await pendingEvents(h.prisma, h.recipient, 8, { availableAt: new Date(1) });
  stop = startNotificationWorker(h.prisma, logger);
  await until(async () => await delivered(h.prisma, healthy) === healthy.length);
  await stop(); stop = null;
  const row = await h.prisma.notificationEvent.findUniqueOrThrow({ where: { id: fault } });
  expect(row.state).toBe('RETRY'); expect(row.attempts).toBeGreaterThanOrEqual(1); expect(row.attempts).toBeLessThanOrEqual(5);
  expect(row.availableAt.getTime()).toBeGreaterThan(row.createdAt.getTime());
  expect(await h.prisma.notification.count({ where: { eventId: fault } })).toBe(0);
  const attempts = await h.prisma.notificationAttempt.findMany({ where: { eventId: fault } });
  expect(attempts.every(attempt => attempt.state === 'FAILED' && attempt.errorCode === 'LOCAL_DELIVERY_FAILED')).toBe(true);
  expect(await h.prisma.notification.count({ where: { eventId: { in: healthy } } })).toBe(8);
 } finally { await stop?.(); await h.close(); }
}, 15000);
