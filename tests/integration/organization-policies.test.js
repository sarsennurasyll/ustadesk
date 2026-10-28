import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { policyHarness } from './policy-fixture.js';
let h;
beforeAll(async () => { h = await policyHarness(); });
afterAll(async () => h?.close());
it('resolves confirmed defaults without requiring a settings rewrite', async () => {
 const response = await h.call(h.actor, 'get', h.settingsPath);
 expect(response.status).toBe(200);
 expect(response.body.data.policies).toMatchObject({ requireApproval: { mode: 'always' }, deliveryWithDebt: 'ownerOnly', qualityCheckEnabled: true });
});
const approvalCases = ['OWNER', 'ADMINISTRATOR', 'TECHNICIAN'].flatMap(role => [
 { role, policy: { mode: 'always' }, status: 409 },
 { role, policy: { mode: 'never' }, status: 200 },
 { role, policy: { mode: 'aboveAmount', amountMinor: 10000 }, status: 409 },
 { role, policy: { mode: 'aboveAmount', amountMinor: 10001 }, status: 200 },
]);
it.each(approvalCases)('enforces approval $policy.mode / $policy.amountMinor for $role', async ({ role, policy, status }) => {
 expect((await h.settings({ requireApproval: policy })).status).toBe(200);
 const { order } = await h.draft();
 const response = await h.transition(h.actors[role], order, 'IN_REPAIR');
 expect(response.status).toBe(status);
 if (status === 409) {
  expect(response.body.error.code).toBe('APPROVAL_REQUIRED');
  expect((await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('AWAITING_APPROVAL');
  expect(await h.prisma.repairStatusHistory.count({ where: { repairOrderId: order.id, toStatus: 'IN_REPAIR' } })).toBe(0);
 }
});
const debtCases = ['OWNER', 'ADMINISTRATOR', 'TECHNICIAN'].flatMap(role => ['forbid', 'ownerOnly', 'withReason', 'allow'].map(policy => ({ role, policy,
 status: role === 'TECHNICIAN' || (policy === 'ownerOnly' && role !== 'OWNER') ? 403 : policy === 'forbid' ? 409 : 200 })));
it.each(debtCases)('enforces debt $policy for $role', async ({ role, policy, status }) => {
 expect((await h.settings({ deliveryWithDebt: policy, qualityCheckEnabled: true })).status).toBe(200);
 const order = await h.ready();
 const response = await h.transition(h.actors[role], order, 'DELIVERED', { reason: 'Synthetic explicit debt exception' });
 expect(response.status).toBe(status);
 if (status === 409) expect(response.body.error.code).toBe('DEBT_OUTSTANDING');
 const stored = await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: order.id } });
 expect(stored.status).toBe(status === 200 ? 'DELIVERED' : 'READY');
});
it('requires a debt reason for ownerOnly and withReason but allows a debt-free delivery', async () => {
 for (const policy of ['ownerOnly', 'withReason']) {
  expect((await h.settings({ deliveryWithDebt: policy, qualityCheckEnabled: true })).status).toBe(200);
  const order = await h.ready();
  const denied = await h.transition(h.actor, order, 'DELIVERED');
  expect(denied.status).toBe(400); expect(denied.body.error.code).toBe('REASON_REQUIRED');
  const paid = await h.call(h.actor, 'post', '/payments', { repairOrderId: order.id, amountMinor: 10000, method: 'CASH' }).set('Idempotency-Key', randomUUID());
  expect(paid.status).toBe(201);
  expect((await h.transition(h.actors.ADMINISTRATOR, order, 'DELIVERED')).status).toBe(200);
 }
});
it('makes quality bypass explicit and retains role restrictions', async () => {
 expect((await h.settings({ requireApproval: { mode: 'never' }, qualityCheckEnabled: true })).status).toBe(200);
 const first = await h.draft(); expect((await h.transition(h.actor, first.order, 'IN_REPAIR')).status).toBe(200);
 expect((await h.transition(h.actor, first.order, 'READY')).status).toBe(409);
 expect((await h.settings({ qualityCheckEnabled: false })).status).toBe(200);
 expect((await h.transition(h.technician, first.order, 'READY')).status).toBe(403);
 expect((await h.transition(h.actor, first.order, 'READY')).status).toBe(200);
});
it('merges a partial policy patch under owner authorization and rejects invalid or foreign settings', async () => {
 expect((await h.settings({ requireApproval: { mode: 'never' } })).status).toBe(200);
 const changed = await h.settings({ qualityCheckEnabled: true }); expect(changed.status).toBe(200);
 expect(changed.body.data.policies.requireApproval).toEqual({ mode: 'never' });
 for (const actor of [h.technician, h.actors.ADMINISTRATOR]) expect((await h.settings({ deliveryWithDebt: 'allow' }, actor)).status).toBe(403);
 expect((await h.settings({ deliveryWithDebt: 'allow' }, h.foreign)).status).toBe(404);
 for (const policy of [{ requireApproval: { mode: 'aboveAmount' } }, { requireApproval: { mode: 'aboveAmount', amountMinor: -1 } }, { deliveryWithDebt: 'bypass' }, { unknown: true }]) expect((await h.settings(policy)).status).toBe(400);
});
it('exposes blocked transition reasons using the same current policy and persisted balance', async () => {
 expect((await h.settings({ requireApproval: { mode: 'always' }, deliveryWithDebt: 'forbid', qualityCheckEnabled: true })).status).toBe(200);
 const { order } = await h.draft();
 const detail = await h.call(h.actor, 'get', '/repairs/' + order.id);
 expect(detail.status).toBe(200); expect(detail.body.data.availableTransitions.find(row => row.status === 'IN_REPAIR')?.blockedBy).toBe('APPROVAL_REQUIRED');
 expect(detail.body.data.approvalRequirement).toEqual({ required: true, satisfied: false, source: null });
 const ready = await h.ready();
 const delivery = await h.call(h.actor, 'get', '/repairs/' + ready.id);
 expect(delivery.body.data.availableTransitions.find(row => row.status === 'DELIVERED')?.blockedBy).toBe('DEBT_OUTSTANDING');
});
it('enforces technician estimate policy after admission while keeping history and admin creation available', async () => {
 expect((await h.settings({ technicianCanEstimate: false })).status).toBe(200);
 const { order } = await h.draft({ estimate: false });
 expect((await h.transition(h.actor, order, 'DIAGNOSIS', { reason: 'Synthetic estimate preparation' })).status).toBe(200);
 const input = { repairOrderId: order.id, requestId: randomUUID(), items: [{ type: 'LABOR', description: 'Synthetic policy labor', quantity: 1, unitPriceMinor: 10000 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 86400000).toISOString() };
 expect((await h.call(h.technician, 'post', '/estimates', input)).status).toBe(403);
 expect(await h.prisma.estimate.count({ where: { repairOrderId: order.id } })).toBe(0);
 expect((await h.call(h.actor, 'post', '/estimates', { ...input, requestId: randomUUID() })).status).toBe(201);
 expect((await h.call(h.technician, 'get', '/repairs/' + order.id + '/estimates')).status).toBe(200);
 expect((await h.settings({ technicianCanEstimate: true })).status).toBe(200);
 expect((await h.call(h.technician, 'post', '/estimates', input)).status).toBe(201);
 expect((await h.settings({ technicianCanEstimate: false })).status).toBe(200);
 expect((await h.call(h.technician, 'post', '/estimates', input)).status).toBe(403);
});
