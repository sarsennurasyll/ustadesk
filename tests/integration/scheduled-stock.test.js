import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { it, expect } from 'vitest';
import { scheduledStockFixture } from './scheduled-stock-fixture.js';
import { enqueueScheduledNotifications } from '../../services/api/src/modules/notifications/scheduled.js';
import { createStockService } from '../../services/api/src/modules/stock-movements/service.js';

const day = new Date('2030-01-01T00:00:00.000Z');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
 for (let i = 0; i < 100; i++) { if (await check()) return; await pause(10); }
 throw new Error('Scheduled stock condition timed out');
}

it('keeps SQL count bounded for 100 eligible items without materializing the inventory in Node', async () => {
 const h = await scheduledStockFixture(100);
 const db = new PrismaClient({ datasources: { db: { url: h.url } }, log: [{ emit: 'event', level: 'query' }] });
 let queries = 0, inventoryRows = 0;
 db.$on('query', () => queries++);
 const reader = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'InventoryItem' && operation === 'findMany') inventoryRows += result.length;
  return result;
 } } });
 try {
  await enqueueScheduledNotifications(reader, day);
  expect(await h.prisma.notificationEvent.count({ where: { organizationId: h.recipient.organization.id, kind: 'LOW_STOCK' } })).toBe(100);
  expect(queries).toBeLessThanOrEqual(12);
  expect(inventoryRows).toBe(0);
 } finally { await db.$disconnect(); await h.close(); }
}, 15000);

it('preserves available-stock equality, active administration, tenant boundaries and UTC daily dedup', async () => {
 const h = await scheduledStockFixture(3);
 try {
  const admin = await h.addMember('ADMINISTRATOR'); await h.addMember('TECHNICIAN'); await h.addMember('OWNER', false);
  const foreign = await h.createRecipient();
  await h.prisma.inventoryItem.create({ data: { name: 'Synthetic foreign stock', sku: randomUUID(), organizationId: foreign.organization.id, purchasePriceMinor: '100', salePriceMinor: '200', minimumQuantity: 1 } });
  const [equal, sufficient, reserved] = h.items;
  await h.prisma.inventoryItem.update({ where: { id: equal.id }, data: { quantity: 1 } });
  await h.prisma.inventoryItem.update({ where: { id: sufficient.id }, data: { quantity: 2 } });
  await h.prisma.inventoryItem.update({ where: { id: reserved.id }, data: { quantity: 3, reservedQuantity: 2 } });
  await enqueueScheduledNotifications(h.prisma, new Date('2030-01-01T23:59:59.999Z'));
  await enqueueScheduledNotifications(h.prisma, new Date('2030-01-02T04:59:59.999+05:00'));
  const rows = await h.prisma.notificationEvent.findMany({ where: { organizationId: h.recipient.organization.id } });
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map(row => row.recipientId))).toEqual(new Set([h.recipient.member.id, admin.id]));
  expect(new Set(rows.map(row => row.dedupKey))).toEqual(new Set([equal, reserved].map(item => `low-stock:${item.id}:2030-01-01`)));
  const other = await h.prisma.notificationEvent.findMany({ where: { organizationId: foreign.organization.id } });
  expect(other).toHaveLength(1); expect(other[0].recipientId).toBe(foreign.member.id);
  await enqueueScheduledNotifications(h.prisma, new Date('2030-01-02T00:00:00Z'));
  expect(await h.prisma.notificationEvent.count({ where: { organizationId: h.recipient.organization.id } })).toBe(8);
 } finally { await h.close(); }
}, 15000);

it('keeps an existing in-flight event, lease and attempt byte-for-byte on duplicate scans', async () => {
 const h = await scheduledStockFixture(1);
 const db = new PrismaClient({ datasources: { db: { url: h.url } } });
 try {
  const before = await h.prisma.notificationEvent.create({ data: { organizationId: h.recipient.organization.id, recipientId: h.recipient.member.id,
   dedupKey: `low-stock:${h.items[0].id}:2030-01-01`, kind: 'LOW_STOCK', state: 'PROCESSING', attempts: 1, leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 30000),
   deliveries: { create: { number: 1 } } } });
  const attempts = await h.prisma.notificationAttempt.findMany({ where: { eventId: before.id } });
  await Promise.all([enqueueScheduledNotifications(h.prisma, day), enqueueScheduledNotifications(db, day)]);
  expect(await h.prisma.notificationEvent.findUnique({ where: { id: before.id } })).toEqual(before);
  expect(await h.prisma.notificationAttempt.findMany({ where: { eventId: before.id } })).toEqual(attempts);
  expect(await h.prisma.notificationEvent.count()).toBe(1);
 } finally { await db.$disconnect(); await h.close(); }
}, 15000);

it('rolls back the whole tenant enqueue on a real PostgreSQL constraint failure', async () => {
 const h = await scheduledStockFixture(2);
 try {
  const key = `low-stock:${h.items[1].id}:2030-01-01`;
  await h.prisma.$executeRawUnsafe(`ALTER TABLE "NotificationEvent" ADD CONSTRAINT "scheduled_fault" CHECK ("dedupKey" <> '${key}')`);
  await expect(enqueueScheduledNotifications(h.prisma, day)).rejects.toThrow();
  expect(await h.prisma.notificationEvent.count()).toBe(0);
  expect(await h.prisma.inventoryItem.count({ where: { quantity: 0 } })).toBe(2);
 } finally { await h.close(); }
}, 15000);

