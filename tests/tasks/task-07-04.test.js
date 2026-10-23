import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { portalHarness } from '../integration/portal-approval.js';
import { approvalCapability, decisionAttempt } from '../../apps/customer-web/src/approval.js';
let h;
beforeAll(async () => { h = await portalHarness(); });
afterAll(async () => h?.close());
it('opens the issued fragment link with no consent side effects', async () => {
 const { row } = await h.draft(), url = new URL(row.url, 'https://portal.example.test');
 expect(approvalCapability(url.pathname, url.hash)).toEqual({ id: row.id, token: row.token });
 expect(url.search).toBe('');
 expect((await h.publicCall(row)).status).toBe(200);
 expect((await h.prisma.customerApproval.findUnique({ where: { id: row.id } })).decision).toBeNull();
});
it('persists all UI actions and retries with one receipt', async () => {
 for (const action of ['APPROVE', 'REJECT', 'CLARIFICATION']) {
  const { row } = await h.draft();
  const attempt = decisionAttempt(null, row.version, action, 'Synthetic comment', randomUUID);
  const result = await h.publicCall(row, 'post', attempt.payload);
  expect(result.status).toBe(200);
  expect(result.body.data.decision).toBe(action);
  expect((await h.publicCall(row, 'post', decisionAttempt(attempt, row.version, action, 'Synthetic comment', randomUUID).payload)).body).toEqual(result.body);
  expect((await h.publicCall(row, 'post', { ...attempt.payload, requestId: randomUUID() })).status).toBe(409);
  expect(await h.prisma.auditLog.count({ where: { action: 'APPROVAL_DECIDED', details: { path: ['approvalId'], equals: row.id } } })).toBe(1);
 }
});
it('requires confirmation and separate capability; rejects stale and expired UI payloads', async () => {
 const { row } = await h.draft(), payload = decisionAttempt(null, row.version, 'APPROVE', '', randomUUID).payload;
 expect((await h.publicCall(row, 'post', { ...payload, confirmed: false })).status).toBe(400);
 expect((await h.publicCall(row, 'post', { ...payload, version: 99 })).body.error.code).toBe('STALE_VERSION');
 const tracking = (await h.call(h.actor, 'post', '/repairs/' + (await h.prisma.customerApproval.findUnique({ where: { id: row.id } })).repairOrderId + '/tracking-links', {})).body.data;
 expect((await h.publicCall({ ...row, token: tracking.token }, 'post', payload)).status).toBe(404);
 await h.prisma.customerApproval.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
 expect((await h.publicCall(row, 'post', payload)).body.error.code).toBe('APPROVAL_EXPIRED');
 expect((await h.prisma.customerApproval.findUnique({ where: { id: row.id } })).decision).toBeNull();
});
it('bounds public guessing with a persisted rate limit', async () => {
 let result;
 for (let i = 0; i < 121; i++) result = await h.publicCall({ id: randomUUID(), token: '0'.repeat(64) });
 expect(result.status).toBe(429);
 expect(result.body.error.code).toBe('RATE_LIMITED');
 expect(result.headers['cache-control']).toBe('no-store');
 expect(result.headers['referrer-policy']).toBe('no-referrer');
});
