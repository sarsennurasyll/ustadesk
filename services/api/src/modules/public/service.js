import { randomBytes, createHash } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
const hash = token => createHash('sha256').update(token).digest('hex');
const missing = () => { throw new AuthError(404, 'NOT_FOUND', 'Resource not found'); };
export function createTrackingService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 async function access(header, repairOrderId) {
  const identity = await auth.authenticate(header);
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  const organizationId = identity.organization.id;
  if (!await prisma.repairOrder.findFirst({ where: { id: repairOrderId, organizationId }, select: { id: true } })) missing();
  return { organizationId, actorId: identity.membership.id };
 }
 return {
  async issue(header, repairOrderId, input) {
   const { organizationId, actorId } = await access(header, repairOrderId);
   const token = randomBytes(32).toString('hex');
   await prisma.$transaction(async tx => {
    const row = await tx.publicTrackingToken.create({ data: { organizationId, repairOrderId, tokenHash: hash(token), expiresAt: new Date(Date.now() + input.expiresInDays * 86400000) } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'TRACKING_ISSUED', details: { trackingId: row.id } } });
   });
   return { token, url: '/tracking/' + token };
  },
  async revoke(header, repairOrderId, token) {
   const { organizationId, actorId } = await access(header, repairOrderId);
   await prisma.$transaction(async tx => {
    const row = await tx.publicTrackingToken.findFirst({ where: { organizationId, repairOrderId, tokenHash: hash(token), scope: 'TRACKING_READ' } });
    if (!row) missing();
    const changed = await tx.publicTrackingToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (changed.count) await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'TRACKING_REVOKED', details: { trackingId: row.id } } });
   });
  },
  async view(token) {
   const row = await prisma.publicTrackingToken.findFirst({ where: { tokenHash: hash(token), scope: 'TRACKING_READ', revokedAt: null, expiresAt: { gt: new Date() } }, select: { repairOrder: { select: { number: true, status: true, device: { select: { type: true, manufacturer: true, model: true } } } } } });
   if (!row) missing();
   return { orderNumber: row.repairOrder.number, device: row.repairOrder.device, status: row.repairOrder.status };
  },
 };
}
