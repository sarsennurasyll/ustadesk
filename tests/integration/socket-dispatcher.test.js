import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from './repair-workplace.js';
import { testDatabaseUrl } from './database.js';
import { attachSynchronization } from '../../services/api/src/modules/synchronization/socket.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
 for (let i = 0; i < 150; i++) { if (check()) return; await pause(20); }
 throw new Error('Socket dispatcher condition timed out');
}
let h, db, server, stop, url, queries = 0;
const clients = [], actors = [];
async function connect(actor, endpoint = url) {
 const socket = io(endpoint, { auth: { accessToken: actor.accessToken }, transports: ['websocket'], reconnection: false, autoConnect: false });
 clients.push(socket);
 const events = [], ready = once(socket, 'sync:ready');
 socket.on('sync:invalidate', event => events.push(event));
 socket.connect(); await ready;
 return { socket, events };
}
beforeAll(async () => {
 h = await repairHarness();
 for (let i = 0; i < 5; i++) {
  const user = await h.prisma.user.create({ data: { name: 'Synthetic socket principal', email: `socket-${randomUUID()}@example.test`, passwordHash: 'placeholder-unused-password-hash' } });
  const member = await h.prisma.organizationMember.create({ data: { userId: user.id, organizationId: h.actor.organization.id, role: 'ADMINISTRATOR' } });
  const session = await h.prisma.session.create({ data: { membershipId: member.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600000) } });
  const accessToken = jwt.sign({ sid: session.id, type: 'access' }, process.env.JWT_ACCESS_SECRET, { subject: user.id, issuer: 'ustadesk', audience: 'ustadesk-api', expiresIn: '10m' });
  actors.push({ accessToken, member, session });
 }
 db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl() } }, log: [{ emit: 'event', level: 'query' }] });
 db.$on('query', () => queries++);
 server = h.app.listen(0, '127.0.0.1'); await once(server, 'listening');
 stop = attachSynchronization(server, { prisma: db, secret: process.env.JWT_ACCESS_SECRET, pollMs: 80 });
 url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => { for (const socket of clients) socket.disconnect(); await stop?.(); await db?.$disconnect(); await h?.close(); });

it('bounds idle SQL for different authenticated employees and performs no idle work without sockets', async () => {
 const one = await connect(actors[0]); await pause(250);
 queries = 0; await pause(600); const single = queries;
 const others = await Promise.all(actors.slice(1).map(actor => connect(actor))); await pause(250);
 queries = 0; await pause(600); const five = queries;
 console.log(JSON.stringify({ workload: 'idle-600ms-poll80ms', single, five }));
 expect(single).toBeGreaterThan(0);
 expect(five).toBeLessThanOrEqual(single + 12);
 expect(five).toBeLessThanOrEqual(48);
 for (const { socket } of [one, ...others]) socket.disconnect();
 await pause(200); queries = 0; await pause(250);
 expect(queries).toBe(0);
});

it('keeps the latest 100 events per recipient without starvation, payload disclosure or duplicates', async () => {
 const ids = [];
 for (const actor of actors.slice(0, 2)) {
  const records = Array.from({ length: 105 }, (_, n) => ({ id: randomUUID(), organizationId: h.actor.organization.id, recipientId: actor.member.id, dedupKey: randomUUID(), kind: 'LOW_STOCK', createdAt: new Date(Date.now() - (105 - n) * 1000) }));
  await h.prisma.notificationEvent.createMany({ data: records });
  ids.push(new Set(records.slice(5).map(row => row.id)));
 }
 const [first, second, foreign] = await Promise.all([connect(actors[0]), connect(actors[1]), connect(h.foreign)]);
 await until(() => first.events.length === 100 && second.events.length === 100);
 expect(new Set(first.events.map(e => e.eventId))).toEqual(ids[0]);
 expect(new Set(second.events.map(e => e.eventId))).toEqual(ids[1]);
 expect(first.events.map(e => e.sequence)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
 expect(first.events.every(e => Object.keys(e).sort().join() === 'eventId,kind,sequence,topics')).toBe(true);
 await pause(200); expect(first.events).toHaveLength(100); expect(foreign.events).toEqual([]);
 for (const { socket } of [first, second, foreign]) socket.disconnect();
});

it('isolates a revoked session from another session of the same member and unrelated members', async () => {
 const claims = jwt.decode(actors[2].accessToken);
 const session = await h.prisma.session.create({ data: { membershipId: actors[2].member.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600000) } });
 const other = { accessToken: jwt.sign({ ...claims, sid: session.id }, process.env.JWT_ACCESS_SECRET) };
 const [revoked, valid, unrelated] = await Promise.all([connect(actors[2]), connect(other), connect(actors[3])]);
 await h.prisma.session.update({ where: { id: actors[2].session.id }, data: { revokedAt: new Date() } });
 await until(() => !revoked.socket.connected);
 expect(valid.socket.connected).toBe(true); expect(unrelated.socket.connected).toBe(true);
 const row = await h.prisma.notificationEvent.create({ data: { organizationId: h.actor.organization.id, recipientId: actors[2].member.id, dedupKey: randomUUID(), kind: 'STATUS' } });
 await until(() => valid.events.some(e => e.eventId === row.id));
 expect(revoked.events.some(e => e.eventId === row.id)).toBe(false);
 expect(unrelated.events.some(e => e.eventId === row.id)).toBe(false);
 valid.socket.disconnect(); unrelated.socket.disconnect();
});

