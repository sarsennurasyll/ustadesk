import { AuthError, createAuthService } from '../auth/service.js';
import { financialBalance } from '../payments/service.js';
import { financialQuery } from './financial-query.js';
import { reconciliationQuery } from './reconciliation-query.js';
const integer = value => BigInt(value?.toString() ?? '0');
export function financialTotals(rows) {
 const totals = { revenueMinor: 0n, costMinor: 0n, workInProgressCostMinor: 0n, receiptsMinor: 0n, refundsMinor: 0n, debtMinor: 0n, creditMinor: 0n };
 for (const row of rows) {
  const balance = financialBalance(row.price, row.discounts, row.payments, row.refunds);
  const closed = ['CANCELLED', 'DECLINED'].includes(row.status);
  if (row.status === 'DELIVERED') totals.revenueMinor += integer(balance.totalMinor);
  if (row.status === 'DELIVERED' || closed) totals.costMinor += integer(row.cost);
  else totals.workInProgressCostMinor += integer(row.cost);
  totals.receiptsMinor += integer(row.payments);
  totals.refundsMinor += integer(row.refunds);
  totals.debtMinor += closed ? 0n : integer(balance.debtMinor);
  totals.creditMinor += closed ? integer(balance.netPaidMinor) : integer(balance.creditMinor);
 }
 return Object.fromEntries(Object.entries({ ...totals, netCashMinor: totals.receiptsMinor - totals.refundsMinor, grossProfitMinor: totals.revenueMinor - totals.costMinor }).map(([key, value]) => [key, value.toString()]));
}
export function createReportService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 async function access(header) {
  const identity = await auth.authenticate(header);
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return identity.organization.id;
 }
 return {
  async financial(header) {
   const organizationId = await access(header);
   return prisma.$transaction(async tx => {
    const [totals] = await tx.$queryRaw(financialQuery(organizationId));
    return { currency: 'KZT', scope: 'LIFETIME', model: 'DELIVERED_REVENUE_PARTS_COST', ...totals };
   }, { isolationLevel: 'RepeatableRead' });
  },
  async reconciliation(header, { page, pageSize }) {
   const organizationId = await access(header);
   return prisma.$transaction(async tx => {
    const rows = await tx.inventoryItem.findMany({ where: { organizationId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
     select: { id: true, name: true, sku: true, quantity: true, reservedQuantity: true, stockValueMinor: true },
    });
    const ledgers = rows.length ? await tx.$queryRaw(reconciliationQuery(organizationId, rows.map(row => row.id))) : [];
    const byItem = new Map(ledgers.map(row => [row.id, row]));
    const items = rows.map(row => {
     const { ledgerQuantity, ledgerValueMinor, ledgerReservedQuantity } = byItem.get(row.id);
     const quantityDelta = (BigInt(row.quantity) - BigInt(ledgerQuantity)).toString(), valueDeltaMinor = (integer(row.stockValueMinor) - BigInt(ledgerValueMinor)).toString(), reservedDelta = (BigInt(row.reservedQuantity) - BigInt(ledgerReservedQuantity)).toString();
     return { id: row.id, name: row.name, sku: row.sku, quantity: row.quantity, reservedQuantity: row.reservedQuantity, stockValueMinor: row.stockValueMinor.toString(), ledgerQuantity, ledgerValueMinor, ledgerReservedQuantity, quantityDelta, valueDeltaMinor, reservedDelta, reconciled: [quantityDelta, valueDeltaMinor, reservedDelta].every(value => value === '0') };
    });
    return { items, pagination: { page, pageSize, total: await tx.inventoryItem.count({ where: { organizationId } }) } };
   }, { isolationLevel: 'RepeatableRead' });
  },
 };
}
