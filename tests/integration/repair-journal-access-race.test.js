import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';

let h, url, passwordHash;
const clients = new Set(), kinds = ['TRANSITION', 'WORK', 'ASSIGN'];
const gate = () => {
 let release;
 const promise = new Promise(resolve => { release = resolve; });
 return { promise, release };
};
beforeAll(async () => {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema);
 passwordHash = (await h.prisma.user.findUniqueOrThrow({ where: { id: h.foreign.user.id } })).passwordHash;
});
afterAll(async () => { await Promise.all([...clients].map(db => db.$disconnect())); await h?.close(); });
async function client({ connections = 2, snapshot = false } = {}) {
 const value = new URL(url); value.searchParams.set('connection_limit', String(connections));
 const errors = [];
 const db = new PrismaClient({ datasources: { db: { url: value.href } } }).$extends({ query: {
  async $allOperations({ operation, args, query }) {
   try { return await query(args); }
   catch (error) { errors.push({ query: operation, code: error.code, databaseCode: error.meta?.code ?? null }); throw error; }
  },
 } }); clients.add(db);
 const name = 'journal-race-' + randomUUID(), pids = new Set(), ready = gate();
 await Promise.all(Array.from({ length: connections }, () => db.$transaction(async tx => {
  await tx.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
  if (snapshot) await tx.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
  const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`; pids.add(pid);
  if (pids.size === connections) ready.release(); await ready.promise;
 })));
 expect(pids.size).toBe(connections);
 return { db, name, errors };
}
async function close(...rows) {
 await Promise.all(rows.filter(Boolean).map(async row => { await row.db.$disconnect(); clients.delete(row.db); }));
}
async function fixture(kind, { admin = kind === 'ASSIGN', unassigned = false } = {}) {
 const user = await h.prisma.user.create({ data: { name: 'Synthetic journal actor', email: 'journal-' + randomUUID() + '@example.test', passwordHash } });
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: user.id, role: 'TECHNICIAN' } });
 const login = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' }); expect(login.status).toBe(200);
 const created = await h.create({ assignedMemberId: unassigned ? null : member.id }); expect(created.status).toBe(201);
 if (admin) expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${member.id}`, { role: 'ADMINISTRATOR' })).status).toBe(200);
 const order = created.body.data;
 return { kind, member, actor: login.body.data, order, method: kind === 'ASSIGN' ? 'patch' : 'post',
  path: `/repairs/${order.id}/` + ({ TRANSITION: 'transitions', WORK: 'works', ASSIGN: 'assignment' })[kind],
  input: kind === 'TRANSITION' ? { status: 'DIAGNOSIS', expectedStatus: 'ACCEPTED' } : kind === 'WORK' ? { description: 'Synthetic pending journal work', kind: 'NOTE' } : { assignedMemberId: null } };
}
const send = (f, db) => h.call(f.actor, f.method, f.path, f.input, db ? h.restart(db) : undefined);
async function state(f) {
 const order = await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: f.order.id } });
 const where = { repairOrderId: order.id, actorId: f.actor.membership.id };
 return { status: order.status, assigned: order.assignedMemberId,
  history: await h.prisma.repairStatusHistory.count({ where }), works: await h.prisma.repairWork.count({ where }), audit: await h.prisma.auditLog.count({ where }) };
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected this journal connection to wait on its repair lock');
}
async function transitionMembershipRace(f, mode, before) {
 // CX-11: TRANSITION owns Organization before Repair. An OWNER membership
 // mutation cannot commit while that transition owns Organization. Queue the
 // real HTTP membership mutation first, then the writer, at their shared lock.
 const holder = await client({ connections: 1 }), owner = await client({ connections: 1 }), writer = await client({ connections: 1 });
 const entered = gate(), resume = gate(); let change, pending;
 const holding = holder.db.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${h.actor.organization.id}::uuid FOR UPDATE`;
  entered.release(); await resume.promise;
 }, { timeout: 15000 });
 try {
  await entered.promise;
  change = h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, mode === 'inactive' ? { active: false } : { role: 'TECHNICIAN' }, h.restart(owner.db)).then(row => row);
  await blocked(owner.name);
  pending = send(f, writer.db).then(row => row); await blocked(writer.name);
  resume.release(); await holding; expect((await change).status).toBe(200);
  const response = await pending;
  const expected = mode === 'inactive' ? 401 : mode === 'restricted' ? 403 : mode === 'unassigned' ? 404 : 200;
  expect({ status: response.status, errors: writer.errors }).toEqual({ status: expected, errors: [] });
  expect(await state(f)).toEqual({ ...before, ...(expected === 200 ? { status: 'DIAGNOSIS', history: 1, audit: 1 } : {}) });
  if (expected !== 200) expect(response.body.error.code).toBe(expected === 401 ? 'UNAUTHORIZED' : expected === 403 ? 'FORBIDDEN' : 'NOT_FOUND');
 } finally {
  resume.release(); await Promise.allSettled([holding, change, pending].filter(Boolean)); await close(holder, owner, writer);
 }
}
async function race(kind, mode) {
 const roleChange = ['downgrade', 'restricted', 'unassigned'].includes(mode);
 const f = await fixture(kind, { admin: roleChange || kind === 'ASSIGN', unassigned: mode === 'unassigned' });
 if (mode === 'restricted' && kind === 'TRANSITION') f.input = { status: 'CANCELLED', expectedStatus: 'ACCEPTED' };
 const before = await state(f);
 if (kind === 'TRANSITION' && (mode === 'inactive' || roleChange)) return transitionMembershipRace(f, mode, before);
 const owner = await client(), writer = await client({ snapshot: ['remove', 'status'].includes(mode) });
 const entered = gate(), resume = gate(); let holder, pending;
 const changedOrder = ['remove', 'status'].includes(mode);
 const ownerDb = owner.db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const row = await query(args);
  if ((changedOrder && model === 'RepairOrder' && operation === 'update' && args.where.id === f.order.id) || (!changedOrder && model === 'RepairWork' && operation === 'create' && args.data.repairOrderId === f.order.id)) { entered.release(); await resume.promise; }
  return row;
 } } });
 try {
  holder = (mode === 'remove'
   ? h.call(h.actor, 'patch', `/repairs/${f.order.id}/assignment`, { assignedMemberId: null }, h.restart(ownerDb))
   : mode === 'status'
    ? h.call(h.actor, 'post', `/repairs/${f.order.id}/transitions`, { status: 'DIAGNOSIS', expectedStatus: 'ACCEPTED' }, h.restart(ownerDb))
    : h.call(h.actor, 'post', `/repairs/${f.order.id}/works`, { description: 'Synthetic owner lock holder', kind: 'NOTE' }, h.restart(ownerDb))).then(result => result);
  await Promise.race([entered.promise, holder.then(() => { throw new Error('Owner mutation ended before the lock barrier'); })]);
  pending = send(f, writer.db).then(result => result); await blocked(writer.name);
  if (mode === 'logout') expect((await h.call(f.actor, 'post', '/auth/logout', {})).status).toBe(200);
  if (mode === 'inactive' || roleChange) expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, mode === 'inactive' ? { active: false } : { role: 'TECHNICIAN' })).status).toBe(200);
  resume.release(); expect((await holder).status).toBe(changedOrder ? 200 : 201);
  const response = await pending;
  if (mode === 'downgrade') {
   expect({ status: response.status, errors: writer.errors }).toEqual({ status: kind === 'WORK' ? 201 : 200, errors: [] });
   expect(await state(f)).toEqual({ ...before, status: kind === 'TRANSITION' ? 'DIAGNOSIS' : before.status, history: kind === 'TRANSITION' ? 1 : 0, works: kind === 'WORK' ? 1 : 0, audit: 1 });
  } else {
   const status = ['logout', 'inactive'].includes(mode) ? 401 : mode === 'status' ? 409 : mode === 'restricted' ? 403 : 404;
   expect({ status: response.status, state: await state(f), errors: writer.errors }).toEqual({ status,
    state: { ...before, ...(mode === 'remove' ? { assigned: null } : {}), ...(mode === 'status' ? { status: 'DIAGNOSIS' } : {}) }, errors: [] });
   expect(response.body.error.code).toBe(status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : status === 409 ? 'STATUS_CONFLICT' : 'NOT_FOUND');
  }
 } finally { resume.release(); await Promise.allSettled([holder, pending].filter(Boolean)); await close(owner, writer); }
}

it.each(kinds)('executes authorized %s with a single transaction connection', async kind => {
 const f = await fixture(kind), writer = await client({ connections: 1 });
 try {
  const response = await send(f, writer.db);
  expect({ status: response.status, errors: writer.errors }).toEqual({ status: kind === 'WORK' ? 201 : 200, errors: [] });
  expect(await state(f)).toEqual({ status: kind === 'TRANSITION' ? 'DIAGNOSIS' : 'ACCEPTED', assigned: kind === 'ASSIGN' ? null : f.member.id,
   history: kind === 'TRANSITION' ? 1 : 0, works: kind === 'WORK' ? 1 : 0, audit: 1 });
 } finally { await close(writer); }
}, 15000);
it.each(['TRANSITION', 'WORK'])('denies snapshot %s after technician unassignment', async kind => { await race(kind, 'remove'); }, 15000);
it('returns a current status conflict without a SQL error after a snapshot lock wait', async () => { await race('TRANSITION', 'status'); }, 15000);
it.each(kinds)('denies queued %s after logout', async kind => { await race(kind, 'logout'); }, 15000);
it.each(kinds)('denies queued %s after membership deactivation', async kind => { await race(kind, 'inactive'); }, 15000);
it.each(['TRANSITION', 'WORK'])('preserves assigned technician %s after administrator downgrade', async kind => { await race(kind, 'downgrade'); }, 15000);
it.each(['TRANSITION', 'ASSIGN'])('rejects administrator-only %s after an assigned actor becomes technician', async kind => { await race(kind, 'restricted'); }, 15000);
it.each(kinds)('denies %s after an unassigned administrator becomes technician', async kind => { await race(kind, 'unassigned'); }, 15000);
it.each(kinds)('denies foreign %s with one connection and no partial effects', async kind => {
 const f = await fixture(kind), writer = await client({ connections: 1 }); f.actor = h.foreign;
 try {
  const before = await state(f), response = await send(f, writer.db);
  expect({ status: response.status, state: await state(f), errors: writer.errors }).toEqual({ status: 404, state: before, errors: [] });
  expect(response.body.error.code).toBe('NOT_FOUND');
 } finally { await close(writer); }
}, 15000);
