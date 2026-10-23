import { AuthError, createAuthService } from '../auth/service.js';
const select = { id: true, customerId: true, type: true, manufacturer: true, model: true, serialNumber: true, archivedAt: true, createdAt: true, updatedAt: true };
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
export function createDeviceService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 async function scope(header) {
  const identity = await auth.authenticate(header);
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return identity.organization.id;
 }
 return {
  async list(header, { page, pageSize, search, sortBy, sortOrder, archived, customerId }) {
   const organizationId = await scope(header);
   const where = { organizationId, ...(customerId ? { customerId } : {}), ...(archived === 'all' ? {} : { archivedAt: archived === 'true' ? { not: null } : null }),
    ...(search ? { OR: ['manufacturer', 'model', 'type', 'serialNumber'].map(field => ({ [field]: { contains: search, mode: 'insensitive' } })) } : {}) };
   const [items, total] = await prisma.$transaction([
    prisma.device.findMany({ where, select, orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.device.count({ where }),
   ], { isolationLevel: 'RepeatableRead' });
   return { items, pagination: { page, pageSize, total } };
  },
  async get(header, id) {
   const organizationId = await scope(header);
   const item = await prisma.device.findFirst({ where: { id, organizationId }, select });
   if (!item) throw missing();
   return item;
  },
  async history(header, id) {
   const item = await this.get(header, id);
   const organizationId = await scope(header);
   const items = await prisma.repairOrder.findMany({ where: { organizationId, deviceId: item.id }, orderBy: [{ acceptedAt: 'desc' }, { id: 'asc' }], take: 100, select: { id: true, number: true, status: true, acceptedAt: true, reportedIssue: true } });
   return { items };
  },
  async write(header, id, input, archive = false) {
   const organizationId = await scope(header);
   return prisma.$transaction(async tx => {
    // Serialize associations with customer archive using the existing tenant lock.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    let current;
    if (id) {
     current = await tx.device.findFirst({ where: { id, organizationId }, select });
     if (!current) throw missing();
     if (archive && current.archivedAt) return current;
     if (current.archivedAt) throw new AuthError(409, 'DEVICE_ARCHIVED', 'Device is archived');
    }
    if (!archive && input.customerId) {
     const customer = await tx.customer.findFirst({ where: { id: input.customerId, organizationId } });
     if (!customer) throw missing();
     if (customer.archivedAt) throw new AuthError(409, 'CUSTOMER_ARCHIVED', 'Customer is archived');
    }
    return id ? tx.device.update({ where: { id_organizationId: { id, organizationId } }, data: archive ? { archivedAt: new Date() } : input, select })
     : tx.device.create({ data: { ...input, organizationId }, select });
   });
  },
 };
}
