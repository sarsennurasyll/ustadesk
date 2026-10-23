import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
let h;
beforeAll(async () => { h = await repairHarness(); });
afterAll(async () => h?.close());
async function diagnosis() {
 const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
 expect((await h.call(h.technician, 'post', '/repairs/' + order.id + '/transitions', { status: 'DIAGNOSIS' })).status).toBe(200);
 return { repairOrderId: order.id, findings: 'Synthetic connector failure', outcome: 'REPAIRABLE', requestId: randomUUID() };
}
it('persists technician findings and append-only corrections with atomic owner audit across restart', async () => {
 const input = await diagnosis();
 const first = await h.call(h.technician, 'post', '/diagnostics', input);
 expect(first.status).toBe(201);
 expect(first.body.data.actorId).toBe(h.member.id);
 const revised = await h.call(h.technician, 'post', '/diagnostics', { ...input, findings: 'Synthetic additional checks', outcome: 'NEEDS_MORE_TESTS', requestId: randomUUID() });
 expect(revised.status).toBe(201);
 const path = '/repairs/' + input.repairOrderId;
 const history = await h.call(h.technician, 'get', path + '/diagnostics', undefined, h.restart(h.prisma));
 expect(history.body.data.items.map(row => row.findings)).toEqual(['Synthetic additional checks', input.findings]);
 expect(history.body.data.pagination.total).toBe(2);
 const audit = (await h.call(h.actor, 'get', path + '/audit')).body.data.items.filter(row => row.action === 'DIAGNOSTIC_ADDED');
 expect(audit.map(row => row.details.diagnosticId)).toEqual([first.body.data.id, revised.body.data.id]);
 expect(audit.every(row => row.actorId === h.member.id)).toBe(true);
 expect((await h.call(h.technician, 'get', path + '/audit')).status).toBe(403);
 expect((await h.call(h.actor, 'get', path)).body.data.status).toBe('DIAGNOSIS');
 expect((await h.call(h.actor, 'get', path + '/diagnostics?page=2&pageSize=1')).body.data.items[0].id).toBe(first.body.data.id);
});
it('rejects malformed findings, outcome, IDs and injected tenant fields without writes', async () => {
 const input = await diagnosis();
 for (const extra of [{ findings: '  ' }, { findings: 'x'.repeat(4001) }, { outcome: 'UNKNOWN' }, { organizationId: h.foreign.organization.id }, { repairOrderId: 'bad' }]) {
  expect((await h.call(h.actor, 'post', '/diagnostics', { ...input, ...extra })).status).toBe(400);
 }
 expect((await h.call(h.actor, 'get', '/repairs/' + input.repairOrderId + '/diagnostics')).body.data.items).toEqual([]);
 expect((await h.call(h.actor, 'get', '/repairs/' + input.repairOrderId + '/diagnostics?pageSize=101')).status).toBe(400);
});
it('denies foreign tenants, unassigned technicians and revoked memberships on read and write', async () => {
 const input = await diagnosis(), path = '/repairs/' + input.repairOrderId;
 expect((await h.call(h.foreign, 'post', '/diagnostics', input)).status).toBe(404);
 expect((await h.call(h.foreign, 'get', path + '/diagnostics')).status).toBe(404);
 expect((await h.call(null, 'post', '/diagnostics', input)).status).toBe(401);
 await h.call(h.actor, 'patch', path + '/assignment', { assignedMemberId: null });
 expect((await h.call(h.technician, 'post', '/diagnostics', input)).status).toBe(404);
 expect((await h.call(h.technician, 'get', path + '/diagnostics')).status).toBe(404);
 await h.call(h.actor, 'patch', path + '/assignment', { assignedMemberId: h.member.id });
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: false } });
 try {
  expect((await h.call(h.technician, 'post', '/diagnostics', input)).status).toBe(401);
  expect((await h.call(h.technician, 'get', path + '/diagnostics')).status).toBe(401);
 } finally {
  await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: true } });
 }
});
it('requires DIAGNOSIS, serializes concurrent retries and preserves original audit on conflict', async () => {
 const order = (await h.create()).body.data;
 const input = { repairOrderId: order.id, findings: 'Synthetic failure', outcome: 'NOT_WORTH_REPAIRING', requestId: randomUUID() };
 expect((await h.call(h.actor, 'post', '/diagnostics', input)).status).toBe(409);
 await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'DIAGNOSIS' });
 const results = await Promise.all([h.call(h.actor, 'post', '/diagnostics', input), h.call(h.actor, 'post', '/diagnostics', input)]);
 expect(results.map(row => row.status)).toEqual([201, 201]);
 expect(results[0].body.data.id).toBe(results[1].body.data.id);
 expect((await h.call(h.actor, 'post', '/diagnostics', { ...input, outcome: 'CUSTOMER_DECLINED' })).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
 await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'AWAITING_APPROVAL' });
 expect((await h.call(h.actor, 'post', '/diagnostics', input)).body.data.id).toBe(results[0].body.data.id);
 expect((await h.call(h.actor, 'post', '/diagnostics', { ...input, requestId: randomUUID() })).status).toBe(409);
 expect(await h.prisma.diagnostic.count({ where: { repairOrderId: order.id } })).toBe(1);
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'DIAGNOSTIC_ADDED' } })).toBe(1);
});
