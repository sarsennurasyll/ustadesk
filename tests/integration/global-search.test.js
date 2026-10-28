import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { isolatedTestUrl } from './test-schema-url.js';
import { prepareTestSchema } from './prepare-test-schema.js';
import { repairHarness } from './repair-workplace.js';
let h, assigned, other;
const search = (actor, q, suffix = '') => h.call(actor, 'get', '/search?q=' + encodeURIComponent(q) + suffix);
beforeAll(async () => {
 const url = isolatedTestUrl(process.env.TEST_DATABASE_URL); await prepareTestSchema(url); vi.stubEnv('TEST_DATABASE_URL', url);
 h = await repairHarness();
 await h.prisma.customer.update({ where: { id: h.customer.id }, data: { name: 'Ұста Синтетикалық', phone: '+12025550142', notes: 'PRIVATE-CUSTOMER-NOTE' } });
 await h.prisma.device.update({ where: { id: h.device.id }, data: { manufacturer: 'Synthetic', model: 'Жөндеу Phone', serialNumber: '490154203237518' } });
 assigned = (await h.create({ assignedMemberId: h.member.id, reportedIssue: 'Synthetic needle' })).body.data;
 other = (await h.create({ reportedIssue: 'Synthetic needle' })).body.data;
 await h.prisma.repairOrder.update({ where: { id: assigned.id }, data: { number: 'UST-2026-000142' } });
 await h.prisma.repairOrder.update({ where: { id: other.id }, data: { number: 'UST-2026-000143', status: 'DELIVERED', acceptedAt: new Date(Date.now() + 100000) } });
}, 120000);
afterAll(async () => { await h?.close(); vi.unstubAllEnvs(); });
it('finds persisted repairs by the last four phone digits and either form of order number', async () => {
 for (const q of ['0142', '+1 (202) 555-0142', 'UST-2026-000142', '142']) {
  const result = await search(h.actor, q); expect(result.status).toBe(200);
  expect(result.body.data.repairs.map(row => row.id)).toContain(assigned.id);
 }
});
it('joins customer names, device models and serial numbers with literal multilingual matching', async () => {
 for (const q of ['ұста', 'Жөндеу', '490154203237518', 'Synthetic needle']) {
  const result = await search(h.actor, q); expect(result.status).toBe(200);
  expect(result.body.data.repairs.map(row => row.id)).toContain(assigned.id);
 }
 const result = await search(h.actor, 'Жөндеу');
 expect(result.body.data.devices.map(row => row.id)).toContain(h.device.id);
 const customer = await search(h.actor, 'Ұста'); expect(customer.body.data.customers[0].id).toBe(h.customer.id);
 expect(JSON.stringify(customer.body)).not.toContain('PRIVATE-CUSTOMER-NOTE');
});
it('applies role and tenant policy before returning results and masks the technician phone server-side', async () => {
 const result = await search(h.technician, '0142'); expect(result.status).toBe(200);
 expect(result.body.data.repairs.map(row => row.id)).toEqual([assigned.id]);
 expect(result.body.data.customers).toEqual([]); expect(result.body.data.devices).toEqual([]);
 expect(result.body.data.repairs[0].customer.phone).toBe('••••0142');
 expect(JSON.stringify(result.body)).not.toContain('+12025550142');
 expect((await search(h.foreign, '0142')).body.data).toEqual({ repairs: [], customers: [], devices: [] });
 expect((await search(null, '0142')).status).toBe(401);
 expect((await search(h.actor, '0142', '&organizationId=' + h.foreign.organization.id)).status).toBe(400);
});
it('ranks active before closed orders and bounds every group without changing persistent records', async () => {
 const result = await search(h.actor, '0142', '&limit=1'); expect(result.status).toBe(200);
 expect(result.body.data.repairs.map(row => row.id)).toEqual([assigned.id]);
 expect(result.body.data.customers).toHaveLength(1); expect(result.body.data.devices.length).toBeLessThanOrEqual(1);
 expect((await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('DELIVERED');
 const all = await search(h.actor, '0142'); expect(all.body.data.repairs.map(row => row.id)).toEqual([assigned.id, other.id]);
 expect(all.headers['cache-control']).toBe('no-store');
});
it('rejects unbounded input and treats SQL wildcards and metacharacters as literal data', async () => {
 for (const q of ['', ' ', 'a', 'Ұ', 'x'.repeat(201)]) expect((await search(h.actor, q)).status).toBe(400);
 for (const suffix of ['&limit=0', '&limit=11', '&limit=1.5', '&q=other']) expect((await search(h.actor, '0142', suffix)).status).toBe(400);
 for (const q of ['%%', '__', "' OR 1=1 --", '\\%']) {
  const result = await search(h.actor, q); expect(result.status).toBe(200);
  expect(result.body.data).toEqual({ repairs: [], customers: [], devices: [] });
 }
});
it('allows current administrators and denies a revoked session without leaking a cached scope', async () => {
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'ADMINISTRATOR' } });
 try { expect((await search(h.technician, '0142')).body.data.customers).toHaveLength(1); }
 finally { await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'TECHNICIAN' } }); }
 const login = (await h.call(null, 'post', '/auth/login', { email: h.actor.user.email, password: 'placeholder-crm-password' })).body.data;
 expect((await h.call(login, 'post', '/auth/logout')).status).toBe(200);
 expect((await search(login, '0142')).status).toBe(401);
});
it('keeps archived CRM history searchable and never includes foreign relations or secret fields', async () => {
 await h.prisma.customer.update({ where: { id: h.customer.id }, data: { archivedAt: new Date() } });
 const result = await search(h.actor, '0142'); expect(result.status).toBe(200);
 expect(result.body.data.repairs.map(row => row.id)).toContain(assigned.id);
 expect(result.body.data.customers[0].archivedAt).toBeTruthy();
 expect(Object.keys(result.body.data.repairs[0]).sort()).toEqual(['acceptedAt', 'customer', 'device', 'id', 'number', 'priority', 'status'].sort());
 expect(JSON.stringify(result.body)).not.toMatch(/token|password|notes|fingerprint|requestId|accessories/);
});
it('keeps response limits independent across groups and resolves short numeric ambiguity', async () => {
 const customerId = randomUUID();
 await h.prisma.customer.create({ data: { id: customerId, organizationId: h.actor.organization.id, name: 'Synthetic numeric', phone: '+12025551234' } });
 await h.prisma.repairOrder.update({ where: { id: other.id }, data: { number: 'UST-2026-001234' } });
 const result = await search(h.actor, '1234'); expect(result.status).toBe(200);
 expect(result.body.data.repairs.map(row => row.id)).toContain(other.id);
 expect(result.body.data.customers.map(row => row.id)).toContain(customerId);
 expect(result.body.data.repairs.length).toBeLessThanOrEqual(10);
});
it('resolves a real staff document QR to its repair without expanding document permissions', async () => {
 const created = await h.call(h.actor, 'post', '/documents', { repairOrderId: assigned.id, type: 'INTAKE', locale: 'ru' });
 expect(created.status).toBe(201);
 const path = '/documents/' + created.body.data.id;
 const located = await h.call(h.actor, 'get', path); expect(located.status).toBe(200);
 expect(located.body.data.repairOrderId).toBe(assigned.id);
 expect(Object.keys(located.body.data).sort()).toEqual(['id', 'type', 'locale', 'createdAt', 'repairOrderId'].sort());
 expect((await h.call(h.foreign, 'get', path)).status).toBe(404);
 expect((await h.call(h.technician, 'get', path)).status).toBe(403);
 expect((await h.call(null, 'get', path)).status).toBe(401);
});
