import { beforeAll, afterAll, it, expect } from 'vitest';
import { crmHarness } from '../integration/crm.js';
import { testClient } from '../integration/database.js';
import { crmCardOptions, crmListOptions } from '../../apps/mobile/src/crm/model.js';
import { randomUUID } from 'node:crypto';
let h, customer, device;
beforeAll(async () => {
 h = await crmHarness();
 customer = (await h.call(h.actor, 'post', '/customers', { name: 'Synthetic History', phone: '+442012345678' })).body.data;
 device = (await h.call(h.actor, 'post', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'History' })).body.data;
});
afterAll(async () => { await h?.close(); });
it('returns an honest empty history for both existing resources', async () => {
 for (const [resource, item] of [['customers', customer], ['devices', device]]) {
  const r = await h.call(h.actor, 'get', `/${resource}/${item.id}/history`);
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ data: { items: [] } });
 }
});
it('denies foreign, unauthenticated, malformed and missing resource history', async () => {
 for (const [resource, item] of [['customers', customer], ['devices', device]]) {
  expect((await h.call(h.foreign, 'get', `/${resource}/${item.id}/history`)).status).toBe(404);
  expect((await h.call(null, 'get', `/${resource}/${item.id}/history`)).status).toBe(401);
  expect((await h.call(h.actor, 'get', `/${resource}/bad/history`)).status).toBe(400);
  expect((await h.call(h.actor, 'get', `/${resource}/${randomUUID()}/history`)).status).toBe(404);
 }
});
it('uses live RBAC and preserves archived history across a fresh API/client', async () => {
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'TECHNICIAN' } });
 expect((await h.call(h.actor, 'get', `/customers/${customer.id}/history`)).status).toBe(403);
 expect((await h.call(h.actor, 'get', `/devices/${device.id}/history`)).status).toBe(403);
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'ADMINISTRATOR' } });
 await h.call(h.actor, 'delete', `/customers/${customer.id}`);
 await h.call(h.actor, 'delete', `/devices/${device.id}`);
 const db = testClient();
 try {
  for (const [resource, item] of [['customers', customer], ['devices', device]]) {
   const response = await h.call(h.actor, 'get', `/${resource}/${item.id}/history`, undefined, h.restart(db));
   expect(response.status).toBe(200);
   expect(response.body.data.items).toEqual([]);
  }
 } finally { await db.$disconnect(); }
});
it('separates tenant/card cache identities and links devices to the selected customer', () => {
 const a = crmCardOptions(h.actor.organization.id, 'customers', customer.id);
 expect(a.url).toBe(`/api/v1/customers/${customer.id}/history`);
 expect(a.queryKey).not.toEqual(crmCardOptions(h.foreign.organization.id, 'customers', customer.id).queryKey);
 expect(a.queryKey).not.toEqual(crmCardOptions(h.actor.organization.id, 'devices', device.id).queryKey);
 expect(new URL(crmListOptions(h.actor.organization.id, 'devices', { customerId: customer.id }).url, 'http://localhost').searchParams.get('customerId')).toBe(customer.id);
});
