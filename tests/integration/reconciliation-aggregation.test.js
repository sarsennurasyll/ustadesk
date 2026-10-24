import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { repairHarness } from './repair-workplace.js';
import { reconciliationFixture } from './reconciliation-fixture.js';
import { createReportService } from '../../services/api/src/modules/reports/service.js';
let h, fixture, empty;
const read = async (actor = h.actor, page = 1, pageSize = 20) => h.call(actor, 'get', `/reports/stock-reconciliation?page=${page}&pageSize=${pageSize}`);
const data = async () => { const r = await read(); expect(r.status).toBe(200); return r.body.data; };
beforeAll(async () => { h = await repairHarness(); fixture = await reconciliationFixture(h.prisma, h.actor); empty = await reconciliationFixture(h.prisma, h.actor, 1, 0); });
afterAll(async () => h?.close());
it('matches signed movement, consumed cost and active-reservation totals without join fanout', async () => {
 const result = await data(), expected = [...fixture.expected, ...empty.expected].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
 expect(result).toEqual({ items: expected, pagination: { page: 1, pageSize: 20, total: 7 } });
 expect(result.items.find(row => row.id === fixture.items[0].id)).toMatchObject({ ledgerQuantity: '6', ledgerValueMinor: '606', ledgerReservedQuantity: '1', reconciled: true });
 expect(result.items.find(row => row.id === empty.items[0].id)).toMatchObject({ ledgerQuantity: '0', ledgerValueMinor: '0', ledgerReservedQuantity: '0', reconciled: true });
});
it('preserves stable name/id pagination, total and empty out-of-range pages', async () => {
 const all = (await data()).items, collected = [];
 for (let page = 1; page <= 4; page++) {
  const r = await read(h.actor, page, 2); expect(r.status).toBe(200); expect(r.body.data.pagination).toEqual({ page, pageSize: 2, total: 7 });
  expect(r.body.data.items).toEqual(all.slice((page - 1) * 2, page * 2)); collected.push(...r.body.data.items.map(row => row.id));
 }
 expect(new Set(collected).size).toBe(7);
 expect((await read(h.actor, 5, 2)).body.data).toEqual({ items: [], pagination: { page: 5, pageSize: 2, total: 7 } });
});
it('isolates populated foreign history and retains server role/query restrictions', async () => {
 const before = await data(), foreign = await reconciliationFixture(h.prisma, h.foreign, 1, 11);
 expect((await read(h.foreign)).body.data.items).toEqual(foreign.expected);
 expect(await data()).toEqual(before);
 expect((await read(h.technician)).status).toBe(403);
 expect((await h.call(h.actor, 'get', '/reports/stock-reconciliation?organizationId=' + h.foreign.organization.id)).status).toBe(400);
 expect((await read(h.actor, 1, 101)).status).toBe(400);
 expect((await read()).headers['cache-control']).toBe('no-store');
});
it('reports all signed drift fields without silently repairing stored balances', async () => {
 const item = fixture.items[0];
 await h.prisma.inventoryItem.update({ where: { id: item.id }, data: { quantity: item.quantity + 2, reservedQuantity: item.reservedQuantity + 1, stockValueMinor: String(BigInt(item.stockValueMinor) + 7n) } });
 const result = (await data()).items.find(row => row.id === item.id);
 expect(result).toMatchObject({ quantityDelta: '2', reservedDelta: '1', valueDeltaMinor: '7', ledgerQuantity: '6', ledgerValueMinor: '606', reconciled: false });
 const stored = await h.prisma.inventoryItem.findUnique({ where: { id: item.id } });
 expect(stored.quantity).toBe(item.quantity + 2); expect(stored.stockValueMinor.toString()).toBe('613'); expect(stored.reservedQuantity).toBe(2);
});
const movement = (item, quantity, valueDeltaMinor) => ({ organizationId: h.actor.organization.id, inventoryItemId: item.id, actorId: h.actor.membership.id, type: 'RECEIPT', quantity, reason: 'Synthetic reconciliation receipt', unitCostMinor: '101', valueDeltaMinor, balanceQuantity: item.quantity + quantity, balanceValueMinor: String(BigInt(item.stockValueMinor) + BigInt(valueDeltaMinor)), requestKey: randomUUID(), fingerprint: 'synthetic-reconciliation' });
it('keeps aggregate values above JS safe integer exact and exposes negative drift', async () => {
 const item = await h.prisma.inventoryItem.create({ data: { organizationId: h.actor.organization.id, name: 'ZZ Synthetic precision', sku: randomUUID(), quantity: 1, purchasePriceMinor: '101', salePriceMinor: '200', stockValueMinor: '1' } });
 // Deliberate persisted drift: legal Decimal entries exceed the current balance.
 for (let i = 0; i < 2; i++) await h.prisma.stockMovement.create({ data: { ...movement(item, 1, '9999999999999999'), balanceValueMinor: '1' } });
 const row = (await data()).items.find(row => row.id === item.id);
 expect(row.ledgerValueMinor).toBe('19999999999999998'); expect(row.valueDeltaMinor).toBe('-19999999999999997');
 expect(row.quantityDelta).toBe('-1'); expect(row.reconciled).toBe(false);
});
it('returns only scalar page rows and bounded aggregates instead of nested history objects', async () => {
 const captured = [];
 const traced = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if ((model === 'InventoryItem' && operation === 'findMany') || (!model && operation === '$queryRaw')) captured.push({ model, operation, result });
  return result;
 } } });
 const result = await createReportService(traced, process.env.JWT_ACCESS_SECRET).reconciliation('Bearer ' + h.actor.accessToken, { page: 2, pageSize: 2 });
 expect(result.items).toHaveLength(2); expect(captured).toHaveLength(2);
 for (const call of captured) { expect(call.result).toHaveLength(2); for (const row of call.result) { expect(row).not.toHaveProperty('movements'); expect(row).not.toHaveProperty('reservations'); } }
 expect(captured[1].operation).toBe('$queryRaw');
 expect(captured[1].result.map(row => row.id).sort()).toEqual(result.items.map(row => row.id).sort());
});
it('does not include rolled-back movements or changes in stored balances', async () => {
 const before = await data(), item = fixture.items[1];
 await expect(h.prisma.$transaction(async tx => {
  await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: { increment: 2 }, stockValueMinor: { increment: '202' } } });
  await tx.stockMovement.create({ data: movement(item, 2, '202') }); throw new Error('Synthetic rollback');
 })).rejects.toThrow('Synthetic rollback');
 expect(await data()).toEqual(before);
});
it('keeps the page, aggregate and count in one snapshot across an independent writer commit', async () => {
 const before = await data(), item = fixture.items[1];
 let ready, release, armed = true;
 const entered = new Promise(resolve => { ready = resolve; }), resume = new Promise(resolve => { release = resolve; });
 const traced = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'InventoryItem' && operation === 'findMany' && armed) { armed = false; ready(); await resume; }
  return result;
 } } });
 const reading = createReportService(traced, process.env.JWT_ACCESS_SECRET).reconciliation('Bearer ' + h.actor.accessToken, { page: 1, pageSize: 20 });
 try {
  await Promise.race([entered, reading.then(() => { throw new Error('Expected a paused page read'); })]);
  await h.prisma.$transaction(async tx => {
   await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: { increment: 2 }, stockValueMinor: { increment: '202' } } });
   await tx.stockMovement.create({ data: movement(item, 2, '202') });
   await tx.inventoryItem.create({ data: { organizationId: h.actor.organization.id, name: 'ZZZ Synthetic concurrent item', sku: randomUUID(), purchasePriceMinor: '0', salePriceMinor: '0' } });
  });
 } finally { release(); }
 expect(await reading).toEqual(before);
 const after = await data(), row = after.items.find(row => row.id === item.id);
 expect(after.pagination.total).toBe(before.pagination.total + 1);
 expect(row).toMatchObject({ quantity: 8, ledgerQuantity: '8', stockValueMinor: '808', ledgerValueMinor: '808', reconciled: true });
});
