import { AuthError, createAuthService } from '../auth/service.js';
import { financialBalance } from '../payments/service.js';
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
    const orders = await tx.repairOrder.findMany({ where: { organizationId }, include: {
     estimates: { orderBy: { version: 'desc' }, take: 1 }, payments: true, refunds: true, discounts: true,
     reservations: { include: { operations: { where: { action: 'CONSUME' } } } },
    } });
    const sum = rows => rows.reduce((total, row) => total + integer(row.amountMinor), 0n);
    const rows = orders.map(row => ({ status: row.status, price: row.estimates[0]?.totalMinor ?? row.preliminaryPriceMinor,
     payments: sum(row.payments), refunds: sum(row.refunds), discounts: sum(row.discounts),
     cost: -row.reservations.flatMap(row => row.operations).reduce((total, op) => total + integer(op.valueDeltaMinor), 0n),
    }));
    return { currency: 'KZT', scope: 'LIFETIME', model: 'DELIVERED_REVENUE_PARTS_COST', ...financialTotals(rows) };
   }, { isolationLevel: 'RepeatableRead' });
  },
  async reconciliation(header, { page, pageSize }) {
   const organizationId = await access(header);
   return prisma.$transaction(async tx => {
    const rows = await tx.inventoryItem.findMany({ where: { organizationId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
     include: { movements: true, reservations: { include: { operations: { where: { action: 'CONSUME' } } } } },
    });
    const items = rows.map(row => {
     const operations = row.reservations.flatMap(reservation => reservation.operations.map(operation => ({ ...operation, quantity: reservation.quantity })));
     const ledgerQuantity = row.movements.reduce((sum, entry) => sum + BigInt(entry.quantity), 0n) - operations.reduce((sum, op) => sum + BigInt(op.quantity), 0n);
     const ledgerValue = [...row.movements, ...operations].reduce((sum, entry) => sum + integer(entry.valueDeltaMinor), 0n);
     const ledgerReserved = row.reservations.filter(entry => entry.status === 'RESERVED').reduce((sum, entry) => sum + BigInt(entry.quantity), 0n);
     const quantityDelta = (BigInt(row.quantity) - ledgerQuantity).toString(), valueDeltaMinor = (integer(row.stockValueMinor) - ledgerValue).toString(), reservedDelta = (BigInt(row.reservedQuantity) - ledgerReserved).toString();
     return { id: row.id, name: row.name, sku: row.sku, quantity: row.quantity, reservedQuantity: row.reservedQuantity, stockValueMinor: row.stockValueMinor.toString(), ledgerQuantity: ledgerQuantity.toString(), ledgerValueMinor: ledgerValue.toString(), ledgerReservedQuantity: ledgerReserved.toString(), quantityDelta, valueDeltaMinor, reservedDelta, reconciled: [quantityDelta, valueDeltaMinor, reservedDelta].every(value => value === '0') };
    });
    return { items, pagination: { page, pageSize, total: await tx.inventoryItem.count({ where: { organizationId } }) } };
   }, { isolationLevel: 'RepeatableRead' });
  },
 };
}
