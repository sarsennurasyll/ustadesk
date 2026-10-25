import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';
import { createPaymentService } from '../../services/api/src/modules/payments/service.js';

let h, url;
const clients = [];
const ledger = { PAYMENT: 'payment', REFUND: 'refund', DISCOUNT: 'repairDiscount' };
const routes = { PAYMENT: '/payments', REFUND: '/refunds', DISCOUNT: '/discounts' };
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
});
afterAll(async () => { await Promise.all(clients.map(db => db.$disconnect())); await h?.close(); });

async function client() {
 const db = new PrismaClient({ datasources: { db: { url: url.href } } }); clients.push(db);
 const name = 'financial-race-' + randomUUID();
 await db.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
 return { db, name };
}
async function admin() {
 const result = await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${h.member.id}`, { role: 'ADMINISTRATOR', active: true });
 expect(result.status).toBe(200);
 const login = await h.call(null, 'post', '/auth/login', { email: h.foreign.user.email, password: 'placeholder-crm-password' });
 expect(login.status).toBe(200);
 const switched = await h.call(login.body.data, 'post', '/auth/switch-organization', { organizationId: h.actor.organization.id });
 expect(switched.status).toBe(200);
 return switched.body.data;
}
const post = (actor, kind, input, key, db) => h.call(actor, 'post', routes[kind], input, db ? h.restart(db) : undefined).set('Idempotency-Key', key);
async function inputFor(kind) {
 const response = await h.create({ preliminaryPriceMinor: 1000 }); expect(response.status).toBe(201);
 const order = response.body.data;
 if (kind === 'REFUND') {
  const payment = await post(h.actor, 'PAYMENT', { repairOrderId: order.id, amountMinor: 100, method: 'CASH' }, randomUUID());
  expect(payment.status).toBe(201);
  return { order, input: { paymentId: payment.body.data.id, amountMinor: 10, reason: 'Synthetic refund race' } };
 }
 return { order, input: { repairOrderId: order.id, amountMinor: 10, ...(kind === 'PAYMENT' ? { method: 'CASH' } : { reason: 'Synthetic discount race' }) } };
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected the exact financial connection to wait on a real PostgreSQL lock');
}
async function persisted(kind, order, key) {
 return {
  ledgerRows: await h.prisma[ledger[kind]].count({ where: { organizationId: h.actor.organization.id, requestKey: key } }),
  auditRows: await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: kind + '_RECORDED' } }),
 };
}
async function organizationRace(kind, change, { logout = false, missingPayment = false, repeatableDefault = false } = {}) {
 const actor = await admin(), { order, input } = await inputFor(kind), key = randomUUID();
 if (missingPayment) input.paymentId = randomUUID();
 const owner = await client(), writer = await client(), entered = gate(), resume = gate();
 if (repeatableDefault) await writer.db.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
 const ownerDb = owner.db.$extends({ query: { organizationMember: { async update({ args, query }) {
  const row = await query(args);
  if (args.where.id === h.member.id) { entered.release(); await resume.promise; }
  return row;
 } } } });
 let update, payment;
 try {
  update = h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${h.member.id}`, change, h.restart(ownerDb)).then(result => result);
  await entered.promise; // Real owner HTTP transaction has changed the row and holds Organization.
  payment = post(actor, kind, input, key, writer.db).then(result => result);
  await blocked(writer.name); // Authentication finished; financial transaction is actually queued.
  if (logout) expect((await h.call(actor, 'post', '/auth/logout', {})).status).toBe(200);
  resume.release(); expect((await update).status).toBe(200);
  const response = await payment;
  expect({ status: response.status, ...await persisted(kind, order, key) }).toEqual({ status: change.active === false || logout ? 401 : 403, ledgerRows: 0, auditRows: 0 });
  expect(response.body.error.code).toBe(change.active === false || logout ? 'UNAUTHORIZED' : 'FORBIDDEN');
 } finally { resume.release(); await Promise.allSettled([update, payment].filter(Boolean)); }
}

it.each(['PAYMENT', 'REFUND', 'DISCOUNT'])('denies queued %s after the owner commits an administrator downgrade', async kind => {
 await organizationRace(kind, { role: 'TECHNICIAN' });
}, 15000);

it('denies a queued financial write after the owner deactivates membership and revokes sessions', async () => {
 await organizationRace('PAYMENT', { active: false });
}, 15000);

it('denies a queued financial write when logout commits before the organization lock is released', async () => {
 await organizationRace('PAYMENT', { role: 'ADMINISTRATOR' }, { logout: true });
}, 15000);

it('rechecks refund permissions before looking up even a missing linked payment', async () => {
 await organizationRace('REFUND', { role: 'TECHNICIAN' }, { missingPayment: true });
}, 15000);

it('uses fresh grants even when the financial connection defaults to Repeatable Read', async () => {
 await organizationRace('PAYMENT', { role: 'TECHNICIAN' }, { repeatableDefault: true });
}, 15000);

it.each(['RepeatableRead', 'Serializable'])('rejects composition inside %s rather than authorizing from a stale snapshot', async isolationLevel => {
 const { order, input } = await inputFor('PAYMENT'), key = randomUUID();
 await expect(h.prisma.$transaction(tx => createPaymentService(tx, process.env.JWT_ACCESS_SECRET).create('Bearer ' + h.actor.accessToken, 'PAYMENT', { ...input, reason: 'Synthetic isolation probe' }, key), { isolationLevel }))
  .rejects.toThrow('Payment writes require ReadCommitted transaction isolation');
 expect(await persisted('PAYMENT', order, key)).toEqual({ ledgerRows: 0, auditRows: 0 });
});

it('rechecks the session after waiting on the repair lock as well as the organization lock', async () => {
 const actor = await admin(), { order, input } = await inputFor('PAYMENT'), key = randomUUID();
 const locker = await client(), writer = await client(), entered = gate(), resume = gate();
 let lock, payment;
 try {
  lock = locker.db.$transaction(async tx => {
   await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${order.id}::uuid FOR UPDATE`;
   entered.release(); await resume.promise;
  });
  await entered.promise;
  payment = post(actor, 'PAYMENT', input, key, writer.db).then(result => result);
  await blocked(writer.name);
  expect((await h.call(actor, 'post', '/auth/logout', {})).status).toBe(200);
  resume.release(); await lock;
  const response = await payment;
  expect({ status: response.status, ...await persisted('PAYMENT', order, key) }).toEqual({ status: 401, ledgerRows: 0, auditRows: 0 });
  expect(response.body.error.code).toBe('UNAUTHORIZED');
 } finally { resume.release(); await Promise.allSettled([lock, payment].filter(Boolean)); }
}, 15000);

it('preserves committed receipts and requires current authorization even for an idempotent replay', async () => {
 const actor = await admin(), { order, input } = await inputFor('PAYMENT'), key = randomUUID();
 const first = await post(actor, 'PAYMENT', input, key); expect(first.status).toBe(201);
 expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${h.member.id}`, { role: 'TECHNICIAN' })).status).toBe(200);
 expect((await post(actor, 'PAYMENT', input, key)).status).toBe(403);
 expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${h.member.id}`, { role: 'ADMINISTRATOR' })).status).toBe(200);
 expect((await post(actor, 'PAYMENT', input, key)).body.data).toEqual(first.body.data);
 expect(await h.prisma.payment.count({ where: { repairOrderId: order.id } })).toBe(1);
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'PAYMENT_RECORDED' } })).toBe(1);
});
