import { createHash, randomUUID } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { validateTransition } from './workflow.js';
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
export function repairView(record) {
 const item = { ...record };
 delete item.fingerprint;
 delete item.requestId;
 return { ...item, preliminaryPriceMinor: item.preliminaryPriceMinor === null ? null : Number(item.preliminaryPriceMinor) };
}
export function createRepairService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 async function scope(header) {
  const identity = await auth.authenticate(header);
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return identity.organization.id;
 }
 async function journalScope(header, id, tx = prisma) {
  const identity = await auth.authenticate(header);
  const { id: actorId, role } = identity.membership;
  const organizationId = identity.organization.id;
  const order = await tx.repairOrder.findFirst({ where: { id, organizationId, ...(role === 'TECHNICIAN' ? { assignedMemberId: actorId } : {}) } });
  if (!order) throw missing();
  return { organizationId, actorId, role, order };
 }
 async function locked(header, id, operation) {
  return prisma.$transaction(async tx => {
   const access = await journalScope(header, id, tx);
   await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${id}::uuid AND "organizationId" = ${access.organizationId}::uuid FOR UPDATE`;
   const current = await journalScope(header, id, tx);
   return operation(tx, current);
  });
 }
 return {
  async transition(header, id, input) {
   return locked(header, id, async (tx, { organizationId, actorId, role, order }) => {
    const rollback = validateTransition(order.status, input, role);
    const history = await tx.repairStatusHistory.create({ data: { organizationId, repairOrderId: id, actorId, fromStatus: order.status, toStatus: input.status, comment: input.comment, reason: input.reason } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: id, actorId, action: 'STATUS_CHANGED', details: { historyId: history.id, from: order.status, to: input.status, rollback, reason: input.reason ?? null } } });
    return repairView(await tx.repairOrder.update({ where: { id }, data: { status: input.status } }));
   });
  },
  async addWork(header, id, input) {
   return locked(header, id, async (tx, { organizationId, actorId }) => {
    const work = await tx.repairWork.create({ data: { ...input, organizationId, repairOrderId: id, actorId } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: id, actorId, action: 'WORK_ADDED', details: { workId: work.id, kind: work.kind, visibility: work.visibility } } });
    return work;
   });
  },
  async journal(header, id, { page, pageSize, visibility }) {
   const { organizationId } = await journalScope(header, id);
   const where = { organizationId, repairOrderId: id };
   const paging = { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize };
   // PUBLIC is a tenant-authenticated projection, never an anonymous capability.
   if (visibility === 'PUBLIC') {
    const [items, total] = await prisma.$transaction([
     prisma.repairWork.findMany({ where: { ...where, visibility: 'PUBLIC' }, ...paging, select: { id: true, description: true, kind: true, createdAt: true } }),
     prisma.repairWork.count({ where: { ...where, visibility: 'PUBLIC' } }),
    ], { isolationLevel: 'RepeatableRead' });
    return { items, pagination: { page, pageSize, total } };
   }
   const [statusHistory, works] = await prisma.$transaction([
    prisma.repairStatusHistory.findMany({ where, ...paging }), prisma.repairWork.findMany({ where, ...paging }),
   ], { isolationLevel: 'RepeatableRead' });
   return { statusHistory, works, pagination: { page, pageSize } };
  },
  async audit(header, id, { page, pageSize }) {
   const access = await journalScope(header, id);
   if (access.role !== 'OWNER') throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
   const where = { organizationId: access.organizationId, repairOrderId: id };
   const [items, total] = await prisma.$transaction([
    prisma.auditLog.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.auditLog.count({ where }),
   ], { isolationLevel: 'RepeatableRead' });
   return { items, pagination: { page, pageSize, total } };
  },
  async list(header, { page, pageSize, search }) {
   const organizationId = await scope(header);
   const where = { organizationId, ...(search ? { OR: ['number', 'reportedIssue'].map(field => ({ [field]: { contains: search, mode: 'insensitive' } })) } : {}) };
   const [items, total] = await prisma.$transaction([prisma.repairOrder.findMany({ where, orderBy: [{ acceptedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }), prisma.repairOrder.count({ where })], { isolationLevel: 'RepeatableRead' });
   return { items: items.map(repairView), pagination: { page, pageSize, total } };
  },
  async get(header, id) {
   const { order } = await journalScope(header, id);
   return repairView(order);
  },
  async intake(header, input) {
   const organizationId = await scope(header);
   const { membership } = await auth.authenticate(header);
   input = { ...input, requestId: input.requestId ?? randomUUID() };
   const fingerprint = createHash('sha256').update(JSON.stringify(Object.keys(input).sort().map(key => [key, input[key]]))).digest('hex');
   return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    const previous = await tx.repairOrder.findUnique({ where: { organizationId_requestId: { organizationId, requestId: input.requestId } } });
    if (previous) {
     if (previous.fingerprint !== fingerprint) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Request payload changed');
     return repairView(previous);
    }
    const customer = await tx.customer.findFirst({ where: { id: input.customerId, organizationId } });
    const device = await tx.device.findFirst({ where: { id: input.deviceId, customerId: input.customerId, organizationId } });
    if (!customer || !device) throw missing();
    if (customer.archivedAt || device.archivedAt) throw new AuthError(409, 'RESOURCE_ARCHIVED', 'Resource is archived');
    if (input.assignedMemberId && !await tx.organizationMember.findFirst({ where: { id: input.assignedMemberId, organizationId, active: true, role: 'TECHNICIAN' } })) throw missing();
    const year = new Date().getUTCFullYear();
    const counter = await tx.repairCounter.upsert({ where: { organizationId_year: { organizationId, year } }, create: { organizationId, year, value: 1 }, update: { value: { increment: 1 } } });
    if (counter.value > 999999) throw new AuthError(409, 'NUMBER_EXHAUSTED', 'Yearly order limit reached');
    const order = await tx.repairOrder.create({ data: { ...input, organizationId, fingerprint, number: `UST-${year}-${String(counter.value).padStart(6, '0')}` } });
    await tx.repairStatusHistory.create({ data: { organizationId, repairOrderId: order.id, actorId: membership.id, toStatus: 'ACCEPTED', comment: '' } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: order.id, actorId: membership.id, action: 'REPAIR_CREATED', details: {} } });
    return repairView(order);
   });
  },
 };
}
