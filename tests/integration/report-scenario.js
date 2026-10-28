import { randomUUID } from 'node:crypto';
export function reportScenario(h) {
 const post = (path, body, key = randomUUID(), actor = h.actor, app) => h.call(actor, 'post', path, body, app).set('Idempotency-Key', key);
 const financial = async (actor = h.actor) => h.call(actor, 'get', '/reports/financial');
 const stock = async (actor = h.actor) => h.call(actor, 'get', '/reports/stock-reconciliation');
 async function fixture() {
  const order = (await h.create({ preliminaryPriceMinor: 1001 })).body.data;
  const item = (await h.call(h.actor, 'post', '/inventory', { name: 'Synthetic report part', sku: randomUUID(), purchasePriceMinor: 101, salePriceMinor: 200 })).body.data;
  await post('/stock-movements', { inventoryItemId: item.id, type: 'RECEIPT', quantity: 3, reason: 'Synthetic receipt' });
  const reservation = (await post('/inventory/' + item.id + '/reservations', { repairOrderId: order.id, quantity: 1 })).body.data;
  const payment = (await post('/payments', { repairOrderId: order.id, amountMinor: 500, method: 'CASH' })).body.data;
  await post('/discounts', { repairOrderId: order.id, amountMinor: 101, reason: 'Synthetic discount' });
  return { order, item, reservation, payment };
 }
 async function deliver(order) {
  for (const status of ['DIAGNOSIS', 'AWAITING_APPROVAL', 'IN_REPAIR', 'QUALITY_CHECK', 'READY', 'DELIVERED']) {
   const response = await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status, ...(status === 'DELIVERED' ? { reason: 'Synthetic owner-authorized delivery with remaining debt' } : {}) });
   if (response.status !== 200) throw new Error('Delivery transition failed: ' + response.body.error?.code);
  }
 }
 return { post, financial, stock, fixture, deliver };
}
