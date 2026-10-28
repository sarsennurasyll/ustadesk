import { portalOrigin } from '../../portal-config.js';
import { createTrackingLink } from '../public/links.js';
import { enqueueRepairEvent } from '../notifications/outbox.js';
import { withActorNames } from '../members/service.js';
import { createHash, randomUUID } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { validateTransition, forwardTransitions } from './workflow.js';
import { repairPolicyState, transitionPolicyBlock, transitionPolicyRequiresReason, assertTransitionPolicy } from './policies.js';
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
export function repairView(record) {
 const item = { ...record };
 delete item.fingerprint;
 delete item.requestId;
 return { ...item, preliminaryPriceMinor: item.preliminaryPriceMinor === null ? null : Number(item.preliminaryPriceMinor) };
}
export function createRepairService(prisma, secret, origin = portalOrigin()) {
 const auth = createAuthService(prisma, secret);
 async function scope(header, authenticator = auth, expected) {
  const identity = await authenticator.authenticate(header);
  if (expected && (identity.organization.id !== expected.organizationId || identity.membership.id !== expected.actorId)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return identity.organization.id;
 }
 async function journalScope(header, id, tx = prisma, expected) {
  const identity = await (tx === prisma ? auth : createAuthService(tx, secret)).authenticate(header);
  const { id: actorId, role } = identity.membership;
  const organizationId = identity.organization.id;
  if (expected && (organizationId !== expected.organizationId || actorId !== expected.actorId)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  const order = await tx.repairOrder.findFirst({ where: { id, organizationId, ...(role === 'TECHNICIAN' ? { assignedMemberId: actorId } : {}) } });
  if (!order) throw missing();
  return { organizationId, actorId, role, order };
 }
 async function locked(header, id, operation, { policyLock = false } = {}) {
  return prisma.$transaction(async tx => {
   const access = await journalScope(header, id, tx);
   if (policyLock) await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${access.organizationId}::uuid FOR UPDATE`;
   await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${id}::uuid AND "organizationId" = ${access.organizationId}::uuid FOR UPDATE`;
   const current = await journalScope(header, id, tx, access);
   return operation(tx, current);
  }, { isolationLevel: 'ReadCommitted' });
 }
 const closed = ['DELIVERED', 'CANCELLED', 'DECLINED'];
 async function workspaceScope(header) {
  const identity = await auth.authenticate(header);
  return { organizationId: identity.organization.id, ...(identity.membership.role === 'TECHNICIAN' ? { assignedMemberId: identity.membership.id } : {}) };
 }
 return {
  async workspace(header, { page, pageSize, search, status, priority, assignedMemberId, overdue }) {
   const access = await workspaceScope(header), now = new Date();
   const where = { ...access, ...(status ? { status } : {}), ...(priority ? { priority } : {}),
    ...(assignedMemberId ? { AND: [{ assignedMemberId: assignedMemberId === 'unassigned' ? null : assignedMemberId }] } : {}),
    ...(search ? { OR: ['number', 'reportedIssue'].map(field => ({ [field]: { contains: search, mode: 'insensitive' } })) } : {}) };
   if (overdue) where.AND = [...(where.AND ?? []), overdue === 'true'
    ? { status: { notIn: closed }, expectedAt: { lt: now } }
    : { OR: [{ status: { in: closed } }, { expectedAt: null }, { expectedAt: { gte: now } }] }];
   const [items, total] = await prisma.$transaction([
    prisma.repairOrder.findMany({ where, orderBy: [{ acceptedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.repairOrder.count({ where }),
   ], { isolationLevel: 'RepeatableRead' });
   return { items: items.map(repairView), pagination: { page, pageSize, total } };
  },
  async assign(header, id, { assignedMemberId }) {
   await scope(header);
   return locked(header, id, async (tx, { organizationId, actorId, order, role }) => {
    if (!['OWNER', 'ADMINISTRATOR'].includes(role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
    if (assignedMemberId && !await tx.organizationMember.findFirst({ where: { id: assignedMemberId, organizationId, active: true, role: 'TECHNICIAN' } })) throw missing();
    if (order.assignedMemberId === assignedMemberId) return repairView(order);
    const updated = await tx.repairOrder.update({ where: { id }, data: { assignedMemberId } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: id, actorId, action: 'ASSIGNMENT_CHANGED', details: { from: order.assignedMemberId, to: assignedMemberId } } });
    if (assignedMemberId) await enqueueRepairEvent(tx, { organizationId, repairOrderId: id, recipientId: assignedMemberId, kind: 'ASSIGNMENT', dedupKey: 'assignment:' + randomUUID() });
    return repairView(updated);
   });
  },
  async dashboard(header, { days }) {
   const where = await workspaceScope(header), now = new Date();
   const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1));
   return prisma.$transaction(async tx => {
    const grouped = await tx.repairOrder.groupBy({ by: ['status'], where, _count: true });
    const counts = Object.fromEntries(grouped.map(row => [row.status, row._count]));
    const activeWhere = { ...where, status: { notIn: closed } };
    const overdue = await tx.repairOrder.count({ where: { ...activeWhere, expectedAt: { lt: now } } });
    const urgent = await tx.repairOrder.findMany({ where: { ...activeWhere, priority: 'URGENT' }, orderBy: [{ expectedAt: 'asc' }, { id: 'asc' }], take: 10 });
    const latestActions = await tx.auditLog.findMany({ where: { organizationId: where.organizationId, repairOrder: { is: where } }, select: { id: true, action: true, createdAt: true, repairOrderId: true, actorId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 10 });
    const groupedDays = await tx.$queryRaw`SELECT to_char("acceptedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date, count(*)::int AS count FROM "RepairOrder" WHERE "organizationId" = ${where.organizationId}::uuid AND (${where.assignedMemberId ?? null}::uuid IS NULL OR "assignedMemberId" = ${where.assignedMemberId ?? null}::uuid) AND "acceptedAt" >= ${start} AND "acceptedAt" <= ${now} GROUP BY 1`;
    const daily = new Map(groupedDays.map(row => [row.date, row.count]));
    const chart = Array.from({ length: days }, (_, index) => { const date = new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10); return { date, count: daily.get(date) ?? 0 }; });
    return { counts, active: grouped.filter(row => !closed.includes(row.status)).reduce((sum, row) => sum + row._count, 0), overdue, urgent: urgent.map(repairView), latestActions: await withActorNames(tx, where.organizationId, latestActions), chart, timezone: 'UTC' };
   }, { isolationLevel: 'RepeatableRead' });
  },
  async transition(header, id, input) {
   return locked(header, id, async (tx, { organizationId, actorId, role, order }) => {
    const policyState = await repairPolicyState(tx, order);
    const rollback = validateTransition(order.status, input, role, policyState.policies);
    assertTransitionPolicy(policyState, input, role);
    if (closed.includes(input.status) && await tx.stockReservation.count({ where: { organizationId, repairOrderId: id, status: 'RESERVED' } })) throw new AuthError(409, 'ACTIVE_RESERVATIONS', 'Release or consume parts before closing');
    const history = await tx.repairStatusHistory.create({ data: { organizationId, repairOrderId: id, actorId, fromStatus: order.status, toStatus: input.status, comment: input.comment, reason: input.reason } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: id, actorId, action: 'STATUS_CHANGED', details: { historyId: history.id, from: order.status, to: input.status, rollback, reason: input.reason ?? null } } });
    await enqueueRepairEvent(tx, { organizationId, repairOrderId: id, kind: 'STATUS', dedupKey: 'status:' + history.id });
    return repairView(await tx.repairOrder.update({ where: { id }, data: { status: input.status } }));
   }, { policyLock: true });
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
   return prisma.$transaction(async tx => {
    const statusHistory = await tx.repairStatusHistory.findMany({ where, ...paging });
    const works = await tx.repairWork.findMany({ where, ...paging });
    const rows = await withActorNames(tx, organizationId, [...statusHistory, ...works]);
    return { statusHistory: rows.slice(0, statusHistory.length), works: rows.slice(statusHistory.length), pagination: { page, pageSize } };
   }, { isolationLevel: 'RepeatableRead' });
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
   return prisma.$transaction(async tx => {
   const { order, role } = await journalScope(header, id, tx);
   const customer = await tx.customer.findFirst({ where: { id: order.customerId, organizationId: order.organizationId }, select: { id: true, name: true, phone: true } });
   const device = await tx.device.findFirst({ where: { id: order.deviceId, organizationId: order.organizationId }, select: { id: true, type: true, manufacturer: true, model: true, serialNumber: true } });
   const assignedMember = order.assignedMemberId ? await tx.organizationMember.findFirst({ where: { id: order.assignedMemberId, organizationId: order.organizationId }, select: { id: true, user: { select: { name: true } } } }) : null;
   const policyState = await repairPolicyState(tx, order);
   const availableTransitions = Object.keys(forwardTransitions).flatMap(status => {
    try {
     const requiresReason = validateTransition(order.status, { status, reason: 'permission check' }, role, policyState.policies) || transitionPolicyRequiresReason(policyState, status);
     const blockedBy = transitionPolicyBlock(policyState, status, role);
     return [{ status, requiresReason, ...(blockedBy ? { blockedBy } : {}) }];
    }
    catch { return []; }
   });
   return { ...repairView(order), customer, device, assignedMember, availableTransitions, approvalRequirement: { required: policyState.approvalRequired, satisfied: policyState.approved, source: policyState.approvalSource } };
   }, { isolationLevel: 'RepeatableRead' });
  },
  async intake(header, input) {
   const organizationId = await scope(header);
   const { membership } = await auth.authenticate(header);
   input = { ...input, requestId: input.requestId ?? randomUUID() };
   const fingerprint = createHash('sha256').update(JSON.stringify(Object.keys(input).sort().map(key => [key, input[key]]))).digest('hex');
   return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    await scope(header, createAuthService(tx, secret), { organizationId, actorId: membership.id });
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
    const tracking = await createTrackingLink(tx, { organizationId, repairOrderId: order.id, origin });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: order.id, actorId: membership.id, action: 'REPAIR_CREATED', details: { trackingId: tracking.trackingId } } });
    if (order.assignedMemberId) await enqueueRepairEvent(tx, { organizationId, repairOrderId: order.id, recipientId: order.assignedMemberId, kind: 'ASSIGNMENT', dedupKey: 'intake:' + order.id });
    return { ...repairView(order), tracking: tracking.link };
   }, { isolationLevel: 'ReadCommitted' });
  },
 };
}
