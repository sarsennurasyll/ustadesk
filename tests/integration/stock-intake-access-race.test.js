import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';

let h, url, passwordHash;
const clients = new Set();
const kinds = ['INVENTORY', 'SUPPLIER', 'RECEIPT', 'ADJUSTMENT', 'INTAKE'];
const gate = () => {
 let release;
 const promise = new Promise(resolve => { release = resolve; });
 return { promise, release };
};
beforeAll(async () => {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema);
 url.searchParams.set('connection_limit', '1');
 passwordHash = (await h.prisma.user.findUniqueOrThrow({ where: { id: h.foreign.user.id } })).passwordHash;
});
afterAll(async () => { await Promise.all([...clients].map(db => db.$disconnect())); await h?.close(); });
async function client() {
 const db = new PrismaClient({ datasources: { db: { url: url.href } } }); clients.add(db);
 const name = 'stock-intake-race-' + randomUUID();
 await db.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
 return { db, name };
}
async function admin() {
 // Fresh synthetic identities preserve the real per-account login quota.
 const user = await h.prisma.user.create({ data: { name: 'Synthetic queued member', email: 'queued-' + randomUUID() + '@example.test', passwordHash } });
 await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: user.id, role: 'ADMINISTRATOR' } });
 const login = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' });
 expect(login.status).toBe(200);
 return login.body.data;
}
async function operation(kind, missingReference) {
 if (kind === 'SUPPLIER') return { kind, path: '/suppliers', body: { name: 'Synthetic supplier ' + randomUUID() } };
 if (kind === 'INVENTORY') return { kind, path: '/inventory', body: { name: 'Synthetic queued item', sku: randomUUID(), quantity: 0, purchasePriceMinor: 101, salePriceMinor: 200 } };
 if (kind === 'INTAKE') return { kind, path: '/repairs', body: { customerId: missingReference ? randomUUID() : h.customer.id, deviceId: h.device.id, requestId: randomUUID(), reportedIssue: 'Synthetic queued intake' } };
 const created = await h.call(h.actor, 'post', '/inventory', { name: 'Synthetic race stock', sku: randomUUID(), quantity: 0, purchasePriceMinor: 101, salePriceMinor: 200 });
 expect(created.status).toBe(201);
 const seeded = await h.call(h.actor, 'post', '/stock-movements', { inventoryItemId: created.body.data.id, type: 'RECEIPT', quantity: 10, reason: 'Synthetic initial stock' }).set('Idempotency-Key', randomUUID());
 expect(seeded.status).toBe(201);
 return { kind, path: '/stock-movements', key: randomUUID(), itemId: created.body.data.id,
  body: { inventoryItemId: missingReference ? randomUUID() : created.body.data.id, type: kind, quantity: kind === 'RECEIPT' ? 2 : -2, reason: 'Synthetic queued movement' } };
}
function send(actor, op, db) {
 const request = h.call(actor, 'post', op.path, op.body, db ? h.restart(db) : undefined);
 return op.key ? request.set('Idempotency-Key', op.key) : request;
}
async function snapshot(op) {
 const organizationId = h.actor.organization.id;
 if (op.kind === 'SUPPLIER') return { rows: await h.prisma.supplier.count({ where: { organizationId, name: op.body.name } }) };
 if (op.kind === 'INVENTORY') return { rows: await h.prisma.inventoryItem.count({ where: { organizationId, sku: op.body.sku } }) };
 if (op.kind === 'INTAKE') {
  const where = { organizationId, requestId: op.body.requestId };
  const order = await h.prisma.repairOrder.findFirst({ where });
  const counter = await h.prisma.repairCounter.findUnique({ where: { organizationId_year: { organizationId, year: new Date().getUTCFullYear() } } });
  return { rows: await h.prisma.repairOrder.count({ where }), counter: counter?.value ?? 0,
   history: order ? await h.prisma.repairStatusHistory.count({ where: { organizationId, repairOrderId: order.id } }) : 0,
   audit: order ? await h.prisma.auditLog.count({ where: { organizationId, repairOrderId: order.id, action: 'REPAIR_CREATED' } }) : 0 };
 }
 const item = await h.prisma.inventoryItem.findUniqueOrThrow({ where: { id: op.itemId } });
 return { quantity: item.quantity, reserved: item.reservedQuantity, value: item.stockValueMinor.toFixed(0),
  movements: await h.prisma.stockMovement.count({ where: { organizationId, requestKey: op.key } }) };
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected the exact operation connection to wait on PostgreSQL');
}
async function race(kind, change, { logout = false, repeatableDefault = false, replay = false, missingReference = false, allowed = false } = {}) {
 const actor = await admin(), op = await operation(kind, missingReference);
 if (replay) expect((await send(actor, op)).status).toBe(201);
 const before = await snapshot(op), owner = await client(), writer = await client();
 if (repeatableDefault) await writer.db.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
 const entered = gate(), resume = gate();
 const ownerDb = owner.db.$extends({ query: { organizationMember: { async update({ args, query }) {
  const row = await query(args);
  if (args.where.id === actor.membership.id) { entered.release(); await resume.promise; }
  return row;
 } } } });
 let update, pending;
 try {
  update = h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${actor.membership.id}`, change, h.restart(ownerDb)).then(result => result);
  await Promise.race([entered.promise, update.then(() => { throw new Error('Owner transaction ended before its barrier'); })]);
  pending = send(actor, op, writer.db).then(result => result);
  await blocked(writer.name);
  if (logout) expect((await h.call(actor, 'post', '/auth/logout', {})).status).toBe(200);
  resume.release(); expect((await update).status).toBe(200);
  const response = await pending, after = await snapshot(op);
  if (allowed) {
   expect(response.status).toBe(201); expect(after).not.toEqual(before);
   if (kind === 'RECEIPT') expect(after).toEqual({ quantity: 12, reserved: 0, value: '1212', movements: 1 });
   if (kind === 'INTAKE') expect(after).toEqual({ rows: 1, counter: before.counter + 1, history: 1, audit: 1 });
  } else {
   expect({ status: response.status, state: after }).toEqual({ status: logout || change.active === false ? 401 : 403, state: before });
   expect(response.body.error.code).toBe(logout || change.active === false ? 'UNAUTHORIZED' : 'FORBIDDEN');
  }
 } finally {
  resume.release(); await Promise.allSettled([update, pending].filter(Boolean));
  await Promise.all([owner.db.$disconnect(), writer.db.$disconnect()]);
  clients.delete(owner.db); clients.delete(writer.db);
 }
}

it.each(kinds)('denies queued %s after administrator downgrade without changing business state', async kind => {
 await race(kind, { role: 'TECHNICIAN' });
}, 15000);
it.each(kinds)('denies queued %s after deactivation without changing business state', async kind => {
 await race(kind, { active: false });
}, 15000);
it.each(kinds)('denies queued %s after logout without changing business state', async kind => {
 await race(kind, { role: 'ADMINISTRATOR' }, { logout: true });
}, 15000);
it.each(['INVENTORY', 'SUPPLIER', 'RECEIPT', 'INTAKE'])('uses fresh %s permissions even with a Repeatable Read connection default', async kind => {
 await race(kind, { role: 'TECHNICIAN' }, { repeatableDefault: true });
}, 15000);
it.each(['RECEIPT', 'INTAKE'])('denies a queued %s receipt replay after downgrade', async kind => {
 await race(kind, { role: 'TECHNICIAN' }, { replay: true });
}, 15000);
it.each(['RECEIPT', 'INTAKE'])('rechecks %s permission before a missing private reference', async kind => {
 await race(kind, { role: 'TECHNICIAN' }, { missingReference: true });
}, 15000);
it.each(['RECEIPT', 'INTAKE'])('still permits a queued %s when the administrator grant remains valid', async kind => {
 await race(kind, { role: 'ADMINISTRATOR' }, { allowed: true });
}, 15000);
