import { beforeAll, afterAll, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { repairHarness } from './repair-workplace.js';
import { financialFixture } from './financial-fixture.js';
import { createReportService, financialTotals } from '../../services/api/src/modules/reports/service.js';
let h, fixture;
const response = async (actor = h.actor) => h.call(actor, 'get', '/reports/financial');
const report = async () => { const r = await response(); expect(r.status).toBe(200); return r.body.data; };
beforeAll(async () => { h = await repairHarness(); fixture = await financialFixture(h.prisma, h.actor); });
afterAll(async () => h?.close());
it('keeps the exact empty report contract and server-side role/query validation', async () => {
 const empty = await response(h.foreign);
 expect(empty.status).toBe(200);
 expect(empty.body.data).toEqual({ currency: 'KZT', scope: 'LIFETIME', model: 'DELIVERED_REVENUE_PARTS_COST', ...financialTotals([]) });
 expect((await response(h.technician)).status).toBe(403);
 expect((await h.call(h.actor, 'get', '/reports/financial?organizationId=' + h.foreign.organization.id)).status).toBe(400);
 expect(empty.headers['cache-control']).toBe('no-store');
});
it('matches exact per-order semantics with multiple journal entries and latest/null prices', async () => {
 const data = await report();
 expect(data).toEqual({ currency: 'KZT', scope: 'LIFETIME', model: 'DELIVERED_REVENUE_PARTS_COST', ...financialTotals(fixture.expected) });
 expect(BigInt(data.debtMinor)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
 expect(BigInt(data.creditMinor)).toBeGreaterThan(0n);
 expect(BigInt(data.workInProgressCostMinor)).toBeGreaterThan(0n);
 expect(data.grossProfitMinor).toBe((BigInt(data.revenueMinor) - BigInt(data.costMinor)).toString());
 for (const [key, value] of Object.entries(data)) if (key.endsWith('Minor')) expect(value).toMatch(/^-?\d+$/);
});
it('never adds foreign journals, orders, prices or costs to an authenticated tenant', async () => {
 const before = await report(), foreign = await financialFixture(h.prisma, h.foreign, 14);
 expect((await response(h.foreign)).body.data).toEqual({ currency: 'KZT', scope: 'LIFETIME', model: 'DELIVERED_REVENUE_PARTS_COST', ...financialTotals(foreign.expected) });
 expect(await report()).toEqual(before);
 expect((await h.call(h.actor, 'get', '/reports/financial?organizationId=' + h.foreign.organization.id)).status).toBe(400);
});
it('returns one SQL aggregate row instead of materializing the order/ledger history in Node', async () => {
 const returned = [];
 const traced = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if ((model === 'RepairOrder' && operation === 'findMany') || (!model && operation === '$queryRaw')) returned.push({ model, operation, count: result.length });
  return result;
 } } });
 const data = await createReportService(traced, process.env.JWT_ACCESS_SECRET).financial('Bearer ' + h.actor.accessToken);
 expect(data.debtMinor).toBe(financialTotals(fixture.expected).debtMinor);
 expect(returned).toHaveLength(1);
 expect(returned[0]).toMatchObject({ operation: '$queryRaw', count: 1 });
 expect(returned.some(row => row.model === 'RepairOrder')).toBe(false);
});
const payment = (order, amount) => ({ organizationId: h.actor.organization.id, repairOrderId: order.id, actorId: h.actor.membership.id, requestKey: randomUUID(), fingerprint: 'synthetic-financial', amountMinor: amount, method: 'CASH', reason: 'Synthetic report isolation' });
it('does not include a rolled-back ledger entry and leaves the immutable journal intact', async () => {
 const before = await report(), entry = payment(fixture.expected[1], '137');
 await expect(h.prisma.$transaction(async tx => { await tx.payment.create({ data: entry }); throw new Error('Synthetic rollback'); })).rejects.toThrow('Synthetic rollback');
 expect(await h.prisma.payment.count({ where: { organizationId: entry.organizationId, requestKey: entry.requestKey } })).toBe(0);
 expect(await report()).toEqual(before);
});
it('sees both payments of a concurrent atomic commit together, never an uncommitted entry', async () => {
 const before = await report();
 let ready, release;
 const entered = new Promise(resolve => { ready = resolve; }), resume = new Promise(resolve => { release = resolve; });
 const writer = h.prisma.$transaction(async tx => {
  await tx.payment.create({ data: payment(fixture.expected[1], '137') });
  await tx.payment.create({ data: payment(fixture.expected[3], '239') });
  ready(); await resume;
 }, { timeout: 10000 });
 try { await Promise.race([entered, writer]); expect(await report()).toEqual(before); }
 finally { release(); await writer; }
 const after = await report();
 expect(BigInt(after.receiptsMinor) - BigInt(before.receiptsMinor)).toBe(376n);
 expect(BigInt(after.netCashMinor) - BigInt(before.netCashMinor)).toBe(376n);
 expect(after.revenueMinor).toBe(before.revenueMinor);
 expect(after.costMinor).toBe(before.costMinor);
});
