import { randomUUID, createHash } from 'node:crypto';
import { beforeAll, afterAll, it, expect, vi } from 'vitest';
import { repairHarness } from './repair-workplace.js';
import { approvalCapability } from '../../apps/customer-web/src/approval.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
let h;
const origin = 'https://portal.example.test';
beforeAll(async () => { vi.stubEnv('PORTAL_ORIGIN', origin); h = await repairHarness(); });
afterAll(async () => { await h?.close(); vi.unstubAllEnvs(); });
async function draft() {
 const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
 expect((await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'DIAGNOSIS' })).status).toBe(200);
 const estimate = (await h.call(h.actor, 'post', '/estimates', { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic work', quantity: 1, unitPriceMinor: 12345 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 172800000).toISOString() })).body.data;
 expect((await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'AWAITING_APPROVAL' })).status).toBe(200);
 return { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID() };
}
it('issues an absolute fragment capability that the real portal accepts, ignoring forwarded hosts', async () => {
 const input = await draft();
 const response = await h.call(h.actor, 'post', '/approvals', input).set('Host', 'spoofed.example.test').set('X-Forwarded-Host', 'spoofed.example.test').set('X-Forwarded-Proto', 'http');
 expect(response.status).toBe(201); const row = response.body.data;
 expect(row.url).toBe(origin + '/approval/' + row.id + '#' + row.token);
 const url = new URL(row.url); expect(url.search).toBe('');
 expect(approvalCapability(url.pathname, url.hash)).toEqual({ id: row.id, token: row.token });
 const stored = await h.prisma.customerApproval.findUniqueOrThrow({ where: { id: row.id } });
 expect(stored.tokenHash).toBe(createHash('sha256').update(row.token).digest('hex'));
 expect(JSON.stringify(stored)).not.toContain(row.token);
 const viewed = await h.call(null, 'get', '/public/approvals/' + row.id).set('X-Approval-Token', url.hash.slice(1));
 expect(viewed.status).toBe(200); expect(viewed.body.data.estimate.totalMinor).toBe(12345);
 expect((await h.prisma.customerApproval.findUniqueOrThrow({ where: { id: row.id } })).decidedAt).toBeNull();
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: input.repairOrderId, action: 'APPROVAL_DECIDED' } })).toBe(0);
 const history = await h.call(h.actor, 'get', '/repairs/' + input.repairOrderId + '/approvals');
 expect(JSON.stringify(history.body)).not.toContain(row.token);
 const audits = await h.prisma.auditLog.findMany({ where: { repairOrderId: input.repairOrderId } });
 expect(JSON.stringify(audits)).not.toContain(row.token);
});
it('reconstructs the same absolute URL on retry and restart without another challenge or TTL extension', async () => {
 const input = await draft(), first = await h.call(h.actor, 'post', '/approvals', input);
 expect(first.status).toBe(201); const row = first.body.data;
 const retry = await h.call(h.actor, 'post', '/approvals', input, h.restart(h.prisma));
 expect(retry.status).toBe(201); expect(retry.body.data).toEqual(row);
 expect(row.url.startsWith(origin + '/approval/')).toBe(true);
 expect(await h.prisma.customerApproval.count({ where: { repairOrderId: input.repairOrderId } })).toBe(1);
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: input.repairOrderId, action: 'APPROVAL_ISSUED' } })).toBe(1);
});
it('uses explicitly configured portal origin and preserves tenant/role and identity-verification denial', async () => {
 const input = await draft();
 const app = createApp({ prisma: h.prisma, logger: createLogger('silent'), portalOrigin: 'https://configured.example.test' });
 const response = await h.call(h.actor, 'post', '/approvals', input, app);
 expect(response.status).toBe(201); expect(new URL(response.body.data.url).origin).toBe('https://configured.example.test');
 expect((await h.call(h.foreign, 'post', '/approvals', input)).status).toBe(404);
 expect((await h.call(h.technician, 'post', '/approvals', input)).status).toBe(403);
 expect((await h.call(null, 'post', '/approvals', input)).status).toBe(401);
 const denied = await h.call(h.actor, 'post', '/approvals', { ...input, requestId: randomUUID(), requiresIdentityVerification: true });
 expect(denied.status).toBe(409); expect(denied.body.error.code).toBe('IDENTITY_VERIFICATION_REQUIRED');
 expect(await h.prisma.customerApproval.count({ where: { repairOrderId: input.repairOrderId } })).toBe(1);
});
