import { AuthError, createAuthService } from '../auth/service.js';
import { normalizePhone } from '@ustadesk/shared';
const select = { id: true, name: true, phone: true, email: true, notes: true, archivedAt: true, createdAt: true, updatedAt: true };
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
export function createCustomerService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 async function scope(header, authenticator = auth, expected) {
  const identity = await authenticator.authenticate(header);
  if (expected && (identity.user.id !== expected.user.id || identity.membership.id !== expected.membership.id || identity.organization.id !== expected.organization.id)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return identity;
 }
 return {
  async list(header, { page, pageSize, search, sortBy, sortOrder, archived }) {
   const organizationId = (await scope(header)).organization.id;
   const where = { organizationId, ...(archived === 'all' ? {} : { archivedAt: archived === 'true' ? { not: null } : null }),
    ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }, { phone: { contains: normalizePhone(search) } }] } : {}) };
   const [items, total] = await prisma.$transaction([
    prisma.customer.findMany({ where, select, orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.customer.count({ where }),
   ], { isolationLevel: 'RepeatableRead' });
   return { items, pagination: { page, pageSize, total } };
  },
  async get(header, id) {
   const organizationId = (await scope(header)).organization.id;
   const item = await prisma.customer.findFirst({ where: { id, organizationId }, select });
   if (!item) throw missing();
   return item;
  },
  async history(header, id) {
   const item = await this.get(header, id);
   const organizationId = (await scope(header)).organization.id;
   const items = await prisma.repairOrder.findMany({ where: { organizationId, customerId: item.id }, orderBy: [{ acceptedAt: 'desc' }, { id: 'asc' }], take: 100, select: { id: true, number: true, status: true, acceptedAt: true, reportedIssue: true } });
   return { items };
  },
  async write(header, id, input, archive = false) {
   const identity = await scope(header), organizationId = identity.organization.id;
   return prisma.$transaction(async tx => {
    // Serialize writes in a tenant so concurrent duplicate phones produce a warning.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    await scope(header, createAuthService(tx, secret), identity);
    let current;
    if (id) {
     current = await tx.customer.findFirst({ where: { id, organizationId }, select });
     if (!current) throw missing();
     if (archive && current.archivedAt) return current;
     if (current.archivedAt) throw new AuthError(409, 'CUSTOMER_ARCHIVED', 'Customer is archived');
    }
    const item = id ? await tx.customer.update({ where: { id_organizationId: { id, organizationId } }, data: archive ? { archivedAt: new Date() } : input, select })
     : await tx.customer.create({ data: { ...input, organizationId }, select });
    if (archive) return item;
    const count = await tx.customer.count({ where: { organizationId, phone: item.phone, id: { not: item.id } } });
    return { ...item, warnings: count ? [{ code: 'DUPLICATE_PHONE', count }] : [] };
   }, { isolationLevel: 'ReadCommitted' });
  },
 };
}
