import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { createAuthService } from '../auth/service.js';

// Hints only: REST remains the authority. Never accept client rooms or writes.
export function attachSynchronization(server, { prisma, secret, pollMs = 1000 }) {
 const io = new Server(server, { maxHttpBufferSize: 4096, serveClient: false });
 const auth = createAuthService(prisma, secret);
 io.use(async (socket, next) => {
  try {
   const token = socket.handshake.auth?.accessToken;
   if (typeof token !== 'string' || token.length > 4096) throw new Error();
   socket.data.header = `Bearer ${token}`;
   socket.data.identity = await auth.authenticate(socket.data.header);
   socket.data.exp = jwt.decode(token).exp;
   if (!Number.isSafeInteger(socket.data.exp) || socket.data.exp * 1000 <= Date.now()) throw new Error();
   next();
  } catch { next(new Error('UNAUTHORIZED')); }
 });
 io.on('connection', socket => {
  const identity = socket.data.identity;
  const tenant = `tenant:${identity.organization.id}`;
  socket.join([tenant, `${tenant}:role:${identity.membership.role}`, `${tenant}:member:${identity.membership.id}`]);
  let stopped = false, timer, pending, sequence = 0;
  let previous = new Map();
  const expires = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.exp * 1000 - Date.now()));
  expires.unref();
  socket.onAny((...args) => {
   const ack = args.at(-1);
   if (typeof ack === 'function') ack({ error: { code: 'FORBIDDEN', message: 'Server events only' } });
  });
  const tick = () => {
   pending = (async () => {
    const current = await auth.authenticate(socket.data.header);
    if (current.organization.id !== identity.organization.id || current.membership.id !== identity.membership.id || current.membership.role !== identity.membership.role) throw new Error();
    const rows = await prisma.notificationEvent.findMany({
     where: { organizationId: current.organization.id, recipientId: current.membership.id },
     orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100,
     select: { id: true, kind: true, state: true, notification: { select: { id: true } }, channels: { orderBy: { channel: 'asc' }, select: { channel: true, state: true, attempts: true } } },
    });
    // Intake itself is the committed change source: unassigned orders have no
    // recipient notification. Read a bounded, indexed projection with the same
    // visibility as the REST workspace; never notify an unassigned technician.
    const intakes = await prisma.repairOrder.findMany({
     where: { organizationId: current.organization.id,
      ...(current.membership.role === 'TECHNICIAN' ? { assignedMemberId: current.membership.id } : {}) },
     orderBy: [{ acceptedAt: 'desc' }, { id: 'asc' }], take: 100, select: { id: true },
    });
    // Recheck after reading: no queued event is emitted with a known revoked credential.
    const checked = await auth.authenticate(socket.data.header);
    if (checked.membership.role !== identity.membership.role || checked.organization.id !== identity.organization.id || checked.membership.id !== identity.membership.id) throw new Error();
    if (stopped || !socket.connected) return;
    const next = new Map();
    for (const row of rows.reverse()) {
     const revision = JSON.stringify(row);
     const key = 'notification:' + row.id;
     next.set(key, revision);
     if (previous.get(key) !== revision) socket.emit('sync:invalidate', {
      sequence: ++sequence, eventId: row.id, kind: row.kind, topics: row.kind === 'LOW_STOCK' ? ['inventory', 'notifications'] : ['repairs', 'notifications'],
     });
    }
    for (const row of intakes.reverse()) {
     const key = 'intake:' + row.id;
     next.set(key, 'created');
     if (!previous.has(key)) socket.emit('sync:invalidate', {
      sequence: ++sequence, eventId: row.id, kind: 'STATUS', topics: ['repairs'],
     });
    }
    previous = next;
   })().catch(() => socket.disconnect(true)).finally(() => {
    if (!stopped) { timer = setTimeout(tick, pollMs); timer.unref(); }
   });
  };
  socket.on('disconnect', () => { stopped = true; clearTimeout(timer); clearTimeout(expires); });
  socket.data.drain = () => pending;
  socket.emit('sync:ready', { resync: true, sequence: 0 });
  tick();
 });
 return async () => {
  const pending = [...io.sockets.sockets.values()].map(socket => socket.data.drain?.());
  await new Promise(resolve => io.close(resolve));
  await Promise.allSettled(pending);
 };
}