it('emits new delivery revisions and keeps sequence/dedup separate for simultaneous tabs', async () => {
 const actor = actors[3];
 const row = await h.prisma.notificationEvent.create({ data: { organizationId: h.actor.organization.id, recipientId: actor.member.id, dedupKey: randomUUID(), kind: 'STATUS', channels: { create: { channel: 'EMAIL', locale: 'ru' } } } });
 const [first, second] = await Promise.all([connect(actor), connect(actor)]);
 try {
  await until(() => first.events.length === 1 && second.events.length === 1);
  await h.prisma.notificationDelivery.update({ where: { eventId_channel: { eventId: row.id, channel: 'EMAIL' } }, data: { state: 'RETRY', attempts: 1 } });
  await until(() => first.events.length === 2 && second.events.length === 2);
  expect(first.events).toEqual(second.events);
  expect(first.events.map(e => e.sequence)).toEqual([1, 2]);
  expect(first.events.every(e => e.eventId === row.id)).toBe(true);
  await pause(200); expect(first.events).toHaveLength(2);
 } finally { first.socket.disconnect(); second.socket.disconnect(); }
});

it('checks more than one authorization batch and revokes only the last session', async () => {
 const actor = actors[1], claims = jwt.decode(actor.accessToken);
 const sessions = Array.from({ length: 129 }, () => ({ id: randomUUID(), membershipId: actor.member.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600000) }));
 await h.prisma.session.createMany({ data: sessions });
 const connected = await Promise.all(sessions.map(session => connect({ accessToken: jwt.sign({ ...claims, sid: session.id }, process.env.JWT_ACCESS_SECRET) })));
 try {
  await until(() => connected.every(client => client.events.length === 100));
  expect(connected.at(-1).events.map(e => e.sequence)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  await h.prisma.session.update({ where: { id: sessions.at(-1).id }, data: { revokedAt: new Date() } });
  await until(() => !connected.at(-1).socket.connected);
  expect(connected.slice(0, -1).every(client => client.socket.connected)).toBe(true);
 } finally { for (const client of connected) client.socket.disconnect(); }
}, 15000);

it.each(['revoke', 'role', 'inactive'])('rechecks %s after a real asynchronous data read before emitting hints', async change => {
 let release, observed, armed = true;
 const barrier = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const reader = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (!model && operation === '$queryRaw' && armed) {
   armed = false; observed(); await barrier;
  }
  return result;
 } } });
 const actor = actors[4];
 const row = await h.prisma.notificationEvent.create({ data: { organizationId: h.actor.organization.id, recipientId: actor.member.id, dedupKey: randomUUID(), kind: 'STATUS' } });
 const local = h.app.listen(0, '127.0.0.1'); await once(local, 'listening');
 const close = attachSynchronization(local, { prisma: reader, secret: process.env.JWT_ACCESS_SECRET, pollMs: 30 });
 let client;
 try {
  client = await connect(actor, `http://127.0.0.1:${local.address().port}`);
  await selected;
  if (change === 'revoke') await h.prisma.session.update({ where: { id: actor.session.id }, data: { revokedAt: new Date() } });
  if (change === 'role') await h.prisma.organizationMember.update({ where: { id: actor.member.id }, data: { role: 'TECHNICIAN' } });
  if (change === 'inactive') await h.prisma.organizationMember.update({ where: { id: actor.member.id }, data: { active: false } });
  release(); await until(() => !client.socket.connected);
  expect(client.events.some(e => e.eventId === row.id)).toBe(false);
  expect(client.socket.connected).toBe(false);
 } finally {
  release(); client?.socket.disconnect(); await close();
  await h.prisma.session.update({ where: { id: actor.session.id }, data: { revokedAt: null } });
  await h.prisma.organizationMember.update({ where: { id: actor.member.id }, data: { role: 'ADMINISTRATOR', active: true } });
 }
});

it('does not overlap slow polls and drains an in-flight read on shutdown', async () => {
 let release, observed, armed = true, reading = false, overlap = false;
 const barrier = new Promise(resolve => { release = resolve; });
 const selected = new Promise(resolve => { observed = resolve; });
 const reader = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  if (reading) overlap = true;
  const result = await query(args);
  if (!model && operation === '$queryRaw' && armed) {
   armed = false; reading = true; observed(); await barrier; reading = false;
  }
  return result;
 } } });
 const local = h.app.listen(0, '127.0.0.1'); await once(local, 'listening');
 const close = attachSynchronization(local, { prisma: reader, secret: process.env.JWT_ACCESS_SECRET, pollMs: 20 });
 let client, closing;
 try {
  client = await connect(actors[1], `http://127.0.0.1:${local.address().port}`);
  await selected; await pause(100);
  expect(overlap).toBe(false);
  let drained = false;
  closing = close().then(() => { drained = true; });
  await pause(100); expect(drained).toBe(false);
  release(); await closing;
  expect(drained).toBe(true); expect(client.events).toEqual([]);
 } finally { release(); client?.socket.disconnect(); if (closing) await closing; else await close(); }
});

it('disconnects fail-closed on a real PostgreSQL read error', async () => {
 let failed = false;
 const reader = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  if (!model && operation === '$queryRaw' && !failed) {
   failed = true;
   // Real PostgreSQL error; no response or Prisma result is fabricated.
   await h.prisma.$queryRaw`SELECT 1 / 0`;
  }
  return query(args);
 } } });
 const local = h.app.listen(0, '127.0.0.1'); await once(local, 'listening');
 const close = attachSynchronization(local, { prisma: reader, secret: process.env.JWT_ACCESS_SECRET, pollMs: 30 });
 let client;
 try {
  client = await connect(actors[1], `http://127.0.0.1:${local.address().port}`);
  await until(() => !client.socket.connected);
  expect(failed).toBe(true); expect(client.events).toEqual([]);
 } finally { client?.socket.disconnect(); await close(); }
});
