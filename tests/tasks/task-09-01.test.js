import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { estimateScenario } from '../integration/estimate-flow.js';
import { testClient } from '../integration/database.js';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { createApiClient } from '@ustadesk/shared/client';
let h, independent;
beforeAll(async () => {
 // Earlier suites deliberately exhaust the persisted IP limiter. Keep real
 // policy in a fresh additive schema, shared by both connections in this suite.
 const previous = process.env.TEST_DATABASE_URL, url = isolatedTestUrl(previous);
 await prepareTestSchema(url);
 process.env.TEST_DATABASE_URL = url;
 try { h = await repairHarness(); independent = testClient(); }
 finally { process.env.TEST_DATABASE_URL = previous; }
});
afterAll(async () => { await independent?.$disconnect(); await h?.close(); });
const post = (path, body, key = randomUUID(), actor = h.actor, app) => h.call(actor, 'post', path, body, app).set('Idempotency-Key', key);
async function part(actor = h.actor) {
 const response = await h.call(actor, 'post', '/inventory', { name: 'Synthetic regression part', sku: randomUUID(), purchasePriceMinor: 101, salePriceMinor: 200 });
 expect(response.status).toBe(201);
 const item = response.body.data;
 expect((await post('/stock-movements', { inventoryItemId: item.id, type: 'RECEIPT', quantity: 1, reason: 'Synthetic receipt' }, randomUUID(), actor)).status).toBe(201);
 return item;
}
it('completes diagnosis, explicit approval, consumption, payment, PDF and delivery independently in two organizations', async () => {
 for (const actor of [h.actor, h.foreign]) {
  const customer = (await h.call(actor, 'post', '/customers', { name: 'Synthetic regression', phone: '+442012345679' })).body.data;
  const device = (await h.call(actor, 'post', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Regression' })).body.data;
  const order = (await h.call(actor, 'post', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic failure', requestId: randomUUID() })).body.data;
  const transition = async status => expect((await h.call(actor, 'post', '/repairs/' + order.id + '/transitions', { status })).status).toBe(200);
  if (actor === h.actor) expect((await h.call(actor, 'patch', '/repairs/' + order.id + '/assignment', { assignedMemberId: h.member.id })).status).toBe(200);
  await transition('DIAGNOSIS');
  expect((await h.call(actor === h.actor ? h.technician : actor, 'post', '/diagnostics', { repairOrderId: order.id, findings: 'Synthetic findings', outcome: 'REPAIRABLE', requestId: randomUUID() })).status).toBe(201);
  const estimate = await h.call(actor, 'post', '/estimates', { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic labor', quantity: 1, unitPriceMinor: 900 }], expiresAt: new Date(Date.now() + 86400000).toISOString() });
  expect(estimate.status).toBe(201);
  await transition('AWAITING_APPROVAL');
  const approval = (await h.call(actor, 'post', '/approvals', { repairOrderId: order.id, estimateId: estimate.body.data.id, version: 1, requestId: randomUUID() })).body.data;
  const s = estimateScenario(h);
  expect((await s.publicCall(approval)).status).toBe(200);
  expect((await h.prisma.customerApproval.findUnique({ where: { id: approval.id } })).decision).toBeNull();
  expect((await s.publicCall(approval, 'post', s.decision(1))).status).toBe(200);
  await transition('AWAITING_PARTS');
  const item = await part(actor);
  const reservation = await post('/inventory/' + item.id + '/reservations', { repairOrderId: order.id, quantity: 1 }, randomUUID(), actor);
  expect(reservation.status).toBe(201);
  await transition('IN_REPAIR');
  expect((await post('/reservations/' + reservation.body.data.reservationId + '/consume', { reason: 'Synthetic installed part' }, randomUUID(), actor)).status).toBe(201);
  await transition('QUALITY_CHECK'); await transition('READY');
  expect((await post('/payments', { repairOrderId: order.id, amountMinor: 900, method: 'CASH' }, randomUUID(), actor)).status).toBe(201);
  expect((await h.call(actor, 'get', '/repairs/' + order.id + '/finances')).body.data).toMatchObject({ debtMinor: '0', paidMinor: '900' });
  const pdf = await h.call(actor, 'post', '/documents', { repairOrderId: order.id, type: 'DELIVERY', locale: 'ru' });
  expect(pdf.status).toBe(201);
  expect((await h.call(actor, 'get', '/documents/' + pdf.body.data.id + '/download')).status).toBe(200);
  const issued = await h.call(actor, 'post', '/repairs/' + order.id + '/tracking-links', {});
  expect(issued.status).toBe(201);
  const link = issued.body.data;
  await transition('DELIVERED');
  expect((await h.call(null, 'get', '/public/tracking/' + link.token)).body.data).toEqual({ orderNumber: order.number, status: 'DELIVERED', device: { type: 'Phone', manufacturer: 'Synthetic', model: 'Regression' } });
  const other = actor === h.actor ? h.foreign : h.actor;
  for (const suffix of ['', '/diagnostics', '/estimates', '/reservations', '/finances']) expect((await h.call(other, 'get', '/repairs/' + order.id + suffix)).status).toBe(404);
  expect((await h.call(other, 'get', '/documents/' + pdf.body.data.id + '/download')).status).toBe(404);
  expect((await h.call(actor, 'delete', '/repairs/' + order.id + '/tracking-links/' + link.token)).status).toBe(204);
  expect((await h.call(null, 'get', '/public/tracking/' + link.token)).status).toBe(404);
  expect((await h.call(actor, 'get', '/reports/financial')).body.data).toMatchObject({ revenueMinor: '900', costMinor: '101', grossProfitMinor: '799' });
  const stock = (await h.call(actor, 'get', '/reports/stock-reconciliation')).body.data.items.find(row => row.id === item.id);
  expect(stock).toMatchObject({ reconciled: true, ledgerQuantity: '0', ledgerReservedQuantity: '0' });
 }
}, 30000);
it('releases stock explicitly before cancellation and serializes refunds without changing earned revenue', async () => {
 const order = (await h.create({ preliminaryPriceMinor: 100 })).body.data, item = await part();
 const reservation = (await post('/inventory/' + item.id + '/reservations', { repairOrderId: order.id, quantity: 1 })).body.data;
 const transition = () => h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'CANCELLED' });
 expect((await transition()).body.error.code).toBe('ACTIVE_RESERVATIONS');
 expect((await post('/reservations/' + reservation.reservationId + '/release', { reason: 'Synthetic cancellation' })).status).toBe(201);
 expect((await transition()).status).toBe(200);
 const payment = (await post('/payments', { repairOrderId: order.id, amountMinor: 100, method: 'CASH' })).body.data;
 const body = { paymentId: payment.id, amountMinor: 60, reason: 'Synthetic refund' };
 const results = await Promise.all([post('/refunds', body), post('/refunds', body, randomUUID(), h.actor, h.restart(independent))]);
 expect(results.map(row => row.status).sort()).toEqual([201, 409]);
 expect(await h.prisma.refund.count({ where: { paymentId: payment.id } })).toBe(1);
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data).toMatchObject({ quantity: 1, reservedQuantity: 0, stockValueMinor: '101' });
 expect((await h.call(h.actor, 'get', '/reports/financial')).body.data).toMatchObject({ revenueMinor: '900', refundsMinor: '60' });
 expect((await post('/refunds', body, randomUUID(), h.foreign)).status).toBe(404);
 expect((await post('/payments', { repairOrderId: order.id, amountMinor: 1, method: 'CASH' }, randomUUID(), h.technician)).status).toBe(403);
});
it('requires reasoned workflow returns and rejects stale competing transitions', async () => {
 const s = estimateScenario(h), row = await s.draft(); await s.issue(row);
 expect((await s.transition(row.order.id, 'DIAGNOSIS')).status).toBe(400);
 expect((await s.transition(row.order.id, 'DIAGNOSIS', { reason: 'Synthetic clarification', expectedStatus: 'AWAITING_APPROVAL' })).status).toBe(200);
 expect((await s.transition(row.order.id, 'IN_REPAIR', { expectedStatus: 'AWAITING_APPROVAL' })).body.error.code).toBe('STATUS_CONFLICT');
 expect((await h.call(h.actor, 'get', '/repairs/' + row.order.id)).body.data.status).toBe('DIAGNOSIS');
});
it('replays payment after a committed response is lost over HTTP without duplicating ledger or audit', async () => {
 const order = (await h.create()).body.data, key = randomUUID();
 const upstream = h.app.listen(0, '127.0.0.1'); await once(upstream, 'listening');
 let lose = true;
 const proxy = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const response = await fetch('http://127.0.0.1:' + upstream.address().port + req.url, { method: req.method, headers: { authorization: req.headers.authorization, 'idempotency-key': req.headers['idempotency-key'], 'content-type': 'application/json' }, body: Buffer.concat(chunks) });
  const body = await response.text();
  if (lose) { lose = false; res.destroy(); return; }
  res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(body);
 });
 proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening');
 try {
  const client = createApiClient('http://127.0.0.1:' + proxy.address().port);
  const send = () => client.post('/api/v1/payments', { repairOrderId: order.id, amountMinor: 123, method: 'CASH' }, { headers: { Authorization: 'Bearer ' + h.actor.accessToken, 'Idempotency-Key': key } });
  await expect(send()).rejects.toMatchObject({ code: 'ECONNRESET' });
  expect((await send()).status).toBe(201);
  expect(await h.prisma.payment.count({ where: { repairOrderId: order.id } })).toBe(1);
  expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'PAYMENT_RECORDED' } })).toBe(1);
 } finally {
  proxy.closeAllConnections(); upstream.closeAllConnections();
  await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
 }
});
