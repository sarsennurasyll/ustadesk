import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { repairHarness } from './repair-workplace.js';
let h;
beforeAll(async () => { h = await repairHarness(); });
afterAll(async () => { await h?.close(); });

it('rejects both direct UPDATE and DELETE on every financial ledger without changing rows', async () => {
  const order = (await h.create({ preliminaryPriceMinor: 1000 })).body.data;
  const post = (path, body) => h.call(h.actor, 'post', path, body).set('Idempotency-Key', randomUUID());
  const payment = await post('/payments', { repairOrderId: order.id, amountMinor: 300, method: 'CASH' });
  expect(payment.status).toBe(201);
  const refund = await post('/refunds', { paymentId: payment.body.data.id, amountMinor: 10, reason: 'Synthetic review refund' });
  const discount = await post('/discounts', { repairOrderId: order.id, amountMinor: 10, reason: 'Synthetic review discount' });
  expect(refund.status).toBe(201);
  expect(discount.status).toBe(201);
  for (const [model, receipt] of [['payment', payment], ['refund', refund], ['repairDiscount', discount]]) {
    const where = { id: receipt.body.data.id };
    const before = await h.prisma[model].findUniqueOrThrow({ where });
    await expect(h.prisma[model].update({ where, data: { amountMinor: '1' } })).rejects.toThrow('Financial ledger is append-only');
    await expect(h.prisma[model].delete({ where })).rejects.toThrow('Financial ledger is append-only');
    expect(await h.prisma[model].findUniqueOrThrow({ where })).toEqual(before);
  }
});
