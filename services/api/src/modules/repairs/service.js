import { createHash, randomUUID } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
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
 return {
  async list(header, { page, pageSize, search }) {
   const organizationId = await scope(header);
   const where = { organizationId, ...(search ? { OR: ['number', 'reportedIssue'].map(field => ({ [field]: { contains: search, mode: 'insensitive' } })) } : {}) };
   const [items, total] = await prisma.$transaction([prisma.repairOrder.findMany({ where, orderBy: [{ acceptedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }), prisma.repairOrder.count({ where })], { isolationLevel: 'RepeatableRead' });
   return { items: items.map(repairView), pagination: { page, pageSize, total } };
  },
  async get(header, id) {
   const organizationId = await scope(header);
   const item = await prisma.repairOrder.findFirst({ where: { id, organizationId } });
   if (!item) throw missing();
   return repairView(item);
  },
  async intake(header, input) {
   const organizationId = await scope(header);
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
    return repairView(await tx.repairOrder.create({ data: { ...input, organizationId, fingerprint, number: `UST-${year}-${String(counter.value).padStart(6, '0')}` } }));
   });
  },
 };
}
