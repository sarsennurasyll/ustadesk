import { randomUUID, createHash } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { readOrganizationPolicies } from '../organizations/policies.js';
export function createEstimateService(prisma, secret) {
 async function access(header, repairOrderId, tx, expected) {
  const identity = await createAuthService(tx, secret).authenticate(header);
  const organizationId = identity.organization.id, { id: actorId, role } = identity.membership;
  if (expected && (organizationId !== expected.organizationId || actorId !== expected.actorId || identity.user.id !== expected.userId)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (!['OWNER', 'ADMINISTRATOR', 'TECHNICIAN'].includes(role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  const order = await tx.repairOrder.findFirst({ where: { id: repairOrderId, organizationId, ...(role === 'TECHNICIAN' ? { assignedMemberId: actorId } : {}) } });
  if (!order) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  return { order, organizationId, actorId, role, userId: identity.user.id };
 }
 return {
  async create(header, input) {
   const requestId = input.requestId ?? randomUUID();
   const fingerprint = createHash('sha256').update(JSON.stringify({ repairOrderId: input.repairOrderId, items: input.items, risk: input.risk, expiresAt: new Date(input.expiresAt).toISOString() })).digest('hex');
   return prisma.$transaction(async tx => {
    const initial = await access(header, input.repairOrderId, tx);
    // Serialize tenant request keys, including conflicting reuse on different orders.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${initial.organizationId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${input.repairOrderId}::uuid AND "organizationId" = ${initial.organizationId}::uuid FOR UPDATE`;
    const { order, organizationId, actorId, role } = await access(header, input.repairOrderId, tx, initial);
    if (role === 'TECHNICIAN' && !(await readOrganizationPolicies(tx, organizationId)).technicianCanEstimate) throw new AuthError(403, 'FORBIDDEN', 'Technician estimate creation disabled');
    const previous = await tx.estimate.findUnique({ where: { organizationId_requestId: { organizationId, requestId } } });
    if (previous) {
     if (previous.repairOrderId !== order.id || previous.actorId !== actorId || previous.fingerprint !== fingerprint) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Request payload changed');
     return project({ ...previous, items: await tx.estimateItem.findMany({ where: { estimateId: previous.id, organizationId }, orderBy: { position: 'asc' } }) });
    }
    if (order.status !== 'DIAGNOSIS') throw new AuthError(409, 'INVALID_STATUS', 'Repair must be in diagnosis');
    if (new Date(input.expiresAt) <= new Date()) throw new AuthError(400, 'INVALID_EXPIRY', 'Expiry must be in the future');
    const latest = await tx.estimate.findFirst({ where: { organizationId, repairOrderId: order.id }, orderBy: { version: 'desc' } });
    const items = input.items.map((item, position) => ({ ...item, position, totalMinor: (BigInt(item.quantity) * BigInt(item.unitPriceMinor)).toString() }));
    const totalMinor = items.reduce((sum, item) => sum + BigInt(item.totalMinor), 0n).toString();
    const discounts = (await tx.repairDiscount.aggregate({ where: { organizationId, repairOrderId: order.id }, _sum: { amountMinor: true } }))._sum.amountMinor;
    if (BigInt(totalMinor) < BigInt(discounts?.toString() ?? '0')) throw new AuthError(409, 'ESTIMATE_BELOW_DISCOUNT', 'Estimate cannot be lower than recorded discounts');
    const estimate = await tx.estimate.create({ data: { repairOrderId: order.id, organizationId, actorId, requestId, fingerprint, version: (latest?.version ?? 0) + 1, risk: input.risk, expiresAt: new Date(input.expiresAt), totalMinor, items: { create: items } }, include: { items: { orderBy: { position: 'asc' } } } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: order.id, actorId, action: 'ESTIMATE_CREATED', details: { estimateId: estimate.id, version: estimate.version } } });
    return project(estimate);
   }, { isolationLevel: 'ReadCommitted' });
  },
  async history(header, repairOrderId, { page, pageSize }) {
   return prisma.$transaction(async tx => {
    const { organizationId } = await access(header, repairOrderId, tx);
    const where = { organizationId, repairOrderId };
    const items = await tx.estimate.findMany({ where, include: { items: { orderBy: { position: 'asc' } } }, orderBy: { version: 'desc' }, skip: (page - 1) * pageSize, take: pageSize });
    return { items: items.map(project), pagination: { page, pageSize, total: await tx.estimate.count({ where }) } };
   }, { isolationLevel: 'RepeatableRead' });
  },
 };
}

function project(row) {
 const result = { ...row, totalMinor: Number(row.totalMinor), items: row.items.map(item => ({ ...item, unitPriceMinor: Number(item.unitPriceMinor), totalMinor: Number(item.totalMinor) })) };
 delete result.fingerprint;
 return result;
}
