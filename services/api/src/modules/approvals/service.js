import { enqueueRepairEvent } from '../notifications/outbox.js';
import { randomUUID, createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { portalOrigin } from '../../portal-config.js';
const fail = code => { throw new AuthError(409, code, 'Approval unavailable'); };
const hash = value => createHash('sha256').update(value).digest('hex');
export function createApprovalService(prisma, secret, origin = portalOrigin()) {
 const tokenFor = id => createHmac('sha256', secret).update('customer-approval-v1:' + id).digest('hex');
 const issued = row => ({ ...project(row), token: tokenFor(row.id), url: origin + '/approval/' + row.id + '#' + tokenFor(row.id) });
 async function principal(tx, header, write = false, expected) {
  const identity = await createAuthService(tx, secret).authenticate(header);
  const organizationId = identity.organization.id, { id: actorId, role } = identity.membership;
  if (expected && (organizationId !== expected.organizationId || actorId !== expected.actorId || identity.user.id !== expected.userId)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (write && !['OWNER', 'ADMINISTRATOR'].includes(role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return { organizationId, actorId, role, userId: identity.user.id };
 }
 async function access(tx, header, repairOrderId, write = false, expected) {
  const identity = await principal(tx, header, write, expected);
  const { organizationId, actorId, role } = identity;
  const order = await tx.repairOrder.findFirst({ where: { id: repairOrderId, organizationId, ...(role === 'TECHNICIAN' ? { assignedMemberId: actorId } : {}) } });
  if (!order) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  return { order, ...identity };
 }
 async function lock(tx, organizationId, repairOrderId) {
  await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${repairOrderId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
 }
 async function current(tx, row) {
  if (row.revokedAt) fail('APPROVAL_REVOKED');
  if (row.expiresAt <= new Date()) fail('APPROVAL_EXPIRED');
  const latest = await tx.estimate.findFirst({ where: { organizationId: row.organizationId, repairOrderId: row.repairOrderId }, orderBy: { version: 'desc' } });
  if (latest?.id !== row.estimateId || latest.version !== row.version) fail('STALE_VERSION');
  const order = await tx.repairOrder.findFirst({ where: { id: row.repairOrderId, organizationId: row.organizationId } });
  if (order.status !== 'AWAITING_APPROVAL') fail('INVALID_STATUS');
 }
 async function capability(tx, id, token) {
  const row = await tx.customerApproval.findUnique({ where: { id } });
  if (!row || !timingSafeEqual(Buffer.from(row.tokenHash, 'hex'), Buffer.from(hash(token), 'hex'))) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
  return row;
 }
 const project = row => ({ id: row.id, estimateId: row.estimateId, version: row.version, expiresAt: row.expiresAt, createdAt: row.createdAt, revokedAt: row.revokedAt, decision: row.decision, comment: row.comment, decidedAt: row.decidedAt });
 const manualProject = row => ({ id: row.id, repairOrderId: row.repairOrderId, estimateId: row.estimateId, version: row.version, actorId: row.actorId, method: row.method, comment: row.comment, createdAt: row.createdAt, customerDecisionId: row.customerDecisionId });
 async function audit(tx, row, action, details = {}) {
  await tx.auditLog.create({ data: { organizationId: row.organizationId, repairOrderId: row.repairOrderId, actorId: row.actorId, action, details: { approvalId: row.id, estimateId: row.estimateId, version: row.version, ...details } } });
 }
 return {
  async recordManual(header, input) {
   return prisma.$transaction(async tx => {
    const initial = await access(tx, header, input.repairOrderId, true);
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${initial.organizationId}::uuid FOR UPDATE`;
    await lock(tx, initial.organizationId, input.repairOrderId);
    const { organizationId, actorId, order } = await access(tx, header, input.repairOrderId, true, initial);
    const previous = await tx.manualApproval.findUnique({ where: { organizationId_requestId: { organizationId, requestId: input.requestId } } });
    if (previous) {
     if (previous.repairOrderId !== order.id || previous.estimateId !== input.estimateId || previous.version !== input.version || previous.actorId !== actorId || previous.comment !== input.comment || previous.customerDecisionId !== (input.customerDecisionId ?? null)) fail('IDEMPOTENCY_CONFLICT');
     return manualProject(previous);
    }
    const estimate = await tx.estimate.findFirst({ where: { organizationId, repairOrderId: order.id, id: input.estimateId } });
    if (!estimate) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
    const latest = await tx.estimate.findFirst({ where: { organizationId, repairOrderId: order.id }, orderBy: { version: 'desc' } });
    if (estimate.id !== latest.id || input.version !== estimate.version) fail('STALE_VERSION');
    if (order.status !== 'AWAITING_APPROVAL') fail('INVALID_STATUS');
    if (estimate.expiresAt <= new Date()) fail('APPROVAL_EXPIRED');
    const customer = await tx.customerApproval.findFirst({ where: { organizationId, repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, decision: { not: null } }, orderBy: [{ decidedAt: 'desc' }, { decision: 'desc' }, { id: 'desc' }] });
    if ((input.customerDecisionId && input.customerDecisionId !== customer?.id) || (customer && customer.decision !== 'APPROVE' && input.customerDecisionId !== customer.id)) fail('CUSTOMER_DECISION_CONFLICT');
    const row = await tx.manualApproval.create({ data: { ...input, customerDecisionId: input.customerDecisionId ?? null, organizationId, actorId } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: order.id, actorId, action: 'APPROVAL_MANUAL', details: { manualApprovalId: row.id, estimateId: row.estimateId, version: row.version, method: row.method, customerDecisionId: row.customerDecisionId } } });
    return manualProject(row);
   }, { isolationLevel: 'ReadCommitted' });
  },
  async manualHistory(header, repairOrderId, { page, pageSize }) {
   return prisma.$transaction(async tx => {
    const { organizationId } = await access(tx, header, repairOrderId);
    const where = { organizationId, repairOrderId };
    return { items: (await tx.manualApproval.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize })).map(manualProject), pagination: { page, pageSize, total: await tx.manualApproval.count({ where }) } };
   }, { isolationLevel: 'RepeatableRead' });
  },
  async issue(header, input) {
   return prisma.$transaction(async tx => {
    const initial = await access(tx, header, input.repairOrderId, true);
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${initial.organizationId}::uuid FOR UPDATE`;
    await lock(tx, initial.organizationId, input.repairOrderId);
    const { order, organizationId, actorId } = await access(tx, header, input.repairOrderId, true, initial);
    if (input.requiresIdentityVerification) fail('IDENTITY_VERIFICATION_REQUIRED');
    const previous = await tx.customerApproval.findUnique({ where: { organizationId_requestId: { organizationId, requestId: input.requestId } } });
    if (previous) {
     if (previous.repairOrderId !== order.id || previous.estimateId !== input.estimateId || previous.version !== input.version || previous.actorId !== actorId) fail('IDEMPOTENCY_CONFLICT');
     return issued(previous);
    }
    const estimate = await tx.estimate.findFirst({ where: { id: input.estimateId, organizationId, repairOrderId: order.id } });
    if (!estimate) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
    const latest = await tx.estimate.findFirst({ where: { organizationId, repairOrderId: order.id }, orderBy: { version: 'desc' } });
    if (estimate.id !== latest.id || estimate.version !== input.version) fail('STALE_VERSION');
    if (order.status !== 'AWAITING_APPROVAL') fail('INVALID_STATUS');
    if (estimate.expiresAt <= new Date()) fail('APPROVAL_EXPIRED');
    if (await tx.customerApproval.findFirst({ where: { organizationId, repairOrderId: order.id, estimateId: estimate.id, decision: 'APPROVE' } })) fail('ALREADY_APPROVED');
    await tx.customerApproval.updateMany({ where: { organizationId, repairOrderId: order.id, decision: null, revokedAt: null }, data: { revokedAt: new Date() } });
    const id = randomUUID(), token = tokenFor(id);
    const row = await tx.customerApproval.create({ data: { id, organizationId, repairOrderId: order.id, actorId, estimateId: estimate.id, version: estimate.version, requestId: input.requestId, tokenHash: hash(token), expiresAt: new Date(Math.min(estimate.expiresAt.getTime(), Date.now() + 86400000)) } });
    await audit(tx, row, 'APPROVAL_ISSUED');
    return issued(row);
   }, { isolationLevel: 'ReadCommitted' });
  },
  async history(header, repairOrderId, { page, pageSize }) {
   return prisma.$transaction(async tx => {
    const { organizationId } = await access(tx, header, repairOrderId);
    const where = { organizationId, repairOrderId };
    return { items: (await tx.customerApproval.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize })).map(project), pagination: { page, pageSize, total: await tx.customerApproval.count({ where }) } };
   }, { isolationLevel: 'RepeatableRead' });
  },
  async revoke(header, id) {
   return prisma.$transaction(async tx => {
    const identity = await principal(tx, header, true);
    const row = await tx.customerApproval.findFirst({ where: { id, organizationId: identity.organizationId } });
    if (!row) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
    await lock(tx, row.organizationId, row.repairOrderId);
    const { actorId } = await access(tx, header, row.repairOrderId, true, identity);
    const fresh = await tx.customerApproval.findUnique({ where: { id } });
    if (fresh.decision) fail('ALREADY_DECIDED');
    if (fresh.revokedAt) return project(fresh);
    const updated = await tx.customerApproval.update({ where: { id }, data: { revokedAt: new Date() } });
    await audit(tx, { ...row, actorId }, 'APPROVAL_REVOKED');
    return project(updated);
   }, { isolationLevel: 'ReadCommitted' });
  },
  async view(id, token) {
   return prisma.$transaction(async tx => {
    const row = await capability(tx, id, token);
    await current(tx, row);
    const estimate = await tx.estimate.findUnique({ where: { id: row.estimateId }, include: { items: { orderBy: { position: 'asc' } } } });
    return { ...project(row), estimate: { version: estimate.version, risk: estimate.risk, totalMinor: Number(estimate.totalMinor), items: estimate.items.map(({ type, description, quantity, unitPriceMinor, totalMinor }) => ({ type, description, quantity, unitPriceMinor: Number(unitPriceMinor), totalMinor: Number(totalMinor) })) } };
   }, { isolationLevel: 'RepeatableRead' });
  },
  async decide(id, token, input) {
   return prisma.$transaction(async tx => {
    const initial = await capability(tx, id, token);
    await lock(tx, initial.organizationId, initial.repairOrderId);
    const row = await capability(tx, id, token);
    if (input.version !== row.version) fail('STALE_VERSION');
    if (row.decision) {
     if (row.decisionRequestId !== input.requestId || row.decision !== input.decision || row.comment !== input.comment) fail('ALREADY_DECIDED');
     return project(row);
    }
    await current(tx, row);
    const updated = await tx.customerApproval.update({ where: { id }, data: { decision: input.decision, comment: input.comment, decisionRequestId: input.requestId, decidedAt: new Date() } });
    await audit(tx, row, 'APPROVAL_DECIDED', { decision: input.decision, confirmed: true, requestId: input.requestId, principal: 'APPROVAL_CAPABILITY' });
    await enqueueRepairEvent(tx, { organizationId: row.organizationId, repairOrderId: row.repairOrderId, kind: 'APPROVAL', dedupKey: 'approval:' + row.id });
    return project(updated);
   }, { isolationLevel: 'ReadCommitted' });
  },
 };
}
