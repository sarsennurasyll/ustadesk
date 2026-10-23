import { beforeAll, afterAll, it, expect } from 'vitest';
import { crmHarness } from '../integration/crm.js';
import { testClient } from '../integration/database.js';
let h, customer, device;
beforeAll(async () => {
 h = await crmHarness();
 customer = (await h.call(h.actor, 'post', '/customers', { name: 'Synthetic Workflow', phone: '+442012345678' })).body.data;
 device = (await h.call(h.actor, 'post', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Test' })).body.data;
});
afterAll(async () => h?.close());
const create = async (extra = {}) => (await h.call(h.actor, 'post', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic workflow', ...extra })).body.data;
const transition = (id, status, extra = {}, actor = h.actor, app) => h.call(actor, 'post', `/repairs/${id}/transitions`, { status, ...extra }, app);
it('records complete workflow, actor, reason and owner audit; terminal states cannot reopen', async () => {
 const order = await create();
 for (const status of ['DIAGNOSIS', 'AWAITING_APPROVAL', 'AWAITING_PARTS', 'IN_REPAIR', 'QUALITY_CHECK', 'READY', 'DELIVERED']) expect((await transition(order.id, status)).status).toBe(200);
 expect((await transition(order.id, 'DIAGNOSIS', { reason: 'Reopen' })).status).toBe(409);
 const history = (await h.call(h.actor, 'get', `/repairs/${order.id}/journal`)).body.data.statusHistory;
 expect(history).toHaveLength(8);
 expect(history[0].fromStatus).toBeNull();
 expect(history[7]).toMatchObject({ fromStatus: 'READY', toStatus: 'DELIVERED', actorId: h.actor.membership.id });
 expect((await h.call(h.actor, 'get', `/repairs/${order.id}/audit`)).body.data.items).toHaveLength(8);
 for (const terminal of ['CANCELLED', 'DECLINED']) {
  const other = await create();
  await transition(other.id, 'DIAGNOSIS');
  expect((await transition(other.id, terminal)).status).toBe(200);
  expect((await transition(other.id, 'DIAGNOSIS', { reason: 'Retry' })).status).toBe(409);
 }
});
it('rejects skips and missing return reason without changing history; stores authorized returns', async () => {
 const order = await create();
 expect((await transition(order.id, 'READY')).status).toBe(409);
 await transition(order.id, 'DIAGNOSIS');
 expect((await transition(order.id, 'ACCEPTED')).body.error.code).toBe('REASON_REQUIRED');
 expect((await transition(order.id, 'ACCEPTED', { reason: '  ' })).status).toBe(400);
 expect((await transition(order.id, 'ACCEPTED', { reason: 'Intake correction', comment: 'Synthetic comment' })).status).toBe(200);
 const records = await h.prisma.repairStatusHistory.findMany({ where: { repairOrderId: order.id }, orderBy: { createdAt: 'asc' } });
 expect(records).toHaveLength(3);
 expect(records[2]).toMatchObject({ reason: 'Intake correction', comment: 'Synthetic comment', actorId: h.actor.membership.id });
 expect((await h.call(h.actor, 'patch', `/repairs/${order.id}/journal`, {})).status).toBe(404);
});
it('serializes competing independent connections and rejects stale retries atomically', async () => {
 const order = await create(), db = testClient();
 try {
  const results = await Promise.all([transition(order.id, 'DIAGNOSIS', { expectedStatus: 'ACCEPTED' }), transition(order.id, 'CANCELLED', { expectedStatus: 'ACCEPTED' }, h.actor, h.restart(db))]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await db.repairStatusHistory.count({ where: { repairOrderId: order.id } })).toBe(2);
  expect(await db.auditLog.count({ where: { repairOrderId: order.id } })).toBe(2);
  expect((await transition(order.id, 'DIAGNOSIS', { expectedStatus: 'ACCEPTED' })).body.error.code).toBe('STATUS_CONFLICT');
 } finally { await db.$disconnect(); }
});
it('separates public notes from private details, enforces tenant and assigned technician access', async () => {
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: h.foreign.user.id, role: 'TECHNICIAN' } });
 const switched = (await h.call(h.foreign, 'post', '/auth/switch-organization', { organizationId: h.actor.organization.id })).body.data;
 const order = await create({ assignedMemberId: member.id }), other = await create();
 const path = `/repairs/${order.id}`;
 expect((await h.call(switched, 'get', path)).status).toBe(200);
 expect((await transition(order.id, 'DIAGNOSIS', {}, switched)).status).toBe(200);
 expect((await transition(order.id, 'ACCEPTED', { reason: 'Return' }, switched)).status).toBe(403);
 expect((await h.call(switched, 'get', `/repairs/${other.id}/journal`)).status).toBe(404);
 expect((await h.call(switched, 'get', path + '/audit')).status).toBe(403);
 for (const visibility of ['PRIVATE', 'PUBLIC']) expect((await h.call(switched, 'post', path + '/works', { description: visibility + ' synthetic note', kind: 'NOTE', visibility })).status).toBe(201);
 const publicResult = (await h.call(h.actor, 'get', path + '/journal?visibility=PUBLIC')).body.data;
 expect(publicResult.items).toHaveLength(1);
 expect(Object.keys(publicResult.items[0]).sort()).toEqual(['createdAt', 'description', 'id', 'kind']);
 expect(JSON.stringify(publicResult)).not.toContain('PRIVATE');
 expect((await h.call(h.actor, 'get', path + '/journal')).body.data.works).toHaveLength(2);
 const foreign = (await h.call(null, 'post', '/auth/register', { name: 'Synthetic Foreign', organizationName: 'Synthetic Other', email: `foreign-${order.id}@example.test`, password: 'placeholder-workflow-password' })).body.data;
 expect(foreign?.accessToken).toBeTypeOf('string');
 for (const suffix of ['/journal', '/audit']) expect((await h.call(foreign, 'get', path + suffix)).status).toBe(404);
 expect((await transition(order.id, 'AWAITING_APPROVAL', {}, foreign)).status).toBe(404);
 expect((await h.call(foreign, 'post', path + '/works', { description: 'Foreign' })).status).toBe(404);
 expect((await h.call(null, 'get', path + '/journal')).status).toBe(401);
 expect((await h.call(h.actor, 'post', path + '/works', { description: 'Forgery', organizationId: foreign.organization.id })).status).toBe(400);
 expect((await transition(order.id, 'UNKNOWN')).status).toBe(400);
 expect((await h.call(h.actor, 'get', path + '/journal?pageSize=101')).status).toBe(400);
 const before = await h.prisma.repairWork.count({ where: { repairOrderId: order.id } });
 await expect(h.prisma.repairWork.create({ data: { organizationId: h.actor.organization.id, repairOrderId: order.id, actorId: foreign.membership.id, kind: 'NOTE', description: 'Foreign actor', visibility: 'PRIVATE' } })).rejects.toMatchObject({ code: 'P2003' });
 expect(await h.prisma.repairWork.count({ where: { repairOrderId: order.id } })).toBe(before);
 await h.prisma.organizationMember.update({ where: { id: member.id }, data: { active: false } });
 expect((await h.call(switched, 'post', path + '/works', { description: 'Inactive actor' })).status).toBe(401);
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'ADMINISTRATOR' } });
 expect((await transition(order.id, 'ACCEPTED', { reason: 'Admin correction' })).status).toBe(200);
 expect((await h.call(h.actor, 'get', path + '/audit')).status).toBe(403);
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'OWNER' } });
});
