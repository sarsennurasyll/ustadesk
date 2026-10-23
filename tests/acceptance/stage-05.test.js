import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { estimateScenario } from '../integration/estimate-flow.js';
let h, s;
beforeAll(async () => { h = await repairHarness(); s = estimateScenario(h); });
afterAll(async () => h?.close());
it('persists diagnostic findings, actor and immutable history', async () => {
 const row = await s.draft();
 const response = await h.call(h.technician, 'post', '/diagnostics', { repairOrderId: row.order.id, findings: 'Synthetic additional tests', outcome: 'NEEDS_MORE_TESTS' });
 expect(response.status).toBe(201);
 const history = (await h.call(h.actor, 'get', '/repairs/' + row.order.id + '/diagnostics', undefined, h.restart(h.prisma))).body.data.items;
 expect(history.map(item => item.id)).toContain(row.diagnostic.id);
 expect(history[0]).toMatchObject({ findings: 'Synthetic additional tests', outcome: 'NEEDS_MORE_TESTS', actorId: h.member.id });
});
it('rejects diagnostic creation outside diagnosis and foreign repair access', async () => {
 const row = await s.draft(); await s.issue(row);
 const input = { repairOrderId: row.order.id, findings: 'Synthetic', outcome: 'REPAIRABLE' };
 expect((await h.call(h.actor, 'post', '/diagnostics', input)).status).toBe(409);
 expect((await h.call(h.foreign, 'post', '/diagnostics', input)).status).toBe(404);
 expect((await h.call(h.foreign, 'get', '/repairs/' + row.order.id + '/diagnostics')).status).toBe(404);
});
it('calculates exact labor, parts and total on the server', async () => {
 const row = await s.draft();
 expect(row.estimate.totalMinor).toBe(2501);
 expect(row.estimate.items.map(item => item.totalMinor)).toEqual([303, 2198]);
 expect(row.estimate.risk).toBe('Synthetic risk');
});
it('rejects invalid price and quantity and caller-supplied total', async () => {
 const row = await s.draft();
 for (const invalid of [{ quantity: 0 }, { quantity: 1.5 }, { unitPriceMinor: -1 }, { unitPriceMinor: 0.5 }]) {
  expect((await h.call(h.actor, 'post', '/estimates', { ...row.payload, requestId: randomUUID(), items: [{ ...row.payload.items[0], ...invalid }] })).status).toBe(400);
 }
 expect((await h.call(h.actor, 'post', '/estimates', { ...row.payload, totalMinor: 1 })).status).toBe(400);
 expect(await h.prisma.estimate.count({ where: { repairOrderId: row.order.id } })).toBe(1);
});
it('preserves accepted versions when a new diagnosis creates another estimate', async () => {
 const row = await s.draft(), challenge = await s.issue(row);
 expect((await s.publicCall(challenge, 'post', s.decision(1))).status).toBe(200);
 await s.transition(row.order.id, 'DIAGNOSIS', { reason: 'Synthetic scope change' });
 const revised = await h.call(h.actor, 'post', '/estimates', { ...row.payload, requestId: randomUUID(), risk: 'Synthetic new risk' });
 expect(revised.body.data.version).toBe(2);
 const history = (await h.call(h.actor, 'get', '/repairs/' + row.order.id + '/estimates')).body.data.items;
 expect(history[1]).toEqual(row.estimate);
 expect((await h.prisma.customerApproval.findUnique({ where: { id: challenge.id } })).decision).toBe('APPROVE');
});
it('enforces tenant and role on challenge issue, history and revoke', async () => {
 const row = await s.draft(), challenge = await s.issue(row);
 const payload = { repairOrderId: row.order.id, estimateId: row.estimate.id, version: 1, requestId: randomUUID() };
 expect((await h.call(h.foreign, 'post', '/approvals', payload)).status).toBe(404);
 expect((await h.call(h.technician, 'post', '/approvals', payload)).status).toBe(403);
 expect((await h.call(h.foreign, 'get', '/repairs/' + row.order.id + '/approvals')).status).toBe(404);
 expect((await h.call(h.foreign, 'post', '/approvals/' + challenge.id + '/revoke', {})).status).toBe(404);
});
it('viewing a capability does not consent and public projection hides internal findings', async () => {
 const row = await s.draft(), challenge = await s.issue(row);
 const view = await s.publicCall(challenge);
 expect(view.status).toBe(200);
 expect(view.headers['cache-control']).toBe('no-store');
 expect(view.body.data).not.toHaveProperty('tokenHash');
 expect(view.body.data).not.toHaveProperty('repairOrderId');
 expect(view.body.data.estimate).not.toHaveProperty('diagnostics');
 expect((await h.prisma.customerApproval.findUnique({ where: { id: challenge.id } })).decision).toBeNull();
 expect((await s.publicCall(challenge, 'post', { ...s.decision(1), confirmed: false })).status).toBe(400);
});
it('binds token and decision to the specific challenge and estimate version', async () => {
 const row = await s.draft(), challenge = await s.issue(row);
 const other = await s.issue(await s.draft());
 expect((await s.publicCall({ ...challenge, token: other.token }, 'post', s.decision(1))).status).toBe(404);
 expect((await s.publicCall(challenge, 'post', s.decision(2))).body.error.code).toBe('STALE_VERSION');
 expect((await h.prisma.customerApproval.findUnique({ where: { id: challenge.id } })).decision).toBeNull();
});
it('rejects expiry, revocation and superseded estimates', async () => {
 const row = await s.draft(), challenge = await s.issue(row);
 await h.prisma.customerApproval.update({ where: { id: challenge.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
 expect((await s.publicCall(challenge, 'post', s.decision(1))).body.error.code).toBe('APPROVAL_EXPIRED');
 const fresh = await s.issue(row);
 expect((await s.publicCall(challenge)).body.error.code).toBe('APPROVAL_REVOKED');
 await s.transition(row.order.id, 'DIAGNOSIS', { reason: 'Synthetic revision' });
 await h.call(h.actor, 'post', '/estimates', { ...row.payload, requestId: randomUUID() });
 await s.transition(row.order.id, 'AWAITING_APPROVAL');
 expect((await s.publicCall(fresh, 'post', s.decision(1))).body.error.code).toBe('STALE_VERSION');
});
it('records explicit approval once with time and an audit receipt despite concurrent retry', async () => {
 const row = await s.draft(), challenge = await s.issue(row), payload = s.decision(1);
 const results = await Promise.all([s.publicCall(challenge, 'post', payload), s.publicCall(challenge, 'post', payload)]);
 expect(results.map(result => result.status)).toEqual([200, 200]);
 expect(results[0].body).toEqual(results[1].body);
 expect(results[0].body.data.decidedAt).toBeTruthy();
 const audit = await h.prisma.auditLog.findMany({ where: { repairOrderId: row.order.id, action: 'APPROVAL_DECIDED' } });
 expect(audit).toHaveLength(1);
 expect(audit[0].details).toMatchObject({ version: 1, decision: 'APPROVE', confirmed: true, principal: 'APPROVAL_CAPABILITY' });
 expect((await s.publicCall(challenge, 'post', s.decision(1, 'REJECT'))).status).toBe(409);
});
it('preserves rejection and clarification as separate decisions with explicit status changes', async () => {
 for (const action of ['REJECT', 'CLARIFICATION']) {
  const row = await s.draft(), challenge = await s.issue(row);
  const result = await s.publicCall(challenge, 'post', s.decision(1, action));
  expect(result.body.data.decision).toBe(action);
  expect((await h.prisma.repairOrder.findUnique({ where: { id: row.order.id } })).status).toBe('AWAITING_APPROVAL');
  const next = action === 'REJECT' ? 'DECLINED' : 'DIAGNOSIS';
  expect((await s.transition(row.order.id, next, { reason: 'Synthetic customer action', expectedStatus: 'AWAITING_APPROVAL' })).status).toBe(200);
  expect((await h.prisma.repairOrder.findUnique({ where: { id: row.order.id } })).status).toBe(next);
 }
});
it('refuses significant approvals without a configured identity verifier', async () => {
 const row = await s.draft(); await s.issue(row);
 const result = await h.call(h.actor, 'post', '/approvals', { repairOrderId: row.order.id, estimateId: row.estimate.id, version: 1, requestId: randomUUID(), requiresIdentityVerification: true });
 expect(result.status).toBe(409);
 expect(result.body.error.code).toBe('IDENTITY_VERIFICATION_REQUIRED');
 expect(await h.prisma.customerApproval.count({ where: { repairOrderId: row.order.id } })).toBe(1);
});
