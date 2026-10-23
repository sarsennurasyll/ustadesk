import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { createApiClient } from '@ustadesk/shared/client';
import { repairHarness } from '../integration/repair-workplace.js';
import { estimateScenario } from '../integration/estimate-flow.js';
import { approvalState, estimateFlow, createDraftRequest } from '../../apps/mobile/src/repairs/estimate-flow.js';
let h, s;
beforeAll(async () => { h = await repairHarness(); s = estimateScenario(h); });
afterAll(async () => h?.close());
const card = async id => (await h.call(h.actor, 'get', '/repairs/' + id)).body.data;
it('guides diagnosis and latest version through explicit approval to repair status', async () => {
 const row = await s.draft();
 expect(estimateFlow(await card(row.order.id), row.diagnostic, row.estimate).targets).toContain('AWAITING_APPROVAL');
 const challenge = await s.issue(row);
 expect(estimateFlow(await card(row.order.id), row.diagnostic, row.estimate, challenge).hint).toBe('flowAwait');
 const receipt = (await s.publicCall(challenge, 'post', s.decision(1))).body.data;
 const flow = estimateFlow(await card(row.order.id), row.diagnostic, row.estimate, receipt);
 expect(flow.hint).toBe('flowApproved');
 expect(flow.targets).toContain('IN_REPAIR');
 expect((await s.transition(row.order.id, 'IN_REPAIR', { expectedStatus: 'AWAITING_APPROVAL' })).status).toBe(200);
 expect((await card(row.order.id)).status).toBe('IN_REPAIR');
});
it('guides clarification into a reasoned return and retains old immutable estimate', async () => {
 const row = await s.draft(), challenge = await s.issue(row);
 const receipt = (await s.publicCall(challenge, 'post', s.decision(1, 'CLARIFICATION'))).body.data;
 expect(estimateFlow(await card(row.order.id), row.diagnostic, row.estimate, receipt)).toEqual({ hint: 'flowClarify', targets: ['DIAGNOSIS'] });
 expect((await s.transition(row.order.id, 'DIAGNOSIS')).status).toBe(400);
 expect((await s.transition(row.order.id, 'DIAGNOSIS', { reason: 'Synthetic clarification' })).status).toBe(200);
 const revised = (await h.call(h.actor, 'post', '/estimates', { ...row.payload, requestId: randomUUID(), risk: 'Revised synthetic risk' })).body.data;
 expect(revised.version).toBe(2);
 const history = (await h.call(h.actor, 'get', '/repairs/' + row.order.id + '/estimates')).body.data;
 expect(history.items[1]).toEqual(row.estimate);
 expect(history.items.map(item => item.version)).toEqual([2, 1]);
});
it('shows rejection, expiry and stale challenges without treating them as approval', async () => {
 const row = await s.draft(), challenge = await s.issue(row);
 const receipt = (await s.publicCall(challenge, 'post', s.decision(1, 'REJECT'))).body.data;
 expect(estimateFlow(await card(row.order.id), row.diagnostic, row.estimate, receipt).targets).toEqual(['DECLINED', 'DIAGNOSIS']);
 expect(approvalState({ ...challenge, expiresAt: '2020-01-01T00:00:00Z' }, row.estimate)).toBe('approvalExpired');
 expect(approvalState(challenge, { ...row.estimate, version: 2 })).toBe('approvalStale');
 expect(estimateFlow(await card(row.order.id), row.diagnostic, { ...row.estimate, version: 2 }, receipt).targets).not.toContain('IN_REPAIR');
 expect((await s.transition(row.order.id, 'DECLINED')).status).toBe(200);
 expect((await card(row.order.id)).status).toBe('DECLINED');
});
it('retains draft and retry key after a real lost HTTP response; persists only one version', async () => {
 const row = await s.draft();
 // Forward to real Express/PostgreSQL, then lose the first successful response.
 let lose = true;
 const upstream = h.app.listen(0, '127.0.0.1'); await once(upstream, 'listening');
 const proxy = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const response = await fetch('http://127.0.0.1:' + upstream.address().port + req.url, { method: req.method, headers: { authorization: req.headers.authorization, 'content-type': 'application/json' }, body: Buffer.concat(chunks) });
  const body = await response.text();
  if (lose) { lose = false; res.destroy(); return; }
  res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(body);
 });
 proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening');
 try {
  const client = createApiClient('http://127.0.0.1:' + proxy.address().port);
  client.defaults.headers.common.Authorization = 'Bearer ' + h.actor.accessToken;
  const draft = createDraftRequest(config => client.request(config), randomUUID);
  const payload = { ...row.payload }; delete payload.requestId;
  await expect(draft.send('/api/v1/estimates', payload)).rejects.toMatchObject({ code: 'ECONNRESET' });
  expect(payload.items).toEqual(row.payload.items);
  const retry = await draft.send('/api/v1/estimates', payload);
  expect(retry.status).toBe(201);
  expect(retry.data.data.version).toBe(2);
  expect(await h.prisma.estimate.count({ where: { repairOrderId: row.order.id } })).toBe(2);
  expect(await h.prisma.auditLog.count({ where: { repairOrderId: row.order.id, action: 'ESTIMATE_CREATED' } })).toBe(2);
 } finally {
  await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
 }
});
