import { AuthError, createAuthService } from '../auth/service.js';
export function inventoryAccess(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 return async (header, write = false) => {
  const identity = await auth.authenticate(header);
  if (write && !['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return { organizationId: identity.organization.id, actorId: identity.membership.id };
 };
}
export const stockView = row => ({ ...row, availableQuantity: row.quantity - row.reservedQuantity });
export function createInventoryService(prisma, secret) {
 const access = inventoryAccess(prisma, secret);
 return {
  async create(header, input) {
   const { organizationId } = await access(header, true);
   try {
    return await prisma.$transaction(async tx => {
     if (input.supplierId && !await tx.supplier.findFirst({ where: { id: input.supplierId, organizationId } })) throw new AuthError(404, 'NOT_FOUND', 'Supplier not found');
     return stockView(await tx.inventoryItem.create({ data: { ...input, organizationId } }));
    });
   } catch (error) { if (error.code === 'P2002') throw new AuthError(409, 'SKU_EXISTS', 'SKU already exists'); throw error; }
  },
  async get(header, id) {
   const { organizationId } = await access(header);
   const row = await prisma.inventoryItem.findFirst({ where: { id, organizationId }, include: { supplier: true } });
   if (!row) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
   return stockView(row);
  },
  async list(header, { page, pageSize, search, lowStock }) {
   const { organizationId } = await access(header);
   const where = { organizationId, OR: ['name', 'sku', 'category', 'manufacturer'].map(key => ({ [key]: { contains: search, mode: 'insensitive' } })), ...(lowStock ? { quantity: { [lowStock === 'true' ? 'lte' : 'gt']: prisma.inventoryItem.fields.minimumQuantity } } : {}) };
   return prisma.$transaction(async tx => ({ items: (await tx.inventoryItem.findMany({ where, include: { supplier: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize })).map(stockView), pagination: { page, pageSize, total: await tx.inventoryItem.count({ where }) } }), { isolationLevel: 'RepeatableRead' });
  },
  async supplierCreate(header, input) { const { organizationId } = await access(header, true); return prisma.supplier.create({ data: { ...input, organizationId } }); },
  async suppliers(header, { page, pageSize }) {
   const { organizationId } = await access(header);
   return prisma.$transaction(async tx => ({ items: await tx.supplier.findMany({ where: { organizationId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }), pagination: { page, pageSize, total: await tx.supplier.count({ where: { organizationId } }) } }), { isolationLevel: 'RepeatableRead' });
  },
 };
}
