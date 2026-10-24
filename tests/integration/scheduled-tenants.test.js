import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { it, expect } from 'vitest';
import { notificationWorkerFixture } from './notification-worker-fixture.js';
import { deadlineOrders } from './scheduled-deadline-fixture.js';
import { enqueueScheduledNotifications } from '../../services/api/src/modules/notifications/scheduled.js';
import { startNotificationWorker } from '../../services/api/src/modules/notifications/worker.js';

const now = new Date('2030-01-01T00:00:00Z');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function recipients(h, count) {
 const rows = [h.recipient];
 for (let i = 1; i < count; i++) rows.push(await h.createRecipient());
 return rows;
}
async function stock(prisma, rows) {
 await prisma.inventoryItem.createMany({ data: rows.map(row => ({ id: randomUUID(), organizationId: row.organization.id,
  name: 'Synthetic tenant scan item', sku: randomUUID(), purchasePriceMinor: '100', salePriceMinor: '200', minimumQuantity: 1 })) });
}
async function rejectStock(prisma, rows) {
 const ids = rows.map(row => `'${row.organization.id}'::uuid`).join(',');
 // Only generated fixture UUIDs enter DDL in this private schema. Reject after
 // DEADLINE inserts to prove that the failed tenant transaction rolls back.
 await prisma.$executeRawUnsafe(`ALTER TABLE "NotificationEvent" ADD CONSTRAINT "synthetic_tenant_fault" CHECK ("organizationId" NOT IN (${ids}) OR "kind" <> 'LOW_STOCK')`);
}

it.each([0, 99, 105])('visits every tenant once with bounded ordered pages (%i additional tenants)', async additional => {
 const h = await notificationWorkerFixture(); const reads = [];
 const organizations = Array.from({ length: additional }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, name: 'Synthetic paged tenant' }));
 const reader = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'Organization' && operation === 'findMany') reads.push({ args, rows: result });
  return result;
 } } });
 try {
  if (additional) {
   await h.prisma.organization.createMany({ data: organizations });
   await h.prisma.organizationMember.createMany({ data: organizations.map(row => ({ organizationId: row.id, userId: h.recipient.user.id, role: 'OWNER' })) });
  }
  const ids = [...organizations.map(row => row.id), h.recipient.organization.id].sort();
  await stock(h.prisma, ids.map(id => ({ organization: { id } })));
  await enqueueScheduledNotifications(reader, now);
  expect(reads.every(({ args, rows }) => args.take === 100 && args.orderBy?.id === 'asc' && rows.length <= 100)).toBe(true);
  expect(reads.flatMap(row => row.rows.map(org => org.id))).toEqual(ids);
  expect(reads.flatMap(row => row.rows).every(org => Object.keys(org).join() === 'id')).toBe(true);
  expect(reads).toHaveLength(ids.length >= 100 ? 2 : 1);
  if (reads.length > 1) expect(reads[1].args.where.id.gt).toBe(reads[0].rows.at(-1).id);
  const events = await h.prisma.notificationEvent.findMany();
  expect(events).toHaveLength(ids.length);
  expect(new Set(events.map(row => row.organizationId))).toEqual(new Set(ids));
  await enqueueScheduledNotifications(reader, now);
  expect(await h.prisma.notificationEvent.findMany({ orderBy: { id: 'asc' } })).toEqual([...events].sort((a, b) => a.id.localeCompare(b.id)));
 } finally { await h.close(); }
}, 15000);

