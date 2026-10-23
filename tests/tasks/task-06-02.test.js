import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { testClient } from '../integration/database.js';
import { createReservationService } from '../../services/api/src/modules/inventory/reservations.js';
let h, independent;
beforeAll(async () => { h = await repairHarness(); independent = testClient(); });
afterAll(async () => { await independent?.$disconnect(); await h?.close(); });
async function fixture() {
 const item = (await h.call(h.actor, 'post', '/inventory', { name: 'Synthetic reservation part', sku: randomUUID(), purchasePriceMinor: 101, salePriceMinor: 200 })).body.data;
 await h.call(h.actor, 'post', '/stock-movements', { inventoryItemId: item.id, type: 'RECEIPT', quantity: 1, reason: 'Synthetic receipt' }).set('Idempotency-Key', randomUUID());
 const order = (await h.create({ assignedMemberId: h.member.id })).body.data;
 return { item, order };
}
const post = (actor, path, body, key = randomUUID(), app) => h.call(actor, 'post', path, body, app).set('Idempotency-Key', key);
const reserve = (item, order, actor = h.actor, key = randomUUID(), app) => post(actor, '/inventory/' + item.id + '/reservations', { repairOrderId: order.id, quantity: 1 }, key, app);
const balance = async item => (await h.call(h.actor, 'get', '/inventory/' + item.id)).body.data;
it('serializes two orders for last part and reconciles persisted balances', async () => {
 const { item, order } = await fixture(), second = (await h.create()).body.data;
 const results = await Promise.all([reserve(item, order), reserve(item, second, h.actor, randomUUID(), h.restart(independent))]);
 expect(results.map(r => r.status).sort()).toEqual([201, 409]);
 expect(await balance(item)).toMatchObject({ quantity: 1, reservedQuantity: 1, availableQuantity: 0 });
 expect(await h.prisma.stockReservation.count({ where: { inventoryItemId: item.id, status: 'RESERVED' } })).toBe(1);
 expect((await post(h.actor, '/stock-movements', { inventoryItemId: item.id, type: 'ADJUSTMENT', quantity: -1, reason: 'Cannot remove reserved stock' })).status).toBe(409);
});
it('replays reserve and consume without duplicate effects and rejects changed keys', async () => {
 const { item, order } = await fixture(), key = randomUUID();
 const first = await reserve(item, order, h.technician, key);
 expect(first.status).toBe(201);
 expect((await reserve(item, order, h.technician, key)).body.data).toEqual(first.body.data);
 expect((await post(h.technician, '/inventory/' + item.id + '/reservations', { repairOrderId: order.id, quantity: 2 }, key)).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
 const id = first.body.data.reservationId, consumeKey = randomUUID(), path = '/reservations/' + id + '/consume', input = { reason: 'Installed synthetic part' };
 const results = await Promise.all([post(h.technician, path, input, consumeKey), post(h.technician, path, input, consumeKey, h.restart(independent))]);
 expect(results.map(r => r.status)).toEqual([201, 201]);
 expect(results[0].body.data).toEqual(results[1].body.data);
 expect(results[0].body.data.valueDeltaMinor).toBe('-101');
 expect((await post(h.actor, path, input)).status).toBe(409);
 expect((await post(h.actor, '/reservations/' + id + '/release', input)).status).toBe(409);
 expect(await balance(item)).toMatchObject({ quantity: 0, reservedQuantity: 0, availableQuantity: 0, stockValueMinor: '0' });
 expect(await h.prisma.reservationOperation.count({ where: { reservationId: id } })).toBe(2);
 expect((await reserve(item, order, h.technician, key)).body.data).toEqual(first.body.data);
});
it('requires explicit release before cancellation and prevents double release', async () => {
 const { item, order } = await fixture(), first = await reserve(item, order), id = first.body.data.reservationId;
 expect((await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'CANCELLED' })).body.error.code).toBe('ACTIVE_RESERVATIONS');
 const key = randomUUID(), path = '/reservations/' + id + '/release', body = { reason: 'Order cancelled' };
 const release = await post(h.actor, path, body, key);
 expect(release.status).toBe(201);
 expect((await post(h.actor, path, body, key)).body.data).toEqual(release.body.data);
 expect((await post(h.actor, path, body)).status).toBe(409);
 expect((await h.call(h.actor, 'post', '/repairs/' + order.id + '/transitions', { status: 'CANCELLED' })).status).toBe(200);
 expect((await reserve(item, order)).status).toBe(409);
 expect(await balance(item)).toMatchObject({ quantity: 1, reservedQuantity: 0, availableQuantity: 1, stockValueMinor: '101' });
});
it('commits only one concurrent finalization and serializes cancellation against reserve', async () => {
 const { item, order } = await fixture();
 const first = await reserve(item, order), id = first.body.data.reservationId;
 const results = await Promise.all([
  post(h.actor, '/reservations/' + id + '/consume', { reason: 'Installed synthetic part' }),
  post(h.actor, '/reservations/' + id + '/release', { reason: 'Unused synthetic part' }, randomUUID(), h.restart(independent)),
 ]);
 expect(results.map(r => r.status).sort()).toEqual([201, 409]);
 const finalized = await h.prisma.stockReservation.findUnique({ where: { id } });
 const consumed = finalized.status === 'CONSUMED';
 expect(['CONSUMED', 'RELEASED']).toContain(finalized.status);
 expect(await balance(item)).toMatchObject({ quantity: consumed ? 0 : 1, reservedQuantity: 0, availableQuantity: consumed ? 0 : 1, stockValueMinor: consumed ? '0' : '101' });
 expect(await h.prisma.reservationOperation.count({ where: { reservationId: id } })).toBe(2);
 const next = await fixture();
 const race = await Promise.all([
  reserve(next.item, next.order),
  h.call(h.actor, 'post', '/repairs/' + next.order.id + '/transitions', { status: 'CANCELLED' }, h.restart(independent)),
 ]);
 expect([[201, 409], [409, 200]]).toContainEqual(race.map(r => r.status));
 const persisted = await h.prisma.repairOrder.findUnique({ where: { id: next.order.id } });
 const active = await h.prisma.stockReservation.count({ where: { repairOrderId: next.order.id, status: 'RESERVED' } });
 expect(persisted.status === 'CANCELLED' ? active === 0 : active === 1).toBe(true);
 expect((await balance(next.item)).reservedQuantity).toBe(active);
});
it('enforces tenant, assigned technician, validation and transaction rollback', async () => {
 const { item, order } = await fixture(), unassigned = (await h.create()).body.data;
 expect((await reserve(item, order, h.foreign)).status).toBe(404);
 expect((await reserve(item, unassigned, h.technician)).status).toBe(404);
 expect((await post(h.actor, '/inventory/' + item.id + '/reservations', { repairOrderId: order.id, quantity: 0 })).status).toBe(400);
 expect((await h.call(h.actor, 'post', '/inventory/' + item.id + '/reservations', { repairOrderId: order.id, quantity: 1 })).status).toBe(400);
 await expect(createReservationService(h.prisma, process.env.JWT_ACCESS_SECRET).mutate('Bearer ' + h.actor.accessToken, 'RESERVE', item.id, { repairOrderId: order.id, quantity: 1, reason: '' }, randomUUID())).rejects.toThrow();
 expect(await balance(item)).toMatchObject({ reservedQuantity: 0, availableQuantity: 1 });
 expect(await h.prisma.stockReservation.count({ where: { inventoryItemId: item.id } })).toBe(0);
 const first = await reserve(item, order), id = first.body.data.reservationId;
 await expect(createReservationService(h.prisma, process.env.JWT_ACCESS_SECRET).mutate('Bearer ' + h.actor.accessToken, 'CONSUME', id, { reason: '' }, randomUUID())).rejects.toThrow();
 expect(await balance(item)).toMatchObject({ quantity: 1, reservedQuantity: 1, stockValueMinor: '101' });
 expect((await h.prisma.stockReservation.findUnique({ where: { id } })).status).toBe('RESERVED');
 expect(await h.prisma.reservationOperation.count({ where: { reservationId: id } })).toBe(1);
 expect((await post(h.foreign, '/reservations/' + id + '/consume', { reason: 'Foreign' })).status).toBe(404);
 expect((await h.call(h.foreign, 'get', '/repairs/' + order.id + '/reservations')).status).toBe(404);
 expect((await h.call(h.technician, 'get', '/repairs/' + order.id + '/reservations')).body.data.items[0]).toMatchObject({ id, item: { name: item.name, sku: item.sku } });
 await expect(h.prisma.inventoryItem.update({ where: { id: item.id }, data: { reservedQuantity: 2 } })).rejects.toThrow();
});
