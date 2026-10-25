import { randomUUID } from 'node:crypto';
import { withActorNames } from '../members/service.js';
import { AuthError, createAuthService } from '../auth/service.js';
export function createDiagnosticService(prisma, secret) {
 async function access(header, repairOrderId, tx, expected) {
  const identity = await createAuthService(tx, secret).authenticate(header);
  const organizationId = identity.organization.id, { id: actorId, role } = identity.membership;
  if (expected && (organizationId !== expected.organizationId || actorId !== expected.actorId || identity.user.id !== expected.userId)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (!['OWNER', 'ADMINISTRATOR', 'TECHNICIAN'].includes(role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  const order = await tx.repairOrder.findFirst({ where: { id: repairOrderId, organizationId, ...(role === 'TECHNICIAN' ? { assignedMemberId: actorId } : {}) } });
  if (!order) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  return { order, organizationId, actorId, userId: identity.user.id };
 }
 return {
  async create(header, input) {
   const requestId = input.requestId ?? randomUUID();
   return prisma.$transaction(async tx => {
    const initial = await access(header, input.repairOrderId, tx);
    // Serialize tenant request keys, including conflicting reuse on different orders.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${initial.organizationId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${input.repairOrderId}::uuid AND "organizationId" = ${initial.organizationId}::uuid FOR UPDATE`;
    const { order, organizationId, actorId } = await access(header, input.repairOrderId, tx, initial);
    const previous = await tx.diagnostic.findUnique({ where: { organizationId_requestId: { organizationId, requestId } } });
    if (previous) {
     if (previous.repairOrderId !== order.id || previous.actorId !== actorId || previous.findings !== input.findings || previous.outcome !== input.outcome) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Request payload changed');
     return previous;
    }
    if (order.status !== 'DIAGNOSIS') throw new AuthError(409, 'INVALID_STATUS', 'Repair must be in diagnosis');
    const diagnostic = await tx.diagnostic.create({ data: { repairOrderId: order.id, organizationId, actorId, findings: input.findings, outcome: input.outcome, requestId } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: order.id, actorId, action: 'DIAGNOSTIC_ADDED', details: { diagnosticId: diagnostic.id, outcome: diagnostic.outcome } } });
    return diagnostic;
   }, { isolationLevel: 'ReadCommitted' });
  },
  async history(header, repairOrderId, { page, pageSize }) {
   return prisma.$transaction(async tx => {
    const { organizationId } = await access(header, repairOrderId, tx);
    const where = { organizationId, repairOrderId };
    const items = await tx.diagnostic.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize });
    return { items: await withActorNames(tx, organizationId, items), pagination: { page, pageSize, total: await tx.diagnostic.count({ where }) } };
   }, { isolationLevel: 'RepeatableRead' });
  },
 };
}
