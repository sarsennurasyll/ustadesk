import { createHash } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { movementValue } from '../stock-movements/service.js';
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
export function createReservationService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 async function authenticate(header, db = prisma, expected) {
  const identity = await (db === prisma ? auth : createAuthService(db, secret)).authenticate(header);
  if (expected && (identity.organization.id !== expected.organization.id || identity.membership.id !== expected.membership.id)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  return identity;
 }
 async function scope(header, tx, repairOrderId, expected) {
  const identity = await authenticate(header, tx, expected);
  const organizationId = identity.organization.id, actorId = identity.membership.id;
  const order = await tx.repairOrder.findFirst({ where: { id: repairOrderId, organizationId, ...(identity.membership.role === 'TECHNICIAN' ? { assignedMemberId: actorId } : {}) } });
  if (!order) throw missing();
  return { organizationId, actorId, order };
 }
 return {
  async list(header, repairOrderId, { page, pageSize }) {
   const { organizationId } = await scope(header, prisma, repairOrderId);
   const where = { organizationId, repairOrderId };
   return prisma.$transaction(async tx => ({ items: await tx.stockReservation.findMany({ where, include: { item: { select: { name: true, sku: true } }, operations: { orderBy: { createdAt: 'asc' } } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }), pagination: { page, pageSize, total: await tx.stockReservation.count({ where }) } }), { isolationLevel: 'RepeatableRead' });
  },
  async mutate(header, action, id, input, requestKey) {
   const identity = await authenticate(header), organizationId = identity.organization.id;
   const fingerprint = createHash('sha256').update(JSON.stringify([identity.membership.id, action, id, input])).digest('hex');
   return prisma.$transaction(async tx => {
    // All stock writers take this lock. Repair lock is second; closing only
    // takes the repair lock, and rejects outstanding reservations.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    await authenticate(header, tx, identity);
    const existing = action === 'RESERVE' ? null : await tx.stockReservation.findFirst({ where: { id, organizationId } });
    if (action !== 'RESERVE' && !existing) throw missing();
    const repairOrderId = existing?.repairOrderId ?? input.repairOrderId;
    await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${repairOrderId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
    const { actorId, order } = await scope(header, tx, repairOrderId, identity);
    const previous = await tx.reservationOperation.findUnique({ where: { organizationId_requestKey: { organizationId, requestKey } } });
    if (previous) {
     if (previous.fingerprint !== fingerprint) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Request payload changed');
     return previous;
    }
    if (action !== 'RELEASE' && ['DELIVERED', 'CANCELLED', 'DECLINED'].includes(order.status)) throw new AuthError(409, 'REPAIR_CLOSED', 'Repair closed');
    const item = await tx.inventoryItem.findFirst({ where: { id: existing?.inventoryItemId ?? id, organizationId } });
    if (!item) throw missing();
    let reservation = existing, valueDeltaMinor = 0n;
    if (action === 'RESERVE') {
     if (item.quantity - item.reservedQuantity < input.quantity) throw new AuthError(409, 'INSUFFICIENT_STOCK', 'Insufficient available stock');
     reservation = await tx.stockReservation.create({ data: { organizationId, inventoryItemId: id, repairOrderId, quantity: input.quantity } });
     await tx.inventoryItem.update({ where: { id: item.id }, data: { reservedQuantity: { increment: input.quantity } } });
    } else {
     if (reservation.status !== 'RESERVED') throw new AuthError(409, 'RESERVATION_CLOSED', 'Reservation already finalized');
     if (action === 'CONSUME') valueDeltaMinor = movementValue(item.stockValueMinor.toFixed(0), item.quantity, -reservation.quantity, 0);
     await tx.inventoryItem.update({ where: { id: item.id }, data: { reservedQuantity: { decrement: reservation.quantity }, ...(action === 'CONSUME' ? { quantity: { decrement: reservation.quantity }, stockValueMinor: (BigInt(item.stockValueMinor.toFixed(0)) + valueDeltaMinor).toString() } : {}) } });
     await tx.stockReservation.update({ where: { id: reservation.id }, data: { status: action === 'CONSUME' ? 'CONSUMED' : 'RELEASED' } });
    }
    const operation = await tx.reservationOperation.create({ data: { organizationId, reservationId: reservation.id, actorId, action, reason: input.reason, requestKey, fingerprint, valueDeltaMinor: valueDeltaMinor.toString() } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'STOCK_' + action, details: { reservationId: reservation.id, operationId: operation.id } } });
    return operation;
   }, { isolationLevel: 'ReadCommitted' });
  },
 };
}
