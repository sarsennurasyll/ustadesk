import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { reportScenario } from '../integration/report-scenario.js';
let h, s;
beforeAll(async () => { h = await repairHarness(); s = reportScenario(h); });
afterAll(async () => h?.close());
it('separates advances, WIP, delivered revenue, debt and historical cost', async () => {
 const row = await s.fixture();
 await s.post('/reservations/' + row.reservation.reservationId + '/consume', { reason: 'Synthetic installed part' });
 expect((await s.financial()).body.data).toMatchObject({ revenueMinor: '0', workInProgressCostMinor: '101', receiptsMinor: '500', debtMinor: '400' });
 await s.deliver(row.order);
 expect((await s.financial()).body.data).toMatchObject({ revenueMinor: '900', costMinor: '101', grossProfitMinor: '799', receiptsMinor: '500', debtMinor: '400' });
 // The catalog currently has no edit HTTP endpoint. Change the real persisted
 // catalog price directly to prove that reports use the saved consumption cost.
 const repriced = await h.prisma.inventoryItem.update({ where: { id: row.item.id }, data: { purchasePriceMinor: '999' } });
 expect(repriced.purchasePriceMinor.toString()).toBe('999');
 expect((await s.financial()).body.data.costMinor).toBe('101');
});
it('reconciles movement and consumption journals and detects real drift without fixing data', async () => {
 const row = await s.fixture();
 const read = async () => (await s.stock()).body.data.items.find(item => item.id === row.item.id);
 expect(await read()).toMatchObject({ reconciled: true, ledgerQuantity: '3', ledgerReservedQuantity: '1', ledgerValueMinor: '303' });
 await s.post('/reservations/' + row.reservation.reservationId + '/consume', { reason: 'Synthetic use' });
 expect(await read()).toMatchObject({ reconciled: true, ledgerQuantity: '2', ledgerReservedQuantity: '0', ledgerValueMinor: '202' });
 await h.prisma.inventoryItem.update({ where: { id: row.item.id }, data: { quantity: 3 } });
 expect(await read()).toMatchObject({ reconciled: false, quantityDelta: '1' });
 expect((await h.prisma.inventoryItem.findUnique({ where: { id: row.item.id } })).quantity).toBe(3);
});
it('enforces membership, empty foreign scope, strict query and pagination', async () => {
 expect((await s.financial(h.technician)).status).toBe(403);
 expect((await s.stock(h.technician)).status).toBe(403);
 expect((await s.financial(h.foreign)).body.data).toMatchObject({ revenueMinor: '0', receiptsMinor: '0', debtMinor: '0' });
 expect((await s.stock(h.foreign)).body.data.items).toEqual([]);
 expect((await h.call(h.actor, 'get', '/reports/financial?organizationId=' + h.foreign.organization.id)).status).toBe(400);
 expect((await h.call(h.actor, 'get', '/reports/stock-reconciliation?pageSize=101')).status).toBe(400);
 expect((await h.call(h.actor, 'get', '/reports/stock-reconciliation?pageSize=1')).body.data.items).toHaveLength(1);
 expect((await s.financial()).headers['cache-control']).toBe('no-store');
});
it('refund retry changes cash and debt once without changing earned revenue', async () => {
 const row = await s.fixture();
 await s.post('/reservations/' + row.reservation.reservationId + '/release', { reason: 'Synthetic unused part' });
 await s.deliver(row.order);
 const before = (await s.financial()).body.data;
 const body = { paymentId: row.payment.id, amountMinor: 100, reason: 'Synthetic refund' };
 const refund = await s.post('/refunds', body);
 expect(refund.status).toBe(201);
 expect((await s.post('/refunds', body, refund.body.data.requestKey)).body.data).toEqual(refund.body.data);
 const after = (await s.financial()).body.data;
 expect(after.revenueMinor).toBe(before.revenueMinor);
 expect(BigInt(after.refundsMinor) - BigInt(before.refundsMinor)).toBe(100n);
 expect(BigInt(after.debtMinor) - BigInt(before.debtMinor)).toBe(100n);
 expect(BigInt(before.netCashMinor) - BigInt(after.netCashMinor)).toBe(100n);
});
