import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { createAuthService } from '../auth/service.js';
import { readHints, intakeScope } from './queries.js';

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
 const connections = new Map();
 let timer, pending, closing = false;
 const sameGrant = (grant, identity) => grant && grant.organization.id === identity.organization.id &&
  grant.membership.id === identity.membership.id && grant.membership.role === identity.membership.role;
 const schedule = (delay = pollMs) => {
  if (closing || pending || timer || !connections.size) return;
  timer = setTimeout(tick, delay); timer.unref();
 };
 async function dispatch() {
  // Multiple tabs with one credential share reads. Different credentials retain
  // independent revocation checks, even when they belong to the same member.
  const groups = new Map();
  for (const [socket, state] of connections) {
   if (!groups.has(socket.data.header)) groups.set(socket.data.header, []);
   groups.get(socket.data.header).push({ socket, state });
  }
  const headers = [...groups.keys()];
  for (let offset = 0; offset < headers.length && !closing; offset += 128) {
   const batch = headers.slice(offset, offset + 128);
   try {
    const current = await auth.authenticateMany(batch);
    const active = batch.filter(header => {
     const grant = current.get(header);
     for (const { socket, state } of groups.get(header)) {
      if (!sameGrant(grant, state.identity)) socket.disconnect(true);
     }
     return groups.get(header).some(({ socket }) => socket.connected);
    });
    if (!active.length) continue;
    const hints = await readHints(prisma, active.map(header => current.get(header)));
    // Re-read live session/membership after both asynchronous data reads. No
    // cached grant may authorize queued hints after a revoke or role change.
    const checked = await auth.authenticateMany(active);
    for (const header of active) for (const { socket, state } of groups.get(header)) {
     if (!sameGrant(checked.get(header), state.identity)) { socket.disconnect(true); continue; }
     if (closing || !socket.connected || !connections.has(socket)) continue;
     const next = new Map();
     const emit = (row, topics) => socket.emit('sync:invalidate', { sequence: ++state.sequence, eventId: row.id, kind: row.kind, topics });
     for (const row of (hints.byRecipient.get(state.identity.membership.id) ?? []).toReversed()) {
      const key = 'notification:' + row.id, revision = JSON.stringify(row);
      next.set(key, revision);
      if (state.previous.get(key) !== revision) emit(row, row.kind === 'LOW_STOCK' ? ['inventory', 'notifications'] : ['repairs', 'notifications']);
     }
     for (const row of (hints.byScope.get(intakeScope(state.identity)) ?? []).toReversed()) {
      const key = 'intake:' + row.id;
      next.set(key, 'created');
      if (!state.previous.has(key)) emit({ ...row, kind: 'STATUS' }, ['repairs']);
     }
     state.previous = next;
    }
   } catch {
    // Infrastructure failure is fail-closed for this bounded batch.
    for (const header of batch) for (const { socket } of groups.get(header)) socket.disconnect(true);
   }
  }
 }
 function tick() {
  timer = undefined;
  pending = dispatch().finally(() => { pending = undefined; schedule(); });
 }
 io.on('connection', socket => {
  if (closing) { socket.disconnect(true); return; }
  const identity = socket.data.identity;
  const tenant = `tenant:${identity.organization.id}`;
  socket.join([tenant, `${tenant}:role:${identity.membership.role}`, `${tenant}:member:${identity.membership.id}`]);
  connections.set(socket, { identity, sequence: 0, previous: new Map() });
  const expires = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.exp * 1000 - Date.now()));
  expires.unref();
  socket.onAny((...args) => {
   const ack = args.at(-1);
   if (typeof ack === 'function') ack({ error: { code: 'FORBIDDEN', message: 'Server events only' } });
  });
  socket.on('disconnect', () => {
   connections.delete(socket); clearTimeout(expires);
   if (!connections.size) { clearTimeout(timer); timer = undefined; }
  });
  socket.emit('sync:ready', { resync: true, sequence: 0 });
  schedule(0);
 });
 return async () => {
  closing = true; clearTimeout(timer);
  const drain = pending;
  await new Promise(resolve => io.close(resolve));
  await drain;
 };
}
