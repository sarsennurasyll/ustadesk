import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { it, expect } from 'vitest';
import { deadlineOrders, scheduledDeadlineFixture } from './scheduled-deadline-fixture.js';
import { enqueueScheduledNotifications } from '../../services/api/src/modules/notifications/scheduled.js';

const now = new Date('2030-01-01T00:00:00Z');
const key = order => `deadline:${order.id}:${order.expectedAt.toISOString()}`;

it('bounds SQL and projected rows while enqueuing every order across multiple pages', async () => {
 const h = await scheduledDeadlineFixture(205);
 const db = new PrismaClient({ datasources: { db: { url: h.url } }, log: [{ emit: 'event', level: 'query' }] });
 let queries = 0, maxRows = 0, fields = new Set();
 db.$on('query', () => queries++);
 const reader = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'RepairOrder' && operation === 'findMany') {
   maxRows = Math.max(maxRows, result.length);
   for (const row of result) for (const field of Object.keys(row)) fields.add(field);
  }
  return result;
 } } });
 try {
  await enqueueScheduledNotifications(reader, now);
  const events = await h.prisma.notificationEvent.findMany({ where: { kind: 'DEADLINE' } });
  expect(new Set(events.map(row => row.repairOrderId))).toEqual(new Set(h.orders.map(row => row.id)));
  expect(events).toHaveLength(205);
  expect(queries).toBeLessThanOrEqual(14);
  expect(maxRows).toBeLessThanOrEqual(100); expect(fields).toEqual(new Set(['id', 'expectedAt']));
 } finally { await db.$disconnect(); await h.close(); }
}, 15000);

it('preserves the 24-hour boundary, overdue orders and closed/null exclusions', async () => {
 const h = await scheduledDeadlineFixture(8);
 try {
  const dates = [new Date('2029-12-01T00:00:00Z'), new Date('2030-01-02T00:00:00Z'), new Date('2030-01-02T00:00:00.001Z'), null];
  for (let i = 0; i < dates.length; i++) await h.prisma.repairOrder.update({ where: { id: h.orders[i].id }, data: { expectedAt: dates[i] } });
  for (const [i, status] of ['DELIVERED', 'CANCELLED', 'DECLINED'].entries()) await h.prisma.repairOrder.update({ where: { id: h.orders[i + 4].id }, data: { status } });
  await h.prisma.repairOrder.update({ where: { id: h.orders[7].id }, data: { status: 'AWAITING_PARTS' } });
  await enqueueScheduledNotifications(h.prisma, now);
  expect(new Set((await h.prisma.notificationEvent.findMany()).map(row => row.repairOrderId))).toEqual(new Set([h.orders[0].id, h.orders[1].id, h.orders[7].id]));
  expect(await h.prisma.notificationEvent.count()).toBe(3);
 } finally { await h.close(); }
}, 15000);

it('scopes active recipients to the tenant and assignment without duplicating an assigned administrator', async () => {
 const h = await scheduledDeadlineFixture(3);
 try {
  const admin = await h.addMember('ADMINISTRATOR'), assigned = await h.addMember('TECHNICIAN');
  const unassigned = await h.addMember('TECHNICIAN'); await h.addMember('OWNER', false);
  await h.prisma.repairOrder.update({ where: { id: h.orders[0].id }, data: { assignedMemberId: assigned.id } });
  await h.prisma.repairOrder.update({ where: { id: h.orders[1].id }, data: { assignedMemberId: admin.id } });
  const foreign = await h.createRecipient(); const [other] = await deadlineOrders(h.prisma, foreign, 1);
  await enqueueScheduledNotifications(h.prisma, now);
  const events = await h.prisma.notificationEvent.findMany({ where: { organizationId: h.recipient.organization.id } });
  expect(events).toHaveLength(7);
  expect(events.filter(row => row.recipientId === assigned.id).map(row => row.repairOrderId)).toEqual([h.orders[0].id]);
  expect(events.some(row => row.recipientId === unassigned.id || row.repairOrderId === other.id)).toBe(false);
  expect(events.filter(row => row.repairOrderId === h.orders[1].id && row.recipientId === admin.id)).toHaveLength(1);
  const outside = await h.prisma.notificationEvent.findMany({ where: { organizationId: foreign.organization.id } });
  expect(outside).toHaveLength(1); expect(outside[0].recipientId).toBe(foreign.member.id);
 } finally { await h.close(); }
}, 15000);

