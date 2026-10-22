import { beforeAll, afterAll, it, expect } from 'vitest';
import { crmHarness } from '../integration/crm.js';
import { testClient } from '../integration/database.js';
import { randomInt } from 'node:crypto';
const national = '701' + randomInt(1000000, 10000000);
let h, customer, device;
beforeAll(async () => {
 h = await crmHarness();
 customer = (await h.call(h.actor, 'post', '/customers', { name: 'Synthetic Alpha', phone: '8 (' + national.slice(0, 3) + ') ' + national.slice(3) })).body.data;
 device = (await h.call(h.actor, 'post', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Alpha' })).body.data;
});
afterAll(async () => { await h?.close(); });
it('normalizes a persisted customer phone and warns without merging', async () => {
 expect(customer.phone).toBe('+7' + national);
 const duplicate = await h.call(h.actor, 'post', '/customers', { name: 'Synthetic Beta', phone: '+7 ' + national });
 expect(duplicate.status).toBe(201);
 expect(duplicate.body.data.id).not.toBe(customer.id);
 expect(duplicate.body.data.warnings).toEqual([{ code: 'DUPLICATE_PHONE', count: 1 }]);
});
it('searches normalized phones and sorts stable paginated results', async () => {
 const r = await h.call(h.actor, 'get', '/customers?search=8' + national + '&sortBy=name&sortOrder=desc&pageSize=1&page=2');
 expect(r.status).toBe(200);
 expect(r.body.data.pagination).toEqual({ page: 2, pageSize: 1, total: 2 });
 expect(r.body.data.items[0].id).toBe(customer.id);
});
it('updates contact fields and rejects invalid and extra fields', async () => {
 expect((await h.call(h.actor, 'patch', `/customers/${customer.id}`, { email: 'synthetic@example.test' })).body.data.email).toBe('synthetic@example.test');
 expect((await h.call(h.actor, 'post', '/customers', { name: '', phone: 'bad' })).status).toBe(400);
 expect((await h.call(h.actor, 'patch', `/customers/${customer.id}`, { organizationId: h.foreign.organization.id })).status).toBe(400);
});
it('denies foreign customer read, update and archive', async () => {
 for (const [method, body] of [['get'], ['patch', { name: 'Stolen' }], ['delete']]) expect((await h.call(h.foreign, method, `/customers/${customer.id}`, body)).status).toBe(404);
});
it('denies foreign device read, update and archive', async () => {
 for (const [method, body] of [['get'], ['patch', { model: 'Stolen' }], ['delete']]) expect((await h.call(h.foreign, method, `/devices/${device.id}`, body)).status).toBe(404);
});
it('rejects cross-tenant device associations at HTTP and database boundaries', async () => {
 const input = { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Invalid' };
 expect((await h.call(h.foreign, 'post', '/devices', input)).status).toBe(404);
 await expect(h.prisma.device.create({ data: { ...input, organizationId: h.foreign.organization.id } })).rejects.toMatchObject({ code: 'P2003' });
});
it('updates, searches and filters actual devices by customer', async () => {
 expect((await h.call(h.actor, 'patch', `/devices/${device.id}`, { model: 'Gamma' })).body.data.model).toBe('Gamma');
 const r = await h.call(h.actor, 'get', `/devices?customerId=${customer.id}&search=gAm&pageSize=1`);
 expect(r.body.data.items[0].id).toBe(device.id);
 expect(r.body.data.pagination.total).toBe(1);
 expect((await h.call(h.actor, 'get', '/devices?pageSize=101')).status).toBe(400);
});
it('allows administrator and denies technician using the live membership', async () => {
 for (const role of ['ADMINISTRATOR', 'TECHNICIAN', 'OWNER']) {
  await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role } });
  for (const resource of ['customers', 'devices']) expect((await h.call(h.actor, 'get', `/${resource}`)).status).toBe(role === 'TECHNICIAN' ? 403 : 200);
 }
});
it('preserves archived relations and repeat archive timestamps', async () => {
 for (const [resource, item] of [['customers', customer], ['devices', device]]) {
  const r = await h.call(h.actor, 'delete', `/${resource}/${item.id}`);
  expect(r.body.data.archivedAt).not.toBeNull();
  expect((await h.call(h.actor, 'delete', `/${resource}/${item.id}`)).body.data.archivedAt).toBe(r.body.data.archivedAt);
  expect((await h.call(h.actor, 'patch', `/${resource}/${item.id}`, resource === 'customers' ? { name: 'No' } : { model: 'No' })).status).toBe(409);
 }
 expect((await h.call(h.actor, 'get', `/devices?customerId=${customer.id}&archived=true`)).body.data.items[0].id).toBe(device.id);
});
it('persists both archived cards, links and empty history across API/client restart', async () => {
 const db = testClient();
 try {
  const app = h.restart(db);
  for (const [resource, item] of [['customers', customer], ['devices', device]]) {
   const r = await h.call(h.actor, 'get', `/${resource}/${item.id}`, undefined, app);
   expect(r.body.data.archivedAt).not.toBeNull();
   expect(r.body.data.id).toBe(item.id);
   expect((await h.call(h.actor, 'get', `/${resource}/${item.id}/history`, undefined, app)).body.data.items).toEqual([]);
  }
  expect((await db.device.findUniqueOrThrow({ where: { id: device.id } })).customerId).toBe(customer.id);
 } finally { await db.$disconnect(); }
});
