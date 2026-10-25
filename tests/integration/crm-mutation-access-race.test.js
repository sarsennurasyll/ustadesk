import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';

let h, url, passwordHash;
const clients = new Set();
const kinds = ['CUSTOMER_CREATE', 'CUSTOMER_UPDATE', 'CUSTOMER_ARCHIVE', 'DEVICE_CREATE', 'DEVICE_UPDATE', 'DEVICE_ARCHIVE'];
const gate = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
beforeAll(async () => {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema); url.searchParams.set('connection_limit', '1');
 passwordHash = (await h.prisma.user.findUniqueOrThrow({ where: { id: h.foreign.user.id } })).passwordHash;
});
afterAll(async () => { await Promise.all([...clients].map(db => db.$disconnect())); await h?.close(); });
async function client(snapshot = false) {
 const errors = [];
 const db = new PrismaClient({ datasources: { db: { url: url.href } } }).$extends({ query: {
  async $allOperations({ operation, args, query }) {
   try { return await query(args); }
   catch (error) { errors.push({ query: operation, code: error.code, databaseCode: error.meta?.code ?? null }); throw error; }
  },
 } }); clients.add(db);
 const name = 'crm-race-' + randomUUID(); await db.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
 if (snapshot) await db.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
 return { db, name, errors };
}
async function close(...rows) { await Promise.all(rows.filter(Boolean).map(async row => { await row.db.$disconnect(); clients.delete(row.db); })); }
async function admin() {
 const user = await h.prisma.user.create({ data: { name: 'Synthetic CRM race actor', email: 'crm-race-' + randomUUID() + '@example.test', passwordHash } });
 await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: user.id, role: 'ADMINISTRATOR' } });
 const result = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' }); expect(result.status).toBe(200); return result.body.data;
}
async function customer() {
 const result = await h.call(h.actor, 'post', '/customers', { name: 'Synthetic CRM base ' + randomUUID(), phone: '+12025550196', email: 'customer-' + randomUUID() + '@example.test' });
 expect(result.status).toBe(201); return result.body.data;
}
async function device(parent) {
 const result = await h.call(h.actor, 'post', '/devices', { customerId: parent.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Synthetic base', serialNumber: randomUUID() });
 expect(result.status).toBe(201); return result.body.data;
}
async function repair(parent, item, db) {
 return h.call(h.actor, 'post', '/repairs', { requestId: randomUUID(), customerId: parent.id, deviceId: item.id, reportedIssue: 'Synthetic CRM relationship' }, db ? h.restart(db) : undefined);
}
async function fixture(kind) {
 const isCustomer = kind.startsWith('CUSTOMER'), creating = kind.endsWith('CREATE'), archive = kind.endsWith('ARCHIVE');
 const parent = await customer(), item = await device(parent);
 if (archive) expect((await repair(parent, item)).status).toBe(201);
 const marker = randomUUID();
 const input = isCustomer
  ? creating ? { name: 'Synthetic pending customer', phone: '+12025550196', email: 'pending-' + marker + '@example.test' } : { name: 'Synthetic changed customer', notes: 'Synthetic changed note' }
  : creating ? { customerId: parent.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Synthetic pending device', serialNumber: marker }
   : { customerId: (await customer()).id, model: 'Synthetic changed model' };
 return { kind, isCustomer, creating, archive, parent, item, input: archive ? undefined : input,
  method: creating ? 'post' : archive ? 'delete' : 'patch',
  path: '/' + (isCustomer ? 'customers' : 'devices') + (creating ? '' : '/' + (isCustomer ? parent.id : item.id)) };
}
const send = (actor, f, db) => h.call(actor, f.method, f.path, f.input, db ? h.restart(db) : undefined);
async function state(f) {
 if (f.isCustomer) {
  const row = await h.prisma.customer.findFirst({ where: f.creating ? { organizationId: h.actor.organization.id, email: f.input.email } : { id: f.parent.id } });
  return { row: row ? { name: row.name, email: row.email, notes: row.notes, archivedAt: row.archivedAt?.toISOString() ?? null } : null,
   linkedDeviceCustomer: (await h.prisma.device.findUniqueOrThrow({ where: { id: f.item.id } })).customerId,
   repairs: await h.prisma.repairOrder.count({ where: { customerId: f.parent.id } }) };
 }
 const row = await h.prisma.device.findFirst({ where: f.creating ? { organizationId: h.actor.organization.id, serialNumber: f.input.serialNumber } : { id: f.item.id } });
 return { row: row ? { customerId: row.customerId, model: row.model, archivedAt: row.archivedAt?.toISOString() ?? null } : null,
  customerArchived: (await h.prisma.customer.findUniqueOrThrow({ where: { id: f.parent.id } })).archivedAt !== null,
  repairs: await h.prisma.repairOrder.count({ where: { deviceId: f.item.id } }) };
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected this CRM writer to wait on its Organization lock');
}
async function race(kind, mode, { snapshot = false, replay = false, missing = false } = {}) {
 const actor = await admin(), f = await fixture(kind);
 if (replay) expect((await send(actor, f)).status).toBe(200);
 if (missing) {
  if (f.creating) f.input.customerId = randomUUID();
  else f.path = '/' + (f.isCustomer ? 'customers' : 'devices') + '/' + randomUUID();
 }
 const before = await state(f), owner = await client(), writer = await client(snapshot), entered = gate(), resume = gate(); let update, pending;
 const memberChange = mode !== 'logout';
 const ownerDb = owner.db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const row = await query(args);
  if ((memberChange && model === 'OrganizationMember' && operation === 'update' && args.where.id === actor.membership.id) || (!memberChange && model === 'OrganizationSettings' && operation === 'update' && args.where.organizationId === h.actor.organization.id)) { entered.release(); await resume.promise; }
  return row;
 } } });
 try {
  update = (memberChange
   ? h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${actor.membership.id}`, mode === 'inactive' ? { active: false } : { role: 'TECHNICIAN' }, h.restart(ownerDb))
   : h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty', notificationPush: false }, h.restart(ownerDb))).then(result => result);
  await Promise.race([entered.promise, update.then(result => { throw new Error('Owner mutation ended before CRM barrier: ' + result.status); })]);
  pending = send(actor, f, writer.db).then(result => result); await blocked(writer.name);
  if (mode === 'logout') expect((await h.call(actor, 'post', '/auth/logout', {})).status).toBe(200);
  resume.release(); expect((await update).status).toBe(200);
  const response = await pending;
  expect({ status: response.status, state: await state(f), errors: writer.errors }).toEqual({ status: mode === 'downgrade' ? 403 : 401, state: before, errors: [] });
  expect(response.body.error.code).toBe(mode === 'downgrade' ? 'FORBIDDEN' : 'UNAUTHORIZED');
 } finally { resume.release(); await Promise.allSettled([update, pending].filter(Boolean)); await close(owner, writer); }
}

it.each(kinds)('denies queued %s after administrator downgrade', async kind => { await race(kind, 'downgrade'); }, 15000);
it.each(kinds)('denies queued %s after logout', async kind => { await race(kind, 'logout'); }, 15000);
it.each(kinds)('denies queued %s after membership deactivation', async kind => { await race(kind, 'inactive'); }, 15000);
it.each(kinds)('rechecks %s despite a snapshot connection default', async kind => { await race(kind, 'downgrade', { snapshot: true }); }, 15000);
it.each(['CUSTOMER_ARCHIVE', 'DEVICE_ARCHIVE'])('denies revoked %s replay before returning an archived record', async kind => { await race(kind, 'downgrade', { replay: true }); }, 15000);
it.each(['CUSTOMER_UPDATE', 'CUSTOMER_ARCHIVE', 'DEVICE_CREATE', 'DEVICE_UPDATE', 'DEVICE_ARCHIVE'])('rechecks %s access before a missing private reference', async kind => { await race(kind, 'downgrade', { missing: true }); }, 15000);
it.each(kinds)('preserves authorized %s with one connection and linked history', async kind => {
 const actor = await admin(), f = await fixture(kind), db = await client();
 try {
  const before = await state(f), response = await send(actor, f, db.db);
  expect({ status: response.status, errors: db.errors }).toEqual({ status: f.creating ? 201 : 200, errors: [] });
  const after = await state(f); expect(after).not.toEqual(before); expect(after.repairs).toBe(before.repairs);
  if (f.archive) {
   expect(after.row.archivedAt).not.toBeNull();
   expect((await send(actor, f, db.db)).body.data.archivedAt).toBe(response.body.data.archivedAt);
   expect(await state(f)).toEqual(after);
   if (f.isCustomer) expect(after.linkedDeviceCustomer).toBe(f.parent.id);
   else expect(after.customerArchived).toBe(false);
  }
 } finally { await close(db); }
}, 15000);

it('rejects reassignment of a device with repair history as a domain conflict without changing either customer', async () => {
 const parent = await customer(), target = await customer(), item = await device(parent), db = await client();
 try {
  const created = await repair(parent, item); expect(created.status).toBe(201);
  const result = await h.call(h.actor, 'patch', '/devices/' + item.id, { customerId: target.id, model: 'Synthetic invalid transfer' }, h.restart(db.db));
  expect({ status: result.status, errors: db.errors }).toEqual({ status: 409, errors: [] });
  expect(result.body.error.code).toBe('DEVICE_HAS_REPAIRS');
  expect(await h.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ customerId: parent.id, model: item.model });
  expect((await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: created.body.data.id } })).customerId).toBe(parent.id);
 } finally { await close(db); }
});
it('allows ordinary metadata updates with the same customer even when repair history exists', async () => {
 const parent = await customer(), item = await device(parent); expect((await repair(parent, item)).status).toBe(201);
 const result = await h.call(h.actor, 'patch', '/devices/' + item.id, { customerId: parent.id, model: 'Synthetic metadata correction' });
 expect(result.status).toBe(200); expect(result.body.data.customerId).toBe(parent.id); expect(result.body.data.model).toBe('Synthetic metadata correction');
 expect(await h.prisma.repairOrder.count({ where: { deviceId: item.id, customerId: parent.id } })).toBe(1);
});
it('serializes a device transfer behind committed repair intake without a foreign-key error', async () => {
 const parent = await customer(), target = await customer(), item = await device(parent), creator = await client(), writer = await client();
 const entered = gate(), resume = gate(); let intake, pending;
 const db = creator.db.$extends({ query: { repairOrder: { async create({ args, query }) { const row = await query(args); if (args.data.deviceId === item.id) { entered.release(); await resume.promise; } return row; } } } });
 try {
  intake = repair(parent, item, db).then(result => result);
  await Promise.race([entered.promise, intake.then(() => { throw new Error('Intake ended before its barrier'); })]);
  pending = h.call(h.actor, 'patch', '/devices/' + item.id, { customerId: target.id }, h.restart(writer.db)).then(result => result); await blocked(writer.name);
  resume.release(); expect((await intake).status).toBe(201);
  const result = await pending; expect({ status: result.status, errors: writer.errors }).toEqual({ status: 409, errors: [] });
  expect(result.body.error.code).toBe('DEVICE_HAS_REPAIRS'); expect((await h.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).customerId).toBe(parent.id);
  expect(await h.prisma.repairOrder.count({ where: { deviceId: item.id, customerId: parent.id } })).toBe(1);
 } finally { resume.release(); await Promise.allSettled([intake, pending].filter(Boolean)); await close(creator, writer); }
}, 15000);
it('keeps a completed pre-history transfer and rejects waiting intake for the former customer', async () => {
 const parent = await customer(), target = await customer(), item = await device(parent), writer = await client(), creator = await client();
 const entered = gate(), resume = gate(); let transfer, pending;
 const db = writer.db.$extends({ query: { device: { async update({ args, query }) { const row = await query(args); if (args.where.id_organizationId?.id === item.id) { entered.release(); await resume.promise; } return row; } } } });
 try {
  transfer = h.call(h.actor, 'patch', '/devices/' + item.id, { customerId: target.id }, h.restart(db)).then(result => result);
  await Promise.race([entered.promise, transfer.then(() => { throw new Error('Transfer ended before its barrier'); })]);
  pending = repair(parent, item, creator.db).then(result => result); await blocked(creator.name);
  resume.release(); expect((await transfer).status).toBe(200);
  const result = await pending; expect(result.status).toBe(404); expect(creator.errors).toEqual([]);
  expect((await h.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).customerId).toBe(target.id);
  expect(await h.prisma.repairOrder.count({ where: { deviceId: item.id } })).toBe(0);
 } finally { resume.release(); await Promise.allSettled([transfer, pending].filter(Boolean)); await close(writer, creator); }
}, 15000);
