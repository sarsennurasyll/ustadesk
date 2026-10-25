import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';

let h, url, passwordHash;
const clients = new Set(), actions = ['RESERVE', 'CONSUME', 'RELEASE'];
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
 const name = 'reservation-race-' + randomUUID(), ready = gate(), pids = new Set();
 // Initialize every physical connection, not merely one arbitrary pool member.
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
function send(actor, f, db) {
 return h.call(actor, 'post', f.path, f.input, db ? h.restart(db) : undefined).set('Idempotency-Key', f.key);
}
async function fixture(action) {
 const user = await h.prisma.user.create({ data: { name: 'Synthetic reservation technician', email: 'reserve-' + randomUUID() + '@example.test', passwordHash } });
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: user.id, role: 'TECHNICIAN' } });
 const login = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' }); expect(login.status).toBe(200);
 const itemResponse = await h.call(h.actor, 'post', '/inventory', { name: 'Synthetic reservation race', sku: randomUUID(), purchasePriceMinor: 101, salePriceMinor: 200 }); expect(itemResponse.status).toBe(201);
 const item = itemResponse.body.data;
 expect((await h.call(h.actor, 'post', '/stock-movements', { inventoryItemId: item.id, type: 'RECEIPT', quantity: 3, reason: 'Synthetic fixture stock' }).set('Idempotency-Key', randomUUID())).status).toBe(201);
 const orderResponse = await h.create({ assignedMemberId: member.id }); expect(orderResponse.status).toBe(201);
 const order = orderResponse.body.data, key = randomUUID();
 if (action === 'RESERVE') return { action, item, order, member, actor: login.body.data, key, path: `/inventory/${item.id}/reservations`, input: { repairOrderId: order.id, quantity: 1 } };
 const reserved = await h.call(h.actor, 'post', `/inventory/${item.id}/reservations`, { repairOrderId: order.id, quantity: 1 }).set('Idempotency-Key', randomUUID()); expect(reserved.status).toBe(201);
 return { action, item, order, member, actor: login.body.data, key, path: `/reservations/${reserved.body.data.reservationId}/${action.toLowerCase()}`, input: { reason: 'Synthetic finalization' } };
}
async function state(f) {
 const item = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: f.item.id } });
 return { quantity: item.quantity, reserved: item.reservedQuantity, value: item.stockValueMinor.toFixed(0),
  reservations: await h.prisma.stockReservation.findMany({ where: { inventoryItemId: f.item.id }, select: { status: true, quantity: true }, orderBy: { createdAt: 'asc' } }),
  operations: await h.prisma.reservationOperation.count({ where: { reservation: { inventoryItemId: f.item.id } } }),
  audit: await h.prisma.auditLog.count({ where: { repairOrderId: f.order.id, action: { startsWith: 'STOCK_' } } }) };
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected this reservation connection to be blocked in PostgreSQL');
}
async function unassignRace(action, replay = false) {
 const f = await fixture(action), writer = await client({ snapshot: true }), owner = await client();
 if (replay) expect((await send(f.actor, f)).status).toBe(201);
 const before = await state(f), entered = gate(), resume = gate(); let update, pending;
 const ownerDb = owner.db.$extends({ query: { repairOrder: { async update({ args, query }) {
  const row = await query(args); if (args.where.id === f.order.id) { entered.release(); await resume.promise; } return row;
 } } } });
 try {
  update = h.call(h.actor, 'patch', `/repairs/${f.order.id}/assignment`, { assignedMemberId: null }, h.restart(ownerDb)).then(result => result);
  await Promise.race([entered.promise, update.then(() => { throw new Error('Assignment ended before its barrier'); })]);
  pending = send(f.actor, f, writer.db).then(result => result); await blocked(writer.name);
  resume.release(); expect((await update).status).toBe(200);
  const response = await pending;
  expect({ status: response.status, state: await state(f), databaseErrors: writer.errors }).toEqual({ status: 404, state: before, databaseErrors: [] });
  expect(response.body.error.code).toBe('NOT_FOUND');
 } finally { resume.release(); await Promise.allSettled([update, pending].filter(Boolean)); await close(owner, writer); }
}
async function memberRace(action, { missing = false, validTechnician = false } = {}) {
 const f = await fixture(action), owner = await client(), writer = await client();
 if (validTechnician) expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, { role: 'ADMINISTRATOR' })).status).toBe(200);
 if (missing) f.path = `/reservations/${randomUUID()}/${action.toLowerCase()}`;
 const before = await state(f), entered = gate(), resume = gate(); let update, pending;
 const ownerDb = owner.db.$extends({ query: { organizationMember: { async update({ args, query }) {
  const row = await query(args); if (args.where.id === f.member.id) { entered.release(); await resume.promise; } return row;
 } } } });
 try {
  update = h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, { role: 'TECHNICIAN' }, h.restart(ownerDb)).then(result => result);
  await Promise.race([entered.promise, update.then(() => { throw new Error('Membership ended before its barrier'); })]);
  pending = send(f.actor, f, writer.db).then(result => result); await blocked(writer.name);
  if (!validTechnician) expect((await h.call(f.actor, 'post', '/auth/logout', {})).status).toBe(200);
  resume.release(); expect((await update).status).toBe(200);
  const response = await pending;
  if (validTechnician) {
   expect(response.status).toBe(201); expect(await state(f)).not.toEqual(before);
   expect((await send(f.actor, f)).body.data).toEqual(response.body.data);
  } else {
   expect({ status: response.status, state: await state(f) }).toEqual({ status: 401, state: before });
   expect(response.body.error.code).toBe('UNAUTHORIZED');
  }
 } finally { resume.release(); await Promise.allSettled([update, pending].filter(Boolean)); await close(owner, writer); }
}

