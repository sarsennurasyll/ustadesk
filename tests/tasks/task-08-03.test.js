import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { attachSynchronization } from '../../services/api/src/modules/synchronization/socket.js';
import { enqueueRepairEvent } from '../../services/api/src/modules/notifications/outbox.js';
let h, server, stop, url;
const clients = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function connect(actor, extra = {}) {
 const socket = io(url, { auth: { accessToken: actor?.accessToken, ...extra }, transports: ['websocket'], reconnection: false, autoConnect: false });
 clients.push(socket); return socket;
}
async function ready(actor, extra) {
 const socket = connect(actor, extra), events = [], ready = once(socket, 'sync:ready');
 socket.on('sync:invalidate', event => events.push(event)); socket.connect(); await ready;
 return { socket, events };
}
async function until(check) {
 for (let i = 0; i < 100; i++) { if (check()) return; await pause(20); }
 throw new Error('Socket condition timed out');
}
beforeAll(async () => {
 h = await repairHarness(); server = h.app.listen(0, '127.0.0.1'); await once(server, 'listening');
 stop = attachSynchronization(server, { prisma: h.prisma, secret: process.env.JWT_ACCESS_SECRET, pollMs: 30 });
 url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => { for (const client of clients) client.disconnect(); await stop?.(); await h?.close(); });

it('rejects anonymous, malformed and expired credentials', async () => {
 for (const actor of [null, { accessToken: 'bad' }, { accessToken: jwt.sign({ ...jwt.decode(h.actor.accessToken), exp: 1 }, process.env.JWT_ACCESS_SECRET) }]) {
  const socket = connect(actor), error = once(socket, 'connect_error'); socket.connect();
  expect((await error)[0].message).toBe('UNAUTHORIZED'); expect(socket.connected).toBe(false);
 }
});

it('uses verified tenant/role rooms and refuses arbitrary subscribe and forged emit', async () => {
 const { socket, events } = await ready(h.actor, { organizationId: h.foreign.organization.id, room: `tenant:${h.foreign.organization.id}` });
 expect(await socket.timeout(1000).emitWithAck('subscribe', `tenant:${h.foreign.organization.id}`)).toMatchObject({ error: { code: 'FORBIDDEN' } });
 expect(await socket.timeout(1000).emitWithAck('sync:invalidate', { eventId: 'forged' })).toMatchObject({ error: { code: 'FORBIDDEN' } });
 const other = await ready(h.foreign), technician = await ready(h.technician);
 const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
 expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'DIAGNOSIS' })).status).toBe(200);
 await until(() => events.length && technician.events.length);
 expect(other.events).toEqual([]);
 expect(events.every(event => event.eventId !== 'forged')).toBe(true);
 expect(technician.events[0].kind).toBe('ASSIGNMENT');
 expect(JSON.stringify(events)).not.toContain(order.reportedIssue);
 socket.disconnect(); other.socket.disconnect(); technician.socket.disconnect();
});

it('emits committed records only, deduplicates polling and preserves ordered reconnect hints', async () => {
 const { socket, events } = await ready(h.actor);
 const order = (await h.create()).body.data;
 const key = randomUUID(); let rolledBackId;
 await expect(h.prisma.$transaction(async tx => {
  await enqueueRepairEvent(tx, { organizationId: h.actor.organization.id, repairOrderId: order.id, kind: 'STATUS', dedupKey: key });
  rolledBackId = (await tx.notificationEvent.findFirstOrThrow({ where: { dedupKey: key } })).id;
  await pause(100);
  expect(events.some(event => event.eventId === rolledBackId)).toBe(false);
  throw new Error('rollback');
 })).rejects.toThrow('rollback');
 expect(await h.prisma.notificationEvent.count({ where: { dedupKey: key } })).toBe(0);
 expect(events.some(event => event.eventId === rolledBackId)).toBe(false);
 await h.prisma.$transaction(tx => enqueueRepairEvent(tx, { organizationId: h.actor.organization.id, repairOrderId: order.id, kind: 'STATUS', dedupKey: key }));
 const row = await h.prisma.notificationEvent.findFirstOrThrow({ where: { dedupKey: key } });
 await until(() => events.some(event => event.eventId === row.id));
 const length = events.length; await pause(150);
 expect(events).toHaveLength(length);
 expect(events.map(event => event.sequence)).toEqual(events.map((_, index) => index + 1));
 expect(events.filter(event => event.eventId === row.id)).toHaveLength(1);
 socket.disconnect();
 const reconnect = await ready(h.actor); await until(() => reconnect.events.some(event => event.eventId === row.id));
 expect(reconnect.events[0].sequence).toBe(1); reconnect.socket.disconnect();
});

it('disconnects revoked sessions, changed roles and expired access tokens without client traffic', async () => {
 const { socket } = await ready(h.technician);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'ADMINISTRATOR' } });
 await until(() => !socket.connected); expect(socket.connected).toBe(false);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'TECHNICIAN' } });
 const claims = jwt.decode(h.actor.accessToken);
 const short = { accessToken: jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) + 1 }, process.env.JWT_ACCESS_SECRET) };
 const expiring = await ready(short); await until(() => !expiring.socket.connected); expect(expiring.socket.connected).toBe(false);
 const revoked = await ready(h.actor);
 await h.prisma.session.update({ where: { id: claims.sid }, data: { revokedAt: new Date() } });
 await until(() => !revoked.socket.connected); expect(revoked.socket.connected).toBe(false);
 const retry = connect(h.actor), error = once(retry, 'connect_error'); retry.connect();
 expect((await error)[0].message).toBe('UNAUTHORIZED');
});


it('revalidates administrator membership and disconnects on organization switch and inactive membership', async () => {
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'ADMINISTRATOR' } });
 const admin = await ready(h.technician);
 const switched = await h.call(h.technician, 'post', '/auth/switch-organization', { organizationId: h.foreign.organization.id });
 expect(switched.status).toBe(200);
 await until(() => !admin.socket.connected);
 expect(admin.socket.connected).toBe(false);
 const foreign = await ready(switched.body.data);
 await h.prisma.organizationMember.update({ where: { id: switched.body.data.membership.id }, data: { active: false } });
 await until(() => !foreign.socket.connected);
 expect(foreign.socket.connected).toBe(false);
 const retry = connect(switched.body.data), error = once(retry, 'connect_error'); retry.connect();
 expect((await error)[0].message).toBe('UNAUTHORIZED');
});
