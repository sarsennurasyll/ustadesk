import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { repairHarness } from './repair-workplace.js';
import { isolatedTestUrl } from './test-schema-url.js';
import { prepareTestSchema } from './prepare-test-schema.js';
export async function portalHarness() {
 const previous = process.env.TEST_DATABASE_URL, url = isolatedTestUrl(previous);
 await prepareTestSchema(url);
 process.env.TEST_DATABASE_URL = url;
 let h;
 try { h = await repairHarness(); } finally { process.env.TEST_DATABASE_URL = previous; }
 async function draft() {
  const order = (await h.create()).body.data;
  expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'DIAGNOSIS' })).status).toBe(200);
  const estimate = (await h.call(h.actor, 'post', '/estimates', { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic public repair', quantity: 2, unitPriceMinor: 12345 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 86400000).toISOString() })).body.data;
  expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'AWAITING_APPROVAL' })).status).toBe(200);
  const issued = await h.call(h.actor, 'post', '/approvals', { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID() });
  expect(issued.status).toBe(201);
  return { order, estimate, row: issued.body.data };
 }
 const publicCall = (row, method = 'get', body) => h.call(null, method, '/public/approvals/' + row.id + (method === 'post' ? '/decision' : ''), body).set('X-Approval-Token', row.token);
 return { ...h, draft, publicCall };
}