it.each(actions)('executes authorized %s and its replay with one database connection', async action => {
 const f = await fixture(action), writer = await client({ connections: 1 });
 try {
  const before = await state(f), response = await send(f.actor, f, writer.db);
  expect({ status: response.status, databaseErrors: writer.errors }).toEqual({ status: 201, databaseErrors: [] });
  const after = await state(f); expect(after.operations).toBe(before.operations + 1); expect(after.audit).toBe(before.audit + 1);
  expect(after.quantity).toBe(action === 'CONSUME' ? 2 : 3); expect(after.value).toBe(action === 'CONSUME' ? '202' : '303');
  expect(after.reserved).toBe(action === 'RESERVE' ? 1 : 0);
  expect((await send(f.actor, f, writer.db)).body.data).toEqual(response.body.data); expect(await state(f)).toEqual(after);
 } finally { await close(writer); }
}, 15000);
it.each(actions)('denies snapshot %s after committed technician unassignment', async action => { await unassignRace(action); }, 15000);
it.each(actions)('denies snapshot %s receipt replay after unassignment', async action => { await unassignRace(action, true); }, 15000);
it.each(actions)('denies queued %s after session logout', async action => { await memberRace(action); }, 15000);
it.each(actions)('rechecks the %s session after the repair lock wait', async action => {
 const f = await fixture(action), owner = await client(), writer = await client();
 const before = await state(f), entered = gate(), resume = gate(); let work, pending;
 const ownerDb = owner.db.$extends({ query: { repairWork: { async create({ args, query }) {
  const row = await query(args); if (args.data.repairOrderId === f.order.id) { entered.release(); await resume.promise; } return row;
 } } } });
 try {
  work = h.call(h.actor, 'post', `/repairs/${f.order.id}/works`, { description: 'Synthetic lock holder', kind: 'NOTE' }, h.restart(ownerDb)).then(result => result);
  await Promise.race([entered.promise, work.then(() => { throw new Error('Work transaction ended before its barrier'); })]);
  pending = send(f.actor, f, writer.db).then(result => result); await blocked(writer.name);
  expect((await h.call(f.actor, 'post', '/auth/logout', {})).status).toBe(200);
  resume.release(); expect((await work).status).toBe(201);
  const response = await pending;
  expect({ status: response.status, state: await state(f), databaseErrors: writer.errors }).toEqual({ status: 401, state: before, databaseErrors: [] });
  expect(response.body.error.code).toBe('UNAUTHORIZED');
 } finally { resume.release(); await Promise.allSettled([work, pending].filter(Boolean)); await close(owner, writer); }
}, 15000);
it.each(['CONSUME', 'RELEASE'])('checks authentication before a missing %s reservation lookup', async action => { await memberRace(action, { missing: true }); }, 15000);
it.each(actions)('preserves %s access after administrator becomes the assigned technician', async action => { await memberRace(action, { validTechnician: true }); }, 15000);
