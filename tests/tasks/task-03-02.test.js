import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { testClient } from '../integration/database.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
const prisma = testClient();
const app = createApp({ prisma, logger: createLogger('silent') });
function call(actor, method, path, body, target = app) {
 const req = request(target)[method]('/api/v1' + path);
 if (actor) req.auth(actor.accessToken, { type: 'bearer' });
 return body === undefined ? req : req.send(body);
}
async function setup() {
 const r = await call(null, 'post', '/auth/register', { name: 'Synthetic Device', organizationName: 'Synthetic Workshop', email: 'device-' + randomUUID() + '@example.test', password: 'placeholder-device-password' });
 expect(r.status).toBe(201);
 const actor = r.body.data;
 const c = await call(actor, 'post', '/customers', { name: 'Synthetic Customer', phone: '+442012345678' });
 expect(c.status).toBe(201);
 return { actor, customer: c.body.data, input: { customerId: c.body.data.id, type: 'SMARTPHONE', manufacturer: 'Synthetic', model: 'Alpha', serialNumber: randomUUID() } };
}
afterAll(() => prisma.$disconnect());
describe('03-02 real device API and PostgreSQL', () => {
 it('creates, updates, searches and paginates devices with customer filtering', async () => {
  const { actor, customer, input } = await setup();
  const first = await call(actor, 'post', '/devices', input);
  expect(first.status).toBe(201);
  expect(first.body.data).toMatchObject(input);
  const second = await call(actor, 'post', '/devices', { ...input, model: 'Beta' });
  expect(second.body.data.id).not.toBe(first.body.data.id);
  const updated = await call(actor, 'patch', '/devices/' + first.body.data.id, { model: 'Gamma', serialNumber: null });
  expect(updated.body.data).toMatchObject({ model: 'Gamma', serialNumber: null });
  const page = await call(actor, 'get', '/devices?customerId=' + customer.id + '&pageSize=1&page=2');
  expect(page.body.data.items[0].model).toBe('Gamma');
  expect(page.body.data.pagination).toEqual({ page: 2, pageSize: 1, total: 2 });
  expect((await call(actor, 'get', '/devices?search=gAm')).body.data.items[0].id).toBe(first.body.data.id);
  const next = await call(actor, 'post', '/customers', { name: 'Synthetic Next', phone: '+442012345679' });
  expect((await call(actor, 'patch', '/devices/' + first.body.data.id, { customerId: next.body.data.id })).body.data.customerId).toBe(next.body.data.id);
  expect((await call(actor, 'get', '/devices?customerId=' + customer.id)).body.data.pagination.total).toBe(1);
  await expect(prisma.customer.delete({ where: { id: next.body.data.id } })).rejects.toMatchObject({ code: 'P2003' });
 });
 it('blocks foreign associations and IDOR at API and composite foreign key', async () => {
  const a = await setup(); const b = await setup();
  const device = (await call(a.actor, 'post', '/devices', a.input)).body.data;
  for (const [method, body] of [['get'], ['patch', { model: 'Stolen' }], ['delete']]) expect((await call(b.actor, method, '/devices/' + device.id, body)).status).toBe(404);
  expect((await call(a.actor, 'post', '/devices', { ...a.input, customerId: b.customer.id })).status).toBe(404);
  expect((await call(a.actor, 'patch', '/devices/' + device.id, { customerId: b.customer.id })).status).toBe(404);
  expect((await call(b.actor, 'get', '/devices?customerId=' + a.customer.id)).body.data.items).toEqual([]);
  await expect(prisma.device.create({ data: { ...b.input, customerId: a.customer.id, organizationId: b.actor.organization.id } })).rejects.toMatchObject({ code: 'P2003' });
  expect((await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).customerId).toBe(a.customer.id);
 });
 it('preserves archived device and customer relation across app/client restart and retries', async () => {
  const { actor, customer, input } = await setup();
  const device = (await call(actor, 'post', '/devices', input)).body.data;
  await call(actor, 'delete', '/customers/' + customer.id);
  expect((await call(actor, 'post', '/devices', input)).status).toBe(409);
  const archived = await call(actor, 'delete', '/devices/' + device.id);
  expect(archived.status).toBe(200);
  expect((await call(actor, 'delete', '/devices/' + device.id)).body.data.archivedAt).toBe(archived.body.data.archivedAt);
  expect((await call(actor, 'patch', '/devices/' + device.id, { model: 'No' })).status).toBe(409);
  expect((await call(actor, 'get', '/devices')).body.data.items).toEqual([]);
  expect((await call(actor, 'get', '/devices?archived=true')).body.data.items[0].id).toBe(device.id);
  const second = testClient();
  try {
   const restarted = createApp({ prisma: second, logger: createLogger('silent') });
   expect((await call(actor, 'get', '/devices/' + device.id, undefined, restarted)).body.data).toEqual(archived.body.data);
   expect((await second.customer.findUniqueOrThrow({ where: { id: customer.id } })).archivedAt).not.toBeNull();
  } finally { await second.$disconnect(); }
 });
 it('enforces live roles, authentication and strict validation on every route', async () => {
  const { actor, input } = await setup();
  const device = (await call(actor, 'post', '/devices', input)).body.data;
  for (const role of ['ADMINISTRATOR', 'TECHNICIAN']) {
   await prisma.organizationMember.update({ where: { id: actor.membership.id }, data: { role } });
   for (const [method, path, body] of [['get', '/devices'], ['get', '/devices/' + device.id], ['post', '/devices', input], ['patch', '/devices/' + device.id, { model: 'Updated' }], ['delete', '/devices/' + device.id]]) expect((await call(actor, method, path, body)).status).toBe(role === 'TECHNICIAN' ? 403 : method === 'post' ? 201 : 200);
  }
  await prisma.organizationMember.update({ where: { id: actor.membership.id }, data: { role: 'OWNER' } });
  for (const body of [{ ...input, organizationId: randomUUID() }, { ...input, type: '' }, { ...input, customerId: 'bad' }, { ...input, unlockPassword: 'placeholder' }]) expect((await call(actor, 'post', '/devices', body)).status).toBe(400);
  expect((await call(actor, 'patch', '/devices/' + device.id, {})).status).toBe(400);
  for (const query of ['pageSize=101', 'page=0', 'customerId=bad', 'sortBy=serialNumber', 'archived=yes']) expect((await call(actor, 'get', '/devices?' + query)).status).toBe(400);
  expect((await call(actor, 'get', '/devices/bad')).status).toBe(400);
  expect((await call(null, 'get', '/devices')).status).toBe(401);
 });
});
