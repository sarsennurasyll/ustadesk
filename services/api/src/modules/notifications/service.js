import { createAuthService, AuthError } from '../auth/service.js';
export function createNotificationService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 const projection = row => ({ id: row.id, kind: row.kind, repairOrderId: row.repairOrderId, state: row.state, createdAt: row.createdAt,
  notification: row.notification, attempts: row.deliveries });
 async function scope(header) {
  const identity = await auth.authenticate(header);
  return { organizationId: identity.organization.id, recipientId: identity.membership.id };
 }
 const include = { notification: true, deliveries: { orderBy: { number: 'asc' }, select: { number: true, state: true, errorCode: true, startedAt: true, finishedAt: true } } };
 return {
  async list(header, { page, pageSize }) {
   const where = await scope(header);
   return prisma.$transaction(async tx => ({
    items: (await tx.notificationEvent.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: pageSize, skip: (page - 1) * pageSize })).map(projection),
    pagination: { page, pageSize, total: await tx.notificationEvent.count({ where }) },
   }), { isolationLevel: 'RepeatableRead' });
  },
  async get(header, id) {
   const row = await prisma.notificationEvent.findFirst({ where: { ...await scope(header), id }, include });
   if (!row) throw new AuthError(404, 'NOT_FOUND', 'Resource not found');
   return projection(row);
  },
 };
}
