import { randomUUID, randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { testClient } from '../integration/database.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
const suffix = String(randomInt(1000000, 9999997));
const digits = '701' + suffix;
const phone = '+' + '7' + digits;
const local = '8' + digits;
const prisma = testClient();
const app = createApp({ prisma, logger: createLogger('silent') });
const call = (actor, method, path, body, target = app) => {
 const req = request(target)[method]('/api/v1' + path);
 if (actor) req.auth(actor.accessToken, { type: 'bearer' });
 return body === undefined ? req : req.send(body);
};
async function owner() {
 const r = await call(null, 'post', '/auth/register', { name: 'Synthetic CRM', organizationName: 'Synthetic CRM', email: 'crm-' + randomUUID() + '@example.test', password: 'placeholder-crm-password' });
 expect(r.status).toBe(201);
 return r.body.data;
}
async function customer(actor, name = 'Synthetic Customer', phone = local) {
 const r = await call(actor, 'post', '/customers', { name, phone, notes: 'Internal synthetic note' });
 expect(r.status).toBe(201);
 return r.body.data;
}
afterAll(() => prisma.$disconnect());
describe('03-01 real customer API', () => {
 it('normalizes duplicates without merging, serializes concurrent writes and isolates warnings', async () => {
  const actor = await owner();
  const other = await owner();
  const first = await customer(actor);
  expect(first.phone).toBe(phone);
  expect(first.warnings).toEqual([]);
  const results = await Promise.all([customer(actor, 'Second', '+7 (' + digits.slice(0, 3) + ') ' + suffix), customer(actor, 'Third', '7' + digits)]);
  expect(results.map(r => r.warnings[0].count).sort()).toEqual([1, 2]);
  expect(new Set([first.id, ...results.map(r => r.id)]).size).toBe(3);
  expect((await customer(other)).warnings).toEqual([]);
  const updated = await call(actor, 'patch', '/customers/' + first.id, { phone: '+442012345678', email: 'SYNTHETIC@example.test', notes: null });
  expect(updated.body.data.warnings).toEqual([]);
  expect(updated.body.data.email).toBe('synthetic@example.test');
  expect((await prisma.customer.findUniqueOrThrow({ where: { id: first.id } })).notes).toBeNull();
 });
 it('blocks foreign reads, writes and archives without leaking data', async () => {
  const actor = await owner();
  const other = await owner();
  const item = await customer(other);
  for (const [method, body] of [['get'], ['patch', { name: 'Stolen' }], ['delete']]) {
   const r = await call(actor, method, '/customers/' + item.id, body);
   expect(r.status).toBe(404);
   expect(r.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found' } });
  }
  expect((await call(actor, 'get', '/customers')).body.data.pagination.total).toBe(0);
  expect((await prisma.customer.findUniqueOrThrow({ where: { id: item.id } })).archivedAt).toBeNull();
  expect((await call(null, 'get', '/customers')).status).toBe(401);
 });
 it('enforces live owner/admin/technician policy on every operation', async () => {
  const actor = await owner();
  const item = await customer(actor);
  for (const role of ['ADMINISTRATOR', 'TECHNICIAN', 'OWNER']) {
   await prisma.organizationMember.update({ where: { id: actor.membership.id }, data: { role } });
   for (const [method, path, body] of [['get', '/customers'], ['get', '/customers/' + item.id], ['post', '/customers', { name: 'Synthetic Role', phone: '+' + '7701' + String(Number(suffix) + 1) }], ['patch', '/customers/' + item.id, { name: 'Updated' }]]) {
    expect((await call(actor, method, path, body)).status).toBe(role === 'TECHNICIAN' ? 403 : method === 'post' ? 201 : 200);
   }
   if (role === 'TECHNICIAN') expect((await call(actor, 'delete', '/customers/' + item.id)).status).toBe(403);
  }
  await prisma.organizationMember.update({ where: { id: actor.membership.id }, data: { active: false } });
  expect((await call(actor, 'get', '/customers')).status).toBe(401);
 });
 it('searches with bounded stable pagination and archives idempotently while preserving persistence', async () => {
  const actor = await owner();
  const a = await customer(actor, 'Alpha');
  const b = await customer(actor, 'Beta', '+' + '7701' + String(Number(suffix) + 1));
  await customer(actor, 'Gamma', '+' + '7701' + String(Number(suffix) + 2));
  const page = await call(actor, 'get', '/customers?pageSize=1&page=2&sortBy=name&sortOrder=asc');
  expect(page.body.data.items.map(i => i.name)).toEqual(['Beta']);
  expect(page.body.data.pagination).toEqual({ page: 2, pageSize: 1, total: 3 });
  expect((await call(actor, 'get', '/customers?search=ALP')).body.data.items[0].id).toBe(a.id);
  expect((await call(actor, 'get', '/customers?search=' + encodeURIComponent('8701' + String(Number(suffix) + 1)))).body.data.items[0].id).toBe(b.id);
  expect((await call(actor, 'get', '/customers?sortOrder=desc')).body.data.items[0].name).toBe('Gamma');
  const archived = await call(actor, 'delete', '/customers/' + a.id);
  expect(archived.status).toBe(200);
  expect((await call(actor, 'delete', '/customers/' + a.id)).body.data.archivedAt).toBe(archived.body.data.archivedAt);
  expect((await call(actor, 'patch', '/customers/' + a.id, { name: 'No' })).status).toBe(409);
  expect((await call(actor, 'get', '/customers')).body.data.pagination.total).toBe(2);
  expect((await call(actor, 'get', '/customers?archived=true')).body.data.items[0].id).toBe(a.id);
  expect((await call(actor, 'get', '/customers?archived=all')).body.data.pagination.total).toBe(3);
  const second = testClient();
  try {
   const restarted = createApp({ prisma: second, logger: createLogger('silent') });
   const r = await call(actor, 'get', '/customers/' + a.id, undefined, restarted);
   expect(r.body.data.archivedAt).toBe(archived.body.data.archivedAt);
   expect(r.body.data).not.toHaveProperty('organizationId');
  } finally { await second.$disconnect(); }
 });
 it('rejects invalid and untrusted fields and enforces database ownership', async () => {
  const actor = await owner();
  const item = await customer(actor);
  for (const body of [{ name: '', phone: phone }, { name: 'Bad', phone: 'abc' }, { name: 'Bad', phone: phone, organizationId: randomUUID() }, { name: 'Bad', phone: phone, email: 'bad' }]) expect((await call(actor, 'post', '/customers', body)).status).toBe(400);
  for (const body of [{}, { archivedAt: new Date().toISOString() }, { organizationId: randomUUID() }]) expect((await call(actor, 'patch', '/customers/' + item.id, body)).status).toBe(400);
  for (const query of ['page=0', 'pageSize=101', 'sortBy=notes', 'archived=yes', 'organizationId=' + randomUUID()]) expect((await call(actor, 'get', '/customers?' + query)).status).toBe(400);
  expect((await call(actor, 'get', '/customers/invalid')).status).toBe(400);
  await expect(prisma.customer.create({ data: { organizationId: randomUUID(), name: 'Synthetic', phone: phone } })).rejects.toMatchObject({ code: 'P2003' });
 });
});
