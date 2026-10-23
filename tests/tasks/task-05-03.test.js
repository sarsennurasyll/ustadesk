import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
let h;
beforeAll(async () => { h = await repairHarness(); });
afterAll(async () => h?.close());
async function draft() {
 const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
 await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'DIAGNOSIS' });
 const estimateInput = { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic labor', quantity: 3, unitPriceMinor: 101 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 172800000).toISOString() };
 const estimate = (await h.call(h.actor, 'post', '/estimates', estimateInput)).body.data;
 await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'AWAITING_APPROVAL' });
 return { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID() };
}
const issue = async input => {
 const response = await h.call(h.actor, 'post', '/approvals', input);
 expect(response.status).toBe(201);
 return response.body.data;
};
const publicCall = (row, method = 'get', body, app) => h.call(null, method, '/public/approvals/' + row.id + (method === 'post' ? '/decision' : ''), body, app).set('X-Approval-Token', row.token);
const decision = (extra = {}) => ({ version: 1, requestId: randomUUID(), decision: 'APPROVE', confirmed: true, comment: 'Synthetic explicit action', ...extra });
it('view is read-only, allowlisted, expiry bounded and explicit confirmation required', async () => {
 const input = await draft(), row = await issue(input);
 expect(new Date(row.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 86400000);
 const stored = await h.prisma.customerApproval.findUnique({ where: { id: row.id } });
 expect(stored.tokenHash).not.toBe(row.token);
 const view = await publicCall(row);
 expect(view.status).toBe(200);
 expect(view.headers['cache-control']).toBe('no-store');
 expect(view.body.data.estimate.totalMinor).toBe(303);
 expect(Object.keys(view.body.data).sort()).toEqual(['id','estimateId','version','expiresAt','createdAt','revokedAt','decision','comment','decidedAt','estimate'].sort());
 expect(Object.keys(view.body.data.estimate).sort()).toEqual(['version','risk','totalMinor','items'].sort());
 expect((await h.prisma.customerApproval.findUnique({ where: { id: row.id } })).decidedAt).toBeNull();
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: input.repairOrderId, action: 'APPROVAL_DECIDED' } })).toBe(0);
 for (const extra of [{ confirmed: false }, { version: 2 }, { organizationId: h.foreign.organization.id }, { decision: 'VIEW' }]) {
  expect((await publicCall(row, 'post', decision(extra))).status).toBe(extra.version ? 409 : 400);
 }
 expect((await h.prisma.customerApproval.findUnique({ where: { id: row.id } })).decision).toBeNull();
});
it('persists all three explicit decisions and one audit receipt; retries survive restart', async () => {
 for (const action of ['APPROVE', 'REJECT', 'CLARIFICATION']) {
  const input = await draft(), row = await issue(input), payload = decision({ decision: action });
  const responses = await Promise.all([publicCall(row, 'post', payload), publicCall(row, 'post', payload)]);
  expect(responses.map(r => r.status)).toEqual([200, 200]);
  expect(responses[0].body.data).toEqual(responses[1].body.data);
  expect(responses[0].body.data.decision).toBe(action);
  expect(responses[0].body.data.decidedAt).toBeTruthy();
  expect((await publicCall(row, 'post', payload, h.restart(h.prisma))).body).toEqual(responses[0].body);
  expect((await publicCall(row, 'post', { ...payload, requestId: randomUUID() })).body.error.code).toBe('ALREADY_DECIDED');
  expect((await publicCall(row, 'post', { ...payload, comment: 'Changed' })).status).toBe(409);
  const audits = await h.prisma.auditLog.findMany({ where: { repairOrderId: input.repairOrderId, action: 'APPROVAL_DECIDED' } });
  expect(audits).toHaveLength(1);
  expect(audits[0].details).toMatchObject({ approvalId: row.id, estimateId: input.estimateId, version: 1, decision: action, confirmed: true, principal: 'APPROVAL_CAPABILITY' });
  expect((await h.prisma.repairOrder.findUnique({ where: { id: input.repairOrderId } })).status).toBe('AWAITING_APPROVAL');
  if (action === 'APPROVE') expect((await h.call(h.actor, 'post', '/approvals', { ...input, requestId: randomUUID() })).body.error.code).toBe('ALREADY_APPROVED');
 }
});
it('enforces tenant, admin issue/revoke, assigned read, live membership and capability scope', async () => {
 const input = await draft(), row = await issue(input), history = '/repairs/' + input.repairOrderId + '/approvals';
 expect((await h.call(h.foreign, 'post', '/approvals', input)).status).toBe(404);
 expect((await h.call(h.technician, 'post', '/approvals', input)).status).toBe(403);
 expect((await h.call(null, 'post', '/approvals', input)).status).toBe(401);
 expect((await h.call(h.foreign, 'get', history)).status).toBe(404);
 expect((await h.call(h.technician, 'get', history)).status).toBe(200);
 expect((await h.call(h.foreign, 'post', '/approvals/' + row.id + '/revoke', {})).status).toBe(404);
 expect((await h.call(h.technician, 'post', '/approvals/' + row.id + '/revoke', {})).status).toBe(403);
 const other = await issue(await draft());
 expect((await publicCall({ ...row, token: other.token })).status).toBe(404);
 expect((await publicCall({ ...row, token: '0'.repeat(64) }, 'post', decision())).status).toBe(404);
 expect((await h.call(h.actor, 'get', '/public/approvals/' + row.id)).status).toBe(400);
 expect((await h.call(h.actor, 'get', history)).body.data.items[0]).not.toHaveProperty('tokenHash');
 await h.call(h.actor, 'patch', '/repairs/' + input.repairOrderId + '/assignment', { assignedMemberId: null });
 expect((await h.call(h.technician, 'get', history)).status).toBe(404);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'ADMINISTRATOR' } });
 try {
  expect((await h.call(h.technician, 'post', '/approvals', { ...input, requestId: randomUUID() })).status).toBe(201);
  await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: false } });
  expect((await h.call(h.technician, 'get', history)).status).toBe(401);
  expect((await h.call(h.technician, 'post', '/approvals', input)).status).toBe(401);
 } finally { await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'TECHNICIAN', active: true } }); }
});
it('serializes issuance, revokes superseded challenges, rejects expiry and stale estimate', async () => {
 const input = await draft();
 const responses = await Promise.all([h.call(h.actor, 'post', '/approvals', input), h.call(h.actor, 'post', '/approvals', input)]);
 expect(responses.map(r => r.status)).toEqual([201, 201]);
 expect(responses[0].body).toEqual(responses[1].body);
 const row = responses[0].body.data;
 expect((await h.call(h.actor, 'post', '/approvals', { ...input, version: 2 })).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
 expect((await h.call(h.actor, 'post', '/approvals', { ...input, requestId: randomUUID(), requiresIdentityVerification: true })).body.error.code).toBe('IDENTITY_VERIFICATION_REQUIRED');
 const next = await issue({ ...input, requestId: randomUUID() });
 expect((await publicCall(row)).body.error.code).toBe('APPROVAL_REVOKED');
 expect((await publicCall(row, 'post', decision())).body.error.code).toBe('APPROVAL_REVOKED');
 await h.call(h.actor, 'post', '/approvals/' + next.id + '/revoke', {});
 expect((await publicCall(next, 'post', decision())).body.error.code).toBe('APPROVAL_REVOKED');
 const expired = await issue({ ...input, requestId: randomUUID() });
 await h.prisma.customerApproval.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
 expect((await publicCall(expired)).body.error.code).toBe('APPROVAL_EXPIRED');
 expect((await publicCall(expired, 'post', decision())).body.error.code).toBe('APPROVAL_EXPIRED');
 const stale = await issue({ ...input, requestId: randomUUID() });
 // Use the real service to return to diagnosis and append a new immutable version.
 const back = await h.call(h.actor, 'post', '/repairs/' + input.repairOrderId + '/transitions', { status: 'DIAGNOSIS', reason: 'Synthetic revised scope' });
 expect(back.status).toBe(200);
 expect((await publicCall(stale, 'post', decision())).body.error.code).toBe('INVALID_STATUS');
 const revised = await h.call(h.actor, 'post', '/estimates', { repairOrderId: input.repairOrderId, items: [{ type: 'PART', description: 'Revised synthetic', quantity: 1, unitPriceMinor: 700 }], expiresAt: new Date(Date.now() + 86400000).toISOString() });
 expect(revised.status).toBe(201);
 await h.call(h.actor, 'post', '/repairs/' + input.repairOrderId + '/transitions', { status: 'AWAITING_APPROVAL' });
 expect((await publicCall(stale)).body.error.code).toBe('STALE_VERSION');
 expect((await publicCall(stale, 'post', decision())).body.error.code).toBe('STALE_VERSION');
 expect((await h.call(h.actor, 'post', '/approvals', { ...input, requestId: randomUUID() })).body.error.code).toBe('STALE_VERSION');
 expect(await h.prisma.customerApproval.count({ where: { repairOrderId: input.repairOrderId, decidedAt: { not: null } } })).toBe(0);
});
it('decision/revocation races leave a single coherent outcome, database rejects foreign binding', async () => {
 const input = await draft(), row = await issue(input);
 const results = await Promise.all([publicCall(row, 'post', decision()), h.call(h.actor, 'post', '/approvals/' + row.id + '/revoke', {})]);
 expect(results.map(r => r.status).sort()).toEqual([200, 409]);
 const stored = await h.prisma.customerApproval.findUnique({ where: { id: row.id } });
 expect(Boolean(stored.decidedAt)).not.toBe(Boolean(stored.revokedAt));
 const id = randomUUID();
 await expect(h.prisma.$transaction(async tx => {
  await tx.customerApproval.create({ data: { ...stored, id, requestId: randomUUID(), organizationId: h.foreign.organization.id } });
 })).rejects.toMatchObject({ code: 'P2003' });
 expect(await h.prisma.customerApproval.findUnique({ where: { id } })).toBeNull();
 await expect(h.prisma.customerApproval.create({ data: { ...stored, id, requestId: randomUUID(), version: 999 } })).rejects.toMatchObject({ code: 'P2003' });
});
