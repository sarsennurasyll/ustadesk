import { createHash } from 'node:crypto';
import { AuthError } from '../auth/service.js';
import { inventoryAccess } from '../inventory/service.js';
// Total carrying value is authoritative. Removal rounds down in integer tiyn;
// removing the last unit removes the entire remaining value.
export function movementValue(value, onHand, delta, cost) {
 return delta > 0 ? BigInt(delta) * BigInt(cost) : -(BigInt(value) * BigInt(-delta) / BigInt(onHand));
}
export function createStockService(prisma, secret) {
 const access = inventoryAccess(prisma, secret);
 return {
  async create(header, input, requestKey) {
   const initial = await access(header, true), { organizationId, actorId } = initial;
   const fingerprint = createHash('sha256').update(JSON.stringify([actorId, input.inventoryItemId, input.type, input.quantity, input.reason, input.unitCostMinor ?? null])).digest('hex');
   return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    await inventoryAccess(tx, secret)(header, true, initial);
    const previous = await tx.stockMovement.findUnique({ where: { organizationId_requestKey: { organizationId, requestKey } } });
    if (previous) {
     if (previous.fingerprint !== fingerprint) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Request payload changed');
     return previous;
    }
    const item = await tx.inventoryItem.findFirst({ where: { id: input.inventoryItemId, organizationId } });
    if (!item) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
    const quantity = item.quantity + input.quantity;
    if (quantity < item.reservedQuantity) throw new AuthError(409, 'INSUFFICIENT_STOCK', 'Insufficient available stock');
    if (quantity > 1000000) throw new AuthError(409, 'STOCK_LIMIT', 'Stock limit exceeded');
    const unitCostMinor = input.unitCostMinor ?? item.purchasePriceMinor.toFixed(0);
    const delta = movementValue(item.stockValueMinor.toFixed(0), item.quantity, input.quantity, unitCostMinor);
    const stockValueMinor = BigInt(item.stockValueMinor.toFixed(0)) + delta;
    await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity, stockValueMinor: stockValueMinor.toString() } });
    return tx.stockMovement.create({ data: { ...input, organizationId, actorId, requestKey, fingerprint, unitCostMinor, valueDeltaMinor: delta.toString(), balanceQuantity: quantity, balanceValueMinor: stockValueMinor.toString() } });
   }, { isolationLevel: 'ReadCommitted' });
  },
  async list(header, { inventoryItemId, page, pageSize }) {
   const { organizationId } = await access(header);
   if (!await prisma.inventoryItem.findFirst({ where: { id: inventoryItemId, organizationId } })) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
   const where = { organizationId, inventoryItemId };
   return prisma.$transaction(async tx => ({ items: await tx.stockMovement.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }), pagination: { page, pageSize, total: await tx.stockMovement.count({ where }) } }), { isolationLevel: 'RepeatableRead' });
  },
 };
}
