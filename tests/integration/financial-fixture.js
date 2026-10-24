import { randomUUID } from 'node:crypto';

// Additive synthetic journal fixture for exact report comparisons/load checks.
// No updates/deletes of existing ledger rows, no production connection fallback.
export async function financialFixture(db, actor, count = 48) {
 const organizationId = actor.organization.id, actorId = actor.membership.id;
 const customer = await db.customer.create({ data: { organizationId, name: 'Synthetic financial fixture', phone: '+12025550196' } });
 const device = await db.device.create({ data: { organizationId, customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Financial' } });
 const item = await db.inventoryItem.create({ data: { organizationId, name: 'Synthetic financial part', sku: randomUUID(), purchasePriceMinor: '101', salePriceMinor: '200' } });
 const data = { repairOrder: [], estimate: [], payment: [], refund: [], repairDiscount: [], stockReservation: [], reservationOperation: [] }, expected = [];
 const entry = () => ({ organizationId, actorId, requestKey: randomUUID(), fingerprint: 'synthetic-financial', reason: 'Synthetic journal entry' });
 for (let i = 0; i < count; i++) {
  const id = randomUUID(), status = ['ACCEPTED', 'DELIVERED', 'CANCELLED', 'DECLINED', 'READY', 'IN_REPAIR', 'DELIVERED'][i % 7];
  const price = i % 5 === 0 ? null : i % 7 === 0 ? '9999999999999999' : '10001';
  data.repairOrder.push({ id, organizationId, customerId: customer.id, deviceId: device.id, requestId: randomUUID(), fingerprint: 'synthetic-financial', number: 'F' + randomUUID().replaceAll('-', '').slice(0, 14), reportedIssue: 'Synthetic financial workload', status, preliminaryPriceMinor: price });
  if (i % 4 === 0) for (const version of [1, 2]) data.estimate.push({ id: randomUUID(), organizationId, repairOrderId: id, actorId, requestId: randomUUID(), fingerprint: 'synthetic-financial', version, risk: '', expiresAt: new Date('2030-01-01T00:00:00Z'), totalMinor: version === 1 ? '20000' : '30001' });
  const currentPrice = i % 4 === 0 ? '30001' : price;
  if (i % 2 === 0) {
   const paymentId = randomUUID();
   data.payment.push({ ...entry(), id: paymentId, repairOrderId: id, amountMinor: '5000', method: 'CASH' }, { ...entry(), id: randomUUID(), repairOrderId: id, amountMinor: '7000', method: 'BANK_TRANSFER' });
   for (const amountMinor of ['11', '23']) data.refund.push({ ...entry(), id: randomUUID(), repairOrderId: id, paymentId, amountMinor });
  }
  const discounted = currentPrice !== null && i % 3 !== 0;
  if (discounted) for (const amountMinor of ['29', '101']) data.repairDiscount.push({ ...entry(), id: randomUUID(), repairOrderId: id, amountMinor });
  if (i % 3 !== 0) for (const [action, cost] of [['CONSUME', '101'], ['CONSUME', '202'], ['RELEASE', '0']]) {
   const reservationId = randomUUID();
   data.stockReservation.push({ id: reservationId, organizationId, repairOrderId: id, inventoryItemId: item.id, quantity: 1, status: action === 'CONSUME' ? 'CONSUMED' : 'RELEASED' });
   data.reservationOperation.push({ ...entry(), id: randomUUID(), reservationId, action: 'RESERVE', valueDeltaMinor: '0' }, { ...entry(), id: randomUUID(), reservationId, action, valueDeltaMinor: '-' + cost });
  }
  expected.push({ id, status, price: currentPrice, discounts: discounted ? '130' : '0', payments: i % 2 === 0 ? '12000' : '0', refunds: i % 2 === 0 ? '34' : '0', cost: i % 3 !== 0 ? '303' : '0' });
 }
 for (const [model, rows] of Object.entries(data)) for (let i = 0; i < rows.length; i += 500) await db[model].createMany({ data: rows.slice(i, i + 500) });
 return { expected, data, customer, device, item };
}
