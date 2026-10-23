import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { createStockService } from '../../services/api/src/modules/stock-movements/service.js';
import { repairHarness } from '../integration/repair-workplace.js';
let h;
beforeAll(async () => { h = await repairHarness(); });
afterAll(async () => h?.close());
const create = async (extra = {}) => h.call(h.actor, 'post', '/inventory', { name: 'Synthetic part', sku: randomUUID(), quantity: 0, purchasePriceMinor: 101, salePriceMinor: 200, minimumQuantity: 1, ...extra });
const move = (item, extra = {}) => ({ inventoryItemId: item.id, type: 'RECEIPT', quantity: 1, reason: 'Synthetic receipt', ...extra });
const post = (actor, input, key = randomUUID(), target) => h.call(actor, 'post', '/stock-movements', input, target).set('Idempotency-Key', key);
it('persists catalog, tenant supplier, bounded search and minimum alerts', async () => {
 const supplier = (await h.call(h.actor, 'post', '/suppliers', { name: 'Synthetic supplier' })).body.data;
 const response = await create({ supplierId: supplier.id });
 expect(response.status).toBe(201);
 const item = response.body.data;
 expect(item.quantity).toBe(0);
 expect(item.stockValueMinor).toBe('0');
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id, undefined, h.restart(h.prisma))).body.data.supplier.id).toBe(supplier.id);
 const list = await h.call(h.actor, 'get', '/inventory?search=' + item.sku + '&lowStock=true');
 expect(list.body.data.items.map(row => row.id)).toEqual([item.id]);
 expect((await create({ sku: item.sku })).body.error.code).toBe('SKU_EXISTS');
 expect((await h.call(h.actor, 'get', '/inventory?pageSize=101')).status).toBe(400);
 expect((await h.call(h.foreign, 'get', '/suppliers')).body.data.items).toEqual([]);
});
it('serializes independent concurrent retries with original result and conflicts changed payload', async () => {
 const item = (await create()).body.data, input = move(item, { quantity: 3 }), key = randomUUID();
 const responses = await Promise.all([post(h.actor, input, key), post(h.actor, input, key, h.restart(h.prisma))]);
 expect(responses.map(row => row.status)).toEqual([201, 201]);
 expect(responses[0].body.data.id).toBe(responses[1].body.data.id);
 expect((await post(h.actor, { ...input, reason: 'Changed' }, key)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
 expect((await post(h.actor, { ...input, quantity: 4 }, key)).status).toBe(409);
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data).toMatchObject({ quantity: 3, availableQuantity: 3, stockValueMinor: '303' });
 expect(await h.prisma.stockMovement.count({ where: { inventoryItemId: item.id } })).toBe(1);
 expect((await post(h.actor, input, key)).body.data).toEqual(responses[0].body.data);
});
it('uses exact carrying value and prevents concurrent negative stock with no failed ledger effect', async () => {
 const item = (await create()).body.data;
 await post(h.actor, move(item, { quantity: 2, unitCostMinor: 100 }));
 await post(h.actor, move(item, { unitCostMinor: 101 }));
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data.stockValueMinor).toBe('301');
 const input = move(item, { type: 'ADJUSTMENT', quantity: -2, reason: 'Synthetic correction' });
 const results = await Promise.all([post(h.actor, input), post(h.actor, input, randomUUID(), h.restart(h.prisma))]);
 expect(results.map(row => row.status).sort()).toEqual([201, 409]);
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data).toMatchObject({ quantity: 1, stockValueMinor: '101' });
 const history = await h.call(h.actor, 'get', '/stock-movements?inventoryItemId=' + item.id);
 expect(history.body.data.pagination.total).toBe(3);
 expect(history.body.data.items.reduce((sum, row) => sum + BigInt(row.valueDeltaMinor), 0n)).toBe(101n);
 await post(h.actor, { ...input, quantity: -1 });
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data).toMatchObject({ quantity: 0, stockValueMinor: '0' });
});
it('rejects malformed fields, missing keys, foreign IDs and technician writes', async () => {
 const item = (await create()).body.data;
 for (const extra of [{ quantity: -1 }, { quantity: 0 }, { reason: ' ' }, { unitCostMinor: 1.5 }, { organizationId: h.foreign.organization.id }]) expect((await post(h.actor, move(item, extra))).status).toBe(400);
 expect((await h.call(h.actor, 'post', '/stock-movements', move(item))).status).toBe(400);
 expect((await post(h.foreign, move(item))).status).toBe(404);
 expect((await h.call(h.foreign, 'get', '/inventory/' + item.id)).status).toBe(404);
 expect((await h.call(h.foreign, 'get', '/stock-movements?inventoryItemId=' + item.id)).status).toBe(404);
 expect((await post(h.technician, move(item))).status).toBe(403);
 expect((await h.call(h.technician, 'get', '/inventory/' + item.id)).status).toBe(200);
 expect((await h.call(null, 'get', '/inventory')).status).toBe(401);
 const foreignSupplier = (await h.call(h.foreign, 'post', '/suppliers', { name: 'Foreign synthetic supplier' })).body.data;
 expect((await create({ supplierId: foreignSupplier.id })).status).toBe(404);
 expect((await create({ quantity: 1 })).status).toBe(400);
 expect(await h.prisma.stockMovement.count({ where: { inventoryItemId: item.id } })).toBe(0);
});
it('enforces immutable ledger, tenant constraints and rolls back failed transactions', async () => {
 const item = (await create()).body.data;
 const movement = (await post(h.actor, move(item))).body.data;
 expect((await h.call(h.actor, 'delete', '/stock-movements/' + movement.id)).status).toBe(404);
 expect((await h.call(h.actor, 'put', '/stock-movements/' + movement.id, { reason: 'Mutation' })).status).toBe(404);
 await expect(h.prisma.inventoryItem.update({ where: { id: item.id }, data: { quantity: -1 } })).rejects.toThrow();
 await expect(h.prisma.$transaction(async tx => {
  await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: 10, stockValueMinor: '1010' } });
  await tx.stockMovement.create({ data: { ...movement, id: randomUUID(), createdAt: new Date(), organizationId: h.foreign.organization.id, requestKey: randomUUID() } });
 })).rejects.toThrow();
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data).toMatchObject({ quantity: 1, stockValueMinor: '101' });
 // Call the real domain operation with an invalid reason to force the ledger
 // CHECK to fail after the balance UPDATE, proving service-level rollback.
 await expect(createStockService(h.prisma, process.env.JWT_ACCESS_SECRET).create('Bearer ' + h.actor.accessToken, move(item, { reason: '' }), randomUUID())).rejects.toThrow();
 expect((await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data).toMatchObject({ quantity: 1, stockValueMinor: '101' });
 expect(await h.prisma.stockMovement.count({ where: { inventoryItemId: item.id } })).toBe(1);
 expect((await h.call(h.actor, 'patch', '/stock-movements/' + movement.id, { reason: 'Mutation' })).status).toBe(404);
 expect((await h.call(h.actor, 'get', '/stock-movements?inventoryItemId=' + item.id)).body.data.items[0].reason).toBe(movement.reason);
});
