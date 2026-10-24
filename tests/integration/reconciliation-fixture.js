import { randomUUID } from 'node:crypto';

// Real additive test journals, with signed adjustments and reservation histories.
export async function reconciliationFixture(db, actor, itemCount = 6, cycles = 2) {
 const organizationId = actor.organization.id, actorId = actor.membership.id;
 const customer = await db.customer.create({ data: { organizationId, name: 'Synthetic reconciliation', phone: '+12025550195' } });
 const device = await db.device.create({ data: { organizationId, customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Reconciliation' } });
 const order = await db.repairOrder.create({ data: { organizationId, customerId: customer.id, deviceId: device.id, requestId: randomUUID(), fingerprint: 'synthetic-reconciliation', number: 'S' + randomUUID().replaceAll('-', '').slice(0, 14), reportedIssue: 'Synthetic stock history' } });
 const items = [], movements = [], reservations = [], operations = [], expected = [];
 const entry = () => ({ id: randomUUID(), organizationId, actorId, requestKey: randomUUID(), fingerprint: 'synthetic-reconciliation', reason: 'Synthetic stock entry' });
 for (let i = 0; i < itemCount; i++) {
  const id = randomUUID(), quantity = 3 * cycles, reservedQuantity = cycles ? 1 : 0, stockValueMinor = String(303 * cycles);
  const item = { id, organizationId, name: 'Synthetic stock ' + String(i).padStart(5, '0'), sku: randomUUID(), purchasePriceMinor: '101', salePriceMinor: '200', quantity, reservedQuantity, stockValueMinor };
  items.push(item);
  for (let j = 0; j < cycles; j++) {
   movements.push({ ...entry(), inventoryItemId: id, type: 'RECEIPT', quantity: 5, unitCostMinor: '101', valueDeltaMinor: '505', balanceQuantity: 3 * j + 5, balanceValueMinor: String(303 * j + 505) }, { ...entry(), inventoryItemId: id, type: 'ADJUSTMENT', quantity: -1, unitCostMinor: '101', valueDeltaMinor: '-101', balanceQuantity: 3 * j + 4, balanceValueMinor: String(303 * j + 404) });
   for (const action of ['CONSUME', 'RELEASE']) {
    const reservationId = randomUUID();
    reservations.push({ id: reservationId, organizationId, inventoryItemId: id, repairOrderId: order.id, quantity: 1, status: action === 'CONSUME' ? 'CONSUMED' : 'RELEASED' });
    operations.push({ ...entry(), reservationId, action: 'RESERVE', valueDeltaMinor: '0' }, { ...entry(), reservationId, action, valueDeltaMinor: action === 'CONSUME' ? '-101' : '0' });
   }
  }
  if (reservedQuantity) {
   const reservationId = randomUUID();
   reservations.push({ id: reservationId, organizationId, inventoryItemId: id, repairOrderId: order.id, quantity: 1, status: 'RESERVED' });
   operations.push({ ...entry(), reservationId, action: 'RESERVE', valueDeltaMinor: '0' });
  }
  expected.push({ id, name: item.name, sku: item.sku, quantity, reservedQuantity, stockValueMinor, ledgerQuantity: String(quantity), ledgerValueMinor: stockValueMinor, ledgerReservedQuantity: String(reservedQuantity), quantityDelta: '0', valueDeltaMinor: '0', reservedDelta: '0', reconciled: true });
 }
 for (const [model, data] of [['inventoryItem', items], ['stockMovement', movements], ['stockReservation', reservations], ['reservationOperation', operations]]) for (let i = 0; i < data.length; i += 500) await db[model].createMany({ data: data.slice(i, i + 500) });
 return { expected, items, order };
}
