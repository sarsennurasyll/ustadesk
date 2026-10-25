import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';

let h, url, passwordHash;
const clients = new Set(), kinds = ['SETTINGS', 'MEMBER_ROLE', 'MEMBER_DISABLE', 'INVITE', 'REVOKE'];
const password = 'placeholder-organization-password';
const email = () => 'organization-' + randomUUID() + '@example.test';
const gate = () => {
 let release;
 const promise = new Promise(resolve => { release = resolve; });
 return { promise, release };
};
beforeAll(async () => {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema); url.searchParams.set('connection_limit', '1');
 passwordHash = (await h.prisma.user.findUniqueOrThrow({ where: { id: h.foreign.user.id } })).passwordHash;
});
afterAll(async () => { await Promise.all([...clients].map(db => db.$disconnect())); await h?.close(); });
async function owner() {
 const result = await h.call(null, 'post', '/auth/register', { name: 'Synthetic organization owner', organizationName: 'Synthetic session workshop', email: email(), password });
 expect(result.status).toBe(201); return result.body.data;
}
async function login(actor) {
 const result = await h.call(null, 'post', '/auth/login', { email: actor.user.email, password }); expect(result.status).toBe(200); return result.body.data;
}
async function client(snapshot = false) {
 const errors = [];
 const db = new PrismaClient({ datasources: { db: { url: url.href } } }).$extends({ query: {
  async $allOperations({ operation, args, query }) {
   try { return await query(args); }
   catch (error) { errors.push({ query: operation, code: error.code, databaseCode: error.meta?.code ?? null }); throw error; }
  },
 } }); clients.add(db);
 const name = 'organization-race-' + randomUUID();
 await db.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
 if (snapshot) await db.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
 return { db, name, errors };
}
async function close(...rows) {
 await Promise.all(rows.filter(Boolean).map(async row => { await row.db.$disconnect(); clients.delete(row.db); }));
}
async function messages(recipient) {
 const origin = new URL(process.env.MAILPIT_URL);
 if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Local Mailpit required');
 const result = await fetch(new URL('/api/v1/search?query=' + encodeURIComponent('to:' + recipient), origin)); expect(result.status).toBe(200);
 return (await result.json()).messages;
}
async function invite(actor, recipient = email(), token = false) {
 const response = await h.call(actor, 'post', `/organizations/${actor.organization.id}/invitations`, { email: recipient, role: 'TECHNICIAN' }); expect(response.status).toBe(201);
 if (!token) return response.body.data;
 const delivered = await messages(recipient); expect(delivered).toHaveLength(1);
 const origin = new URL(process.env.MAILPIT_URL);
 const body = await (await fetch(new URL('/api/v1/message/' + delivered[0].ID, origin))).json();
 const value = body.Text.match(/[A-Za-z0-9_-]{64}/)?.[0]; expect(value).toHaveLength(64);
 return { ...response.body.data, token: value };
}
async function revokeSession(actor, mode) {
 if (mode === 'logout') expect((await h.call(actor, 'post', '/auth/logout', {})).status).toBe(200);
 else if (mode === 'switch') {
  await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: actor.user.id, role: 'ADMINISTRATOR' } });
  expect((await h.call(actor, 'post', '/auth/switch-organization', { organizationId: h.actor.organization.id })).status).toBe(200);
 } else {
  const list = await h.call(actor, 'get', '/auth/sessions'); expect(list.status).toBe(200);
  const current = list.body.data.items.find(row => row.current); expect(current).toBeDefined();
  await h.prisma.session.update({ where: { id: current.id }, data: { expiresAt: new Date(0) } });
 }
}
async function operation(actor, kind) {
 const base = `/organizations/${actor.organization.id}`;
 if (kind === 'SETTINGS') return { kind, method: 'patch', path: base + '/settings', input: { locale: 'en', timeZone: 'Asia/Almaty' } };
 if (kind === 'INVITE') return { kind, method: 'post', path: base + '/invitations', input: { email: email(), role: 'TECHNICIAN' } };
 if (kind === 'REVOKE') {
  const invitation = await invite(actor); return { kind, method: 'delete', path: base + '/invitations/' + invitation.id, invitation };
 }
 const user = await h.prisma.user.create({ data: { name: 'Synthetic member target', email: email(), passwordHash } });
 const member = await h.prisma.organizationMember.create({ data: { organizationId: actor.organization.id, userId: user.id, role: 'TECHNICIAN' } });
 const targetLogin = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' }); expect(targetLogin.status).toBe(200);
 return { kind, method: 'patch', path: base + '/members/' + member.id, member,
  input: kind === 'MEMBER_ROLE' ? { role: 'ADMINISTRATOR' } : { active: false } };
}
const send = (actor, op, db) => h.call(actor, op.method, op.path, op.input, db ? h.restart(db) : undefined);
async function state(actor, op) {
 if (op.kind === 'SETTINGS') return { locale: (await h.prisma.organizationSettings.findUniqueOrThrow({ where: { organizationId: actor.organization.id } })).locale };
 if (op.kind === 'INVITE') return { rows: await h.prisma.invitation.count({ where: { organizationId: actor.organization.id, email: op.input.email } }), messages: (await messages(op.input.email)).length };
 if (op.kind === 'REVOKE') return { revoked: (await h.prisma.invitation.findUniqueOrThrow({ where: { id: op.invitation.id } })).revokedAt !== null };
 const row = await h.prisma.organizationMember.findUniqueOrThrow({ where: { id: op.member.id } });
 return { role: row.role, active: row.active, liveSessions: await h.prisma.session.count({ where: { membershipId: row.id, revokedAt: null } }) };
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected the exact organization writer to wait on its PostgreSQL lock');
}
async function held(actor, worker, callback, snapshot = false) {
 const locker = await client(), writer = await client(snapshot), entered = gate(), resume = gate(); let holder, pending;
 const db = locker.db.$extends({ query: { organizationSettings: { async update({ args, query }) {
  const row = await query(args); if (args.where.organizationId === actor.organization.id) { entered.release(); await resume.promise; } return row;
 } } } });
 try {
  holder = h.call(actor, 'patch', `/organizations/${actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty', notificationPush: false }, h.restart(db)).then(result => result);
  await Promise.race([entered.promise, holder.then(result => { throw new Error('Owner settings transaction ended before its barrier: ' + result.status); })]);
  pending = worker(writer.db).then(result => result); await blocked(writer.name);
  await callback(); resume.release(); expect((await holder).status).toBe(200);
  return { response: await pending, errors: writer.errors };
 } finally { resume.release(); await Promise.allSettled([holder, pending].filter(Boolean)); await close(locker, writer); }
}
async function ownerRace(kind, mode, snapshot = false) {
 const actor = await owner(), session = await login(actor), op = await operation(actor, kind), before = await state(actor, op);
 const result = await held(actor, db => send(session, op, db), () => revokeSession(session, mode), snapshot);
 expect({ status: result.response.status, state: await state(actor, op), errors: result.errors }).toEqual({ status: 401, state: before, errors: [] });
 expect(result.response.body.error.code).toBe('UNAUTHORIZED');
}
async function acceptRace(mode, snapshot = false) {
 const actor = await owner(), recipient = await owner(), invitation = await invite(actor, recipient.user.email, true);
 const result = await held(actor, db => h.call(recipient, 'post', '/invitations/accept', { token: invitation.token }, h.restart(db)), () => revokeSession(recipient, mode), snapshot);
 const consumed = (await h.prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).consumedAt !== null;
 const memberships = await h.prisma.organizationMember.count({ where: { organizationId: actor.organization.id, userId: recipient.user.id } });
 expect({ status: result.response.status, consumed, memberships, errors: result.errors }).toEqual({ status: 401, consumed: false, memberships: 0, errors: [] });
 expect(result.response.body.error.code).toBe('UNAUTHORIZED');
}

it.each(kinds)('denies queued owner %s after logout with no business effects', async kind => { await ownerRace(kind, 'logout'); }, 15000);
it.each(kinds)('denies queued owner %s after organization switch', async kind => { await ownerRace(kind, 'switch'); }, 15000);
it.each(kinds)('denies queued owner %s after persisted session expiry', async kind => { await ownerRace(kind, 'expire'); }, 15000);
it.each(kinds)('rechecks queued owner %s despite a snapshot connection default', async kind => { await ownerRace(kind, 'logout', true); }, 15000);
it.each(kinds)('keeps authorized owner %s working with one transaction connection', async kind => {
 const actor = await owner(), op = await operation(actor, kind), db = await client();
 try {
  const before = await state(actor, op), response = await send(actor, op, db.db);
  expect({ status: response.status, errors: db.errors }).toEqual({ status: kind === 'INVITE' ? 201 : 200, errors: [] });
  expect(await state(actor, op)).not.toEqual(before);
  if (kind === 'INVITE') expect(await state(actor, op)).toEqual({ rows: 1, messages: 1 });
  if (kind === 'MEMBER_DISABLE') expect(await state(actor, op)).toEqual({ role: 'TECHNICIAN', active: false, liveSessions: 0 });
 } finally { await close(db); }
}, 15000);
it.each(['logout', 'switch', 'expire'])('does not consume an invitation with a queued existing account after %s', async mode => { await acceptRace(mode); }, 15000);
it('rechecks existing-account invitation session with a snapshot connection default', async () => { await acceptRace('logout', true); }, 15000);
it('accepts an authenticated existing account from another organization with one connection', async () => {
 const actor = await owner(), recipient = await owner(), invitation = await invite(actor, recipient.user.email, true), db = await client();
 try {
  const result = await h.call(recipient, 'post', '/invitations/accept', { token: invitation.token }, h.restart(db.db));
  expect(result.status).toBe(200); expect(result.body.data.role).toBe('TECHNICIAN'); expect(db.errors).toEqual([]);
  expect(await h.prisma.organizationMember.count({ where: { organizationId: actor.organization.id, userId: recipient.user.id } })).toBe(1);
  expect((await h.prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).consumedAt).not.toBeNull();
  expect((await h.call(recipient, 'post', '/invitations/accept', { token: invitation.token })).status).toBe(409);
 } finally { await close(db); }
});
it('preserves anonymous new-account invitation onboarding with one connection', async () => {
 const actor = await owner(), invitation = await invite(actor, email(), true), db = await client();
 try {
  const result = await h.call(null, 'post', '/invitations/accept', { token: invitation.token, name: 'Synthetic invited account', password }, h.restart(db.db));
  expect(result.status).toBe(200); expect(result.body.data.role).toBe('TECHNICIAN'); expect(db.errors).toEqual([]);
  const user = await h.prisma.user.findUniqueOrThrow({ where: { email: invitation.email } });
  expect(await h.prisma.organizationMember.count({ where: { userId: user.id } })).toBe(1);
  expect((await h.prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).consumedAt).not.toBeNull();
 } finally { await close(db); }
});
