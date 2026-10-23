import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
let h;
beforeAll(async () => { h = await repairHarness(); });
afterAll(async () => h?.close());
async function draft() {
 const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
 await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'DIAGNOSIS' });
 return { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic labor', quantity: 3, unitPriceMinor: 101 }, { type: 'PART', description: 'Synthetic part', quantity: 2, unitPriceMinor: 1099 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 86400000).toISOString(), requestId: randomUUID() };
}
it('calculates exact server totals and preserves previous versions across restart', async () => {
 const input = await draft();
 const first = await h.call(h.technician, 'post', '/estimates', input);
 expect(first.status).toBe(201);
 expect(first.body.data.totalMinor).toBe(2501);
 expect(first.body.data.items.map(row => row.totalMinor)).toEqual([303, 2198]);
 const revised = await h.call(h.actor, 'post', '/estimates', { ...input, requestId: randomUUID(), items: [{ ...input.items[0], quantity: 4 }] });
 expect(revised.body.data.version).toBe(2);
 expect(revised.body.data.totalMinor).toBe(404);
 const history = await h.call(h.actor, 'get', '/repairs/' + input.repairOrderId + '/estimates', undefined, h.restart(h.prisma));
 expect(history.body.data.items.map(row => row.version)).toEqual([2, 1]);
 expect(history.body.data.items[1]).toEqual(first.body.data);
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: input.repairOrderId, action: 'ESTIMATE_CREATED' } })).toBe(2);
});
it('rejects invalid quantities/prices, expiry and caller totals without writes', async () => {
 const input = await draft();
 for (const invalid of [{ quantity: 0 }, { quantity: -1 }, { quantity: 1.5 }, { unitPriceMinor: -1 }, { unitPriceMinor: 0.1 }, { unitPriceMinor: '100' }]) {
  expect((await h.call(h.actor, 'post', '/estimates', { ...input, items: [{ ...input.items[0], ...invalid }] })).status).toBe(400);
 }
 for (const extra of [{ expiresAt: 'bad' }, { expiresAt: '2020-01-01T00:00:00.000Z' }, { totalMinor: 1 }, { organizationId: h.foreign.organization.id }, { items: [] }]) {
  expect((await h.call(h.actor, 'post', '/estimates', { ...input, ...extra })).status).toBe(400);
 }
 expect(await h.prisma.estimate.count({ where: { repairOrderId: input.repairOrderId } })).toBe(0);
});
it('enforces tenant, live membership and assigned technician on history and creation', async () => {
 const input = await draft(), path = '/repairs/' + input.repairOrderId;
 expect((await h.call(h.foreign, 'post', '/estimates', input)).status).toBe(404);
 expect((await h.call(h.foreign, 'get', path + '/estimates')).status).toBe(404);
 expect((await h.call(null, 'post', '/estimates', input)).status).toBe(401);
 await h.call(h.actor, 'patch', path + '/assignment', { assignedMemberId: null });
 expect((await h.call(h.technician, 'post', '/estimates', input)).status).toBe(404);
 expect((await h.call(h.technician, 'get', path + '/estimates')).status).toBe(404);
 await h.call(h.actor, 'patch', path + '/assignment', { assignedMemberId: h.member.id });
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: false } });
 try {
  expect((await h.call(h.technician, 'post', '/estimates', input)).status).toBe(401);
  expect((await h.call(h.technician, 'get', path + '/estimates')).status).toBe(401);
 } finally {
  await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: true } });
 }
});
it('serializes concurrent retries and new versions; conflicts leave no partial rows', async () => {
 const input = await draft();
 const results = await Promise.all([h.call(h.actor, 'post', '/estimates', input), h.call(h.actor, 'post', '/estimates', input)]);
 expect(results.map(row => row.status)).toEqual([201, 201]);
 expect(results[0].body.data.id).toBe(results[1].body.data.id);
 expect((await h.call(h.actor, 'post', '/estimates', { ...input, risk: 'Changed' })).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
 const versions = await Promise.all([h.call(h.actor, 'post', '/estimates', { ...input, requestId: randomUUID() }), h.call(h.actor, 'post', '/estimates', { ...input, requestId: randomUUID() })]);
 expect(versions.map(row => row.body.data.version).sort()).toEqual([2, 3]);
 await h.call(h.actor, 'post', '/repairs/' + input.repairOrderId + '/transitions', { status: 'AWAITING_APPROVAL' });
 expect((await h.call(h.actor, 'post', '/estimates', input)).body.data.id).toBe(results[0].body.data.id);
 expect((await h.call(h.actor, 'post', '/estimates', { ...input, requestId: randomUUID() })).status).toBe(409);
 expect(await h.prisma.estimate.count({ where: { repairOrderId: input.repairOrderId } })).toBe(3);
 expect(await h.prisma.estimateItem.count({ where: { estimate: { repairOrderId: input.repairOrderId } } })).toBe(6);
});
it('database tenant constraint rolls back a parent version when its child references another tenant', async () => {
 const input = await draft();
 const saved = (await h.call(h.actor, 'post', '/estimates', input)).body.data;
 const original = await h.prisma.estimate.findUnique({ where: { id: saved.id } });
 const id = randomUUID();
 await expect(h.prisma.$transaction(async tx => {
  await tx.estimate.create({ data: { ...original, id, version: 2, requestId: randomUUID() } });
  await tx.estimateItem.create({ data: { estimateId: id, organizationId: h.foreign.organization.id, position: 0, type: 'PART', description: 'Synthetic', quantity: 1, unitPriceMinor: 1, totalMinor: 1 } });
 })).rejects.toMatchObject({ code: 'P2003' });
 expect(await h.prisma.estimate.findUnique({ where: { id } })).toBeNull();
 expect(await h.prisma.estimate.count({ where: { repairOrderId: input.repairOrderId } })).toBe(1);
 expect((await h.call(h.actor, 'get', '/repairs/' + input.repairOrderId + '/estimates')).body.data.items[0].id).toBe(saved.id);
});