it('keeps legacy ISO keys and in-flight state exactly intact across duplicate consumers', async () => {
 const h = await scheduledDeadlineFixture(3), db = new PrismaClient({ datasources: { db: { url: h.url } } });
 try {
  const dates = ['0001-01-01T00:00:00.000Z', '2030-01-01T17:00:00.123+05:00', '9999-01-01T01:02:03.456Z'];
  for (let i = 0; i < dates.length; i++) { h.orders[i].expectedAt = new Date(dates[i]); await h.prisma.repairOrder.update({ where: { id: h.orders[i].id }, data: { expectedAt: h.orders[i].expectedAt } }); }
  const original = await h.prisma.notificationEvent.create({ data: { organizationId: h.recipient.organization.id, recipientId: h.recipient.member.id,
   repairOrderId: h.orders[1].id, kind: 'DEADLINE', dedupKey: key(h.orders[1]), state: 'PROCESSING', attempts: 1, leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 30000), deliveries: { create: { number: 1 } } } });
  const attempts = await h.prisma.notificationAttempt.findMany({ where: { eventId: original.id } });
  await Promise.all([enqueueScheduledNotifications(h.prisma, new Date('9999-01-01T00:00:00Z')), enqueueScheduledNotifications(db, new Date('9999-01-01T00:00:00Z'))]);
  expect(new Set((await h.prisma.notificationEvent.findMany()).map(row => row.dedupKey))).toEqual(new Set(h.orders.map(key)));
  expect(await h.prisma.notificationEvent.findUnique({ where: { id: original.id } })).toEqual(original);
  expect(await h.prisma.notificationAttempt.findMany({ where: { eventId: original.id } })).toEqual(attempts);
  expect(await h.prisma.notificationEvent.count()).toBe(3);
 } finally { await db.$disconnect(); await h.close(); }
}, 15000);

it('rolls back earlier pages on a real later-page constraint fault', async () => {
 const h = await scheduledDeadlineFixture(205);
 let inserted = 0;
 const reader = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (!model && operation === '$executeRaw') inserted += Number(result);
  return result;
 } } });
 try {
  const last = [...h.orders].sort((a, b) => a.id.localeCompare(b.id)).at(-1);
  await h.prisma.$executeRawUnsafe(`ALTER TABLE "NotificationEvent" ADD CONSTRAINT "deadline_page_fault" CHECK ("dedupKey" <> '${key(last)}')`);
  await expect(enqueueScheduledNotifications(reader, now)).rejects.toThrow();
  expect(inserted).toBe(200);
  expect(await h.prisma.notificationEvent.count()).toBe(0);
  expect(await h.prisma.repairOrder.count()).toBe(205);
 } finally { await h.close(); }
}, 15000);

it.each(['status', 'expectedAt'])('does not enqueue a stale deadline after a concurrent synthetic %s change', async change => {
 const h = await scheduledDeadlineFixture(1), db = new PrismaClient({ datasources: { db: { url: h.url } } });
 let release, observed, pending, armed = true;
 const barrier = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const reader = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'RepairOrder' && operation === 'findMany' && armed) { armed = false; observed(); await barrier; }
  return result;
 } } });
 try {
  pending = enqueueScheduledNotifications(reader, now); await selected;
  // Private fixture simulates a maintenance writer; no domain journal is forged.
  await db.repairOrder.update({ where: { id: h.orders[0].id }, data: change === 'status' ? { status: 'CANCELLED' } : { expectedAt: new Date('2030-02-01T00:00:00Z') } });
  release(); await pending;
  expect(await h.prisma.notificationEvent.count({ where: { kind: 'DEADLINE' } })).toBe(0);
 } finally { release(); await Promise.allSettled([pending]); await db.$disconnect(); await h.close(); }
}, 15000);

it('retries an empty/no-recipient scan only after live membership or a deadline actually changes', async () => {
 const h = await scheduledDeadlineFixture();
 try {
  await enqueueScheduledNotifications(h.prisma, now); expect(await h.prisma.notificationEvent.count()).toBe(0);
  const [order] = await deadlineOrders(h.prisma, h.recipient, 1);
  await h.prisma.organizationMember.update({ where: { id: h.recipient.member.id }, data: { active: false } });
  await enqueueScheduledNotifications(h.prisma, now); expect(await h.prisma.notificationEvent.count()).toBe(0);
  await h.prisma.organizationMember.update({ where: { id: h.recipient.member.id }, data: { active: true } });
  await enqueueScheduledNotifications(h.prisma, now); await enqueueScheduledNotifications(h.prisma, now);
  expect(await h.prisma.notificationEvent.count()).toBe(1);
  const expectedAt = new Date(order.expectedAt.getTime() + 1);
  await h.prisma.repairOrder.update({ where: { id: order.id }, data: { expectedAt } });
  await enqueueScheduledNotifications(h.prisma, now);
  expect(new Set((await h.prisma.notificationEvent.findMany()).map(row => row.dedupKey))).toEqual(new Set([key(order), key({ ...order, expectedAt })]));
 } finally { await h.close(); }
}, 15000);
