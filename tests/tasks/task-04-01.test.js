import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { crmHarness } from '../integration/crm.js';
import { testClient } from '../integration/database.js';
let h, customer, device;
const payload = (extra = {}) => ({ requestId: randomUUID(), customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic failure', ...extra });
beforeAll(async () => {
 h = await crmHarness();
 customer = (await h.call(h.actor, 'post', '/customers', { name: 'Synthetic Intake', phone: '+442012345678' })).body.data;
 device = (await h.call(h.actor, 'post', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Test' })).body.data;
});
afterAll(async () => { await h?.close(); });
it('persists intake and returns the same order for an identical retry', async () => {
 const input = payload({ priority: 'URGENT', preliminaryPriceMinor: 12500 });
 const first = await h.call(h.actor, 'post', '/repairs', input);
 expect(first.status).toBe(201);
 expect(first.body.data.number).toMatch(/^UST-\d{4}-\d{6}$/);
 expect(first.body.data.status).toBe('ACCEPTED');
 expect(first.body.data.preliminaryPriceMinor).toBe(12500);
 expect((await h.call(h.actor, 'post', '/repairs', input)).body.data.id).toBe(first.body.data.id);
 expect((await h.call(h.actor, 'post', '/repairs', { ...input, priority: 'LOW' })).status).toBe(409);
 const db = testClient();
 try { expect((await h.call(h.actor, 'get', '/repairs/' + first.body.data.id, undefined, h.restart(db))).body.data.number).toBe(first.body.data.number); } finally { await db.$disconnect(); }
});
it('allocates unique numbers across independent concurrent connections and deduplicates concurrent retries', async () => {
 const db = testClient();
 try {
  const input = payload();
  const results = await Promise.all([h.call(h.actor, 'post', '/repairs', input), h.call(h.actor, 'post', '/repairs', input, h.restart(db)), ...Array.from({ length: 5 }, () => h.call(h.actor, 'post', '/repairs', payload(), h.restart(db)))]);
  expect(results.map(r => r.status)).toEqual(Array(7).fill(201));
  expect(results[0].body.data.id).toBe(results[1].body.data.id);
  expect(new Set(results.map(r => r.body.data.number)).size).toBe(6);
 } finally { await db.$disconnect(); }
});
it('rejects tenant IDOR, mismatched customer/device, malformed input and advances', async () => {
 const order = (await h.call(h.actor, 'post', '/repairs', payload())).body.data;
 expect((await h.call(h.foreign, 'get', '/repairs/' + order.id)).status).toBe(404);
 expect((await h.call(h.foreign, 'post', '/repairs', payload())).status).toBe(404);
 expect((await h.call(null, 'get', '/repairs')).status).toBe(401);
 for (const extra of [{ advance: 100 }, { organizationId: h.foreign.organization.id }, { priority: 'INVALID' }, { reportedIssue: '' }, { preliminaryPriceMinor: 0.5 }]) expect((await h.call(h.actor, 'post', '/repairs', payload(extra))).status).toBe(400);
 const other = (await h.call(h.actor, 'post', '/customers', { name: 'Synthetic Other', phone: '+442012345679' })).body.data;
 expect((await h.call(h.actor, 'post', '/repairs', payload({ customerId: other.id }))).status).toBe(404);
 expect((await h.call(h.foreign, 'get', '/repairs')).body.data.items).toEqual([]);
});
it('checks assignment role and live RBAC, rolls back exhausted allocation', async () => {
 expect((await h.call(h.actor, 'post', '/repairs', payload({ assignedMemberId: h.foreign.membership.id }))).status).toBe(404);
 expect((await h.call(h.actor, 'post', '/repairs', payload({ assignedMemberId: h.actor.membership.id }))).status).toBe(404);
 const member = await h.prisma.organizationMember.create({ data: { userId: h.foreign.user.id, organizationId: h.actor.organization.id, role: 'TECHNICIAN' } });
 expect((await h.call(h.actor, 'post', '/repairs', payload({ assignedMemberId: member.id }))).body.data.assignedMemberId).toBe(member.id);
 await h.prisma.organizationMember.update({ where: { id: member.id }, data: { active: false } });
 expect((await h.call(h.actor, 'post', '/repairs', payload({ assignedMemberId: member.id }))).status).toBe(404);
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'TECHNICIAN' } });
 expect((await h.call(h.actor, 'post', '/repairs', payload())).status).toBe(403);
 expect((await h.call(h.actor, 'get', '/repairs')).status).toBe(403);
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'OWNER' } });
 const year = new Date().getUTCFullYear(), organizationId = h.actor.organization.id;
 await h.prisma.repairCounter.update({ where: { organizationId_year: { organizationId, year } }, data: { value: 999999 } });
 const count = await h.prisma.repairOrder.count({ where: { organizationId } });
 expect((await h.call(h.actor, 'post', '/repairs', payload())).status).toBe(409);
 expect((await h.prisma.repairCounter.findUnique({ where: { organizationId_year: { organizationId, year } } })).value).toBe(999999);
 expect(await h.prisma.repairOrder.count({ where: { organizationId } })).toBe(count);
});