it('reports tenant failures after visiting healthy tenants, rolls back only failed tenants and retries without duplicates', async () => {
 const h = await notificationWorkerFixture();
 try {
  const rows = await recipients(h, 5), failed = [rows[0], rows[2]], healthy = [rows[1], rows[3], rows[4]];
  for (const row of rows) await deadlineOrders(h.prisma, row, 1);
  await stock(h.prisma, rows); await rejectStock(h.prisma, failed);
  await expect(enqueueScheduledNotifications(h.prisma, now)).rejects.toThrow();
  const events = await h.prisma.notificationEvent.findMany({ orderBy: { id: 'asc' } });
  expect(events).toHaveLength(6);
  expect(new Set(events.map(row => row.organizationId))).toEqual(new Set(healthy.map(row => row.organization.id)));
  expect(events.filter(row => row.kind === 'DEADLINE')).toHaveLength(3);
  await expect(enqueueScheduledNotifications(h.prisma, now)).rejects.toThrow();
  expect(await h.prisma.notificationEvent.findMany({ orderBy: { id: 'asc' } })).toEqual(events);
  // Resolve the synthetic condition additively; retain the fault constraint.
  await h.prisma.inventoryItem.updateMany({ where: { organizationId: { in: failed.map(row => row.organization.id) } }, data: { quantity: 2 } });
  await enqueueScheduledNotifications(h.prisma, now);
  expect(await h.prisma.notificationEvent.count()).toBe(8);
  expect(await h.prisma.notificationEvent.count({ where: { id: { in: events.map(row => row.id) } } })).toBe(6);
 } finally { await h.close(); }
}, 15000);

it.each(['page read', 'tenant transaction'])('stops before another tenant or inbox claim after an in-flight %s', async boundary => {
 const h = await notificationWorkerFixture(); let stop, closing, release, observed, firstTenant, armed = true;
 const barrier = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const reader = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  const atBoundary = boundary === 'page read' ? model === 'Organization' && operation === 'findMany' : model === 'RepairOrder' && operation === 'findMany';
  if (atBoundary && armed) { armed = false; firstTenant = args.where?.organizationId; observed(); await barrier; }
  return result;
 } } });
 try {
  await stock(h.prisma, await recipients(h, 3));
  stop = startNotificationWorker(reader, { error() {} }); await selected;
  closing = stop(); release(); await closing;
  const events = await h.prisma.notificationEvent.findMany();
  expect(events).toHaveLength(boundary === 'page read' ? 0 : 1);
  if (events.length) expect(events[0]).toMatchObject({ organizationId: firstTenant, state: 'PENDING', attempts: 0 });
  expect(await h.prisma.notification.count()).toBe(0);
  expect(await h.prisma.notificationAttempt.count()).toBe(0);
 } finally { release(); if (closing) await closing; else await stop?.(); await h.close(); }
}, 15000);

it('delivers healthy tenants after a scan fault and logs only the fixed failure code', async () => {
 const h = await notificationWorkerFixture(); let stop; const errors = [];
 try {
  const rows = await recipients(h, 3); await stock(h.prisma, rows); await rejectStock(h.prisma, [rows[0]]);
  stop = startNotificationWorker(h.prisma, { error: (...args) => errors.push(args) });
  const end = Date.now() + 3000;
  while (Date.now() < end && await h.prisma.notification.count() !== 2) await pause(20);
  await stop(); stop = null;
  const receipts = await h.prisma.notification.findMany({ include: { event: true } });
  expect(receipts).toHaveLength(2);
  expect(new Set(receipts.map(row => row.event.organizationId))).toEqual(new Set(rows.slice(1).map(row => row.organization.id)));
  expect(await h.prisma.notificationEvent.count({ where: { organizationId: rows[0].organization.id } })).toBe(0);
  expect(errors).toEqual([[{ code: 'NOTIFICATION_SCAN_FAILED' }, 'Notification scan failed']]);
  expect(await h.prisma.notificationAttempt.count({ where: { state: 'DELIVERED', number: 1 } })).toBe(2);
 } finally { await stop?.(); await h.close(); }
}, 15000);

it('still rejects a real organization-page read error', async () => {
 const h = await notificationWorkerFixture(); const url = new URL(h.url);
 url.searchParams.set('schema', 'missing_' + randomUUID().replaceAll('-', ''));
 const db = new PrismaClient({ datasources: { db: { url: url.href } } });
 try {
  await expect(enqueueScheduledNotifications(db, now)).rejects.toThrow();
  expect(await h.prisma.notificationEvent.count()).toBe(0);
 } finally { await db.$disconnect(); await h.close(); }
}, 15000);