it('handles empty inventory and no authorized recipients, using live role/active state', async () => {
 const h = await scheduledStockFixture();
 try {
  await enqueueScheduledNotifications(h.prisma, day);
  expect(await h.prisma.notificationEvent.count()).toBe(0);
  await h.prisma.inventoryItem.create({ data: { name: 'Synthetic empty stock', sku: randomUUID(), organizationId: h.recipient.organization.id, purchasePriceMinor: '100', salePriceMinor: '200' } });
  await h.prisma.organizationMember.update({ where: { id: h.recipient.member.id }, data: { active: false } });
  await enqueueScheduledNotifications(h.prisma, day);
  expect(await h.prisma.notificationEvent.count()).toBe(0);
  await h.prisma.organizationMember.update({ where: { id: h.recipient.member.id }, data: { active: true, role: 'TECHNICIAN' } });
  await enqueueScheduledNotifications(h.prisma, day);
  expect(await h.prisma.notificationEvent.count()).toBe(0);
  await h.prisma.organizationMember.update({ where: { id: h.recipient.member.id }, data: { role: 'ADMINISTRATOR' } });
  await enqueueScheduledNotifications(h.prisma, day);
  expect(await h.prisma.notificationEvent.count({ where: { kind: 'LOW_STOCK', recipientId: h.recipient.member.id } })).toBe(1);
 } finally { await h.close(); }
}, 15000);

it('keeps the organization lock against a real stock movement and preserves the ledger', async () => {
 const h = await scheduledStockFixture(1), writerName = 'synthetic-stock-writer-' + randomUUID();
 const url = new URL(h.url); url.searchParams.set('application_name', writerName);
 const db = new PrismaClient({ datasources: { db: { url: url.href } } });
 let release, observed, scanner, writer, armed = true;
 const barrier = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const reader = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (!model && operation === '$queryRaw' && armed) { armed = false; observed(); await barrier; }
  return result;
 } } });
 try {
  scanner = enqueueScheduledNotifications(reader, day); await selected;
  let finished = false;
  writer = createStockService(db, process.env.JWT_ACCESS_SECRET).create(h.header, { inventoryItemId: h.items[0].id, type: 'RECEIPT', quantity: 5, reason: 'Synthetic receipt', unitCostMinor: '100' }, randomUUID()).then(value => { finished = true; return value; });
  await until(async () => (await h.prisma.$queryRaw`SELECT 1 FROM pg_stat_activity WHERE application_name = ${writerName} AND wait_event_type = 'Lock'`).length > 0);
  expect(finished).toBe(false);
  release(); await scanner; const movement = await writer;
  expect(movement.balanceQuantity).toBe(5); expect(movement.valueDeltaMinor.toFixed(0)).toBe('500');
  expect(await h.prisma.notificationEvent.count()).toBe(1);
  await enqueueScheduledNotifications(h.prisma, new Date('2030-01-02T00:00:00Z'));
  expect(await h.prisma.notificationEvent.count()).toBe(1);
 } finally { release(); await Promise.allSettled([scanner, writer]); await db.$disconnect(); await h.close(); }
}, 15000);

it('waits for the stock writer commit before evaluating the low-stock predicate', async () => {
 const h = await scheduledStockFixture(1), scannerName = 'synthetic-stock-scanner-' + randomUUID();
 const url = new URL(h.url); url.searchParams.set('application_name', scannerName);
 const db = new PrismaClient({ datasources: { db: { url: url.href } } });
 let release, observed, writer, scanner, armed = true;
 const barrier = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const writerDb = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'InventoryItem' && operation === 'update' && armed) { armed = false; observed(); await barrier; }
  return result;
 } } });
 try {
  writer = createStockService(writerDb, process.env.JWT_ACCESS_SECRET).create(h.header, { inventoryItemId: h.items[0].id, type: 'RECEIPT', quantity: 5, reason: 'Synthetic receipt', unitCostMinor: '100' }, randomUUID());
  await selected; scanner = enqueueScheduledNotifications(db, day);
  await until(async () => (await h.prisma.$queryRaw`SELECT 1 FROM pg_stat_activity WHERE application_name = ${scannerName} AND wait_event_type = 'Lock'`).length > 0);
  expect(await h.prisma.notificationEvent.count()).toBe(0);
  release(); await writer; await scanner;
  expect(await h.prisma.notificationEvent.count()).toBe(0);
  const item = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: h.items[0].id } });
  expect(item.quantity).toBe(5); expect(item.stockValueMinor.toFixed(0)).toBe('500');
  expect(await h.prisma.stockMovement.count({ where: { inventoryItemId: item.id } })).toBe(1);
 } finally { release(); await Promise.allSettled([writer, scanner]); await db.$disconnect(); await h.close(); }
}, 15000);
