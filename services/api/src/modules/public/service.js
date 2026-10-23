import { randomBytes, createHash } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { createStorage } from '../attachments/storage.js';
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
  async publish(header, repairOrderId, kind, id, visible) {
   const { organizationId, actorId } = await access(header, repairOrderId);
   return prisma.$transaction(async tx => {
    const model = kind === 'photos' ? tx.attachment : tx.document;
    const changed = await model.updateMany({ where: { id, organizationId, repairOrderId, ...(kind === 'photos' ? { revokedAt: null } : {}) }, data: { customerVisible: visible } });
    if (!changed.count) missing();
    await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'PORTAL_FILE_VISIBILITY', details: { kind, id, visible } } });
    return { id, visible };
   });
  },
  async portal(token, kind, id) {
   const row = await prisma.publicTrackingToken.findFirst({ where: { tokenHash: hash(token), scope: 'TRACKING_READ', revokedAt: null, expiresAt: { gt: new Date() } } });
   if (!row) missing();
   const where = { organizationId: row.organizationId, repairOrderId: row.repairOrderId };
   if (kind === 'details') {
    const order = await prisma.repairOrder.findFirst({ where: { id: row.repairOrderId, organizationId: row.organizationId }, select: { expectedAt: true, organization: { select: { name: true, settings: { select: { publicContact: true } } } } } });
    const history = await prisma.repairStatusHistory.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, select: { toStatus: true, createdAt: true } });
    return { expectedAt: order.expectedAt, workshop: { name: order.organization.name, contact: order.organization.settings?.publicContact ?? null }, history };
   }
   if (kind) {
    const file = await (kind === 'photos' ? prisma.attachment : prisma.document).findFirst({ where: { ...where, id, customerVisible: true, ...(kind === 'photos' ? { revokedAt: null } : {}) } });
    if (!file) missing();
    const bytes = await createStorage().getPdf(kind === 'photos' ? file.objectKey : file.storageKey);
    if (kind === 'documents' && createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new AuthError(503, 'DOCUMENT_UNAVAILABLE', 'Document unavailable');
    return bytes;
   }
   const base = await this.view(token);
   const estimate = await prisma.estimate.findFirst({ where, orderBy: { version: 'desc' }, select: { version: true, totalMinor: true, expiresAt: true, approvals: { where: { decision: 'APPROVE' }, select: { id: true } }, items: { orderBy: { position: 'asc' }, select: { description: true, quantity: true, totalMinor: true } } } });
   const photos = await prisma.attachment.findMany({ where: { ...where, customerVisible: true, revokedAt: null }, select: { id: true } });
   const documents = await prisma.document.findMany({ where: { ...where, customerVisible: true }, select: { id: true, type: true, locale: true } });
   return { ...base, estimate: estimate ? { version: estimate.version, totalMinor: estimate.totalMinor.toString(), expiresAt: estimate.expiresAt, approved: estimate.approvals.length > 0, items: estimate.items.map(item => ({ ...item, totalMinor: item.totalMinor.toString() })) } : null, photos, documents };
  },
  async view(token) {
   const row = await prisma.publicTrackingToken.findFirst({ where: { tokenHash: hash(token), scope: 'TRACKING_READ', revokedAt: null, expiresAt: { gt: new Date() } }, select: { repairOrder: { select: { number: true, status: true, device: { select: { type: true, manufacturer: true, model: true } } } } } });
   if (!row) missing();
   return { orderNumber: row.repairOrder.number, device: row.repairOrder.device, status: row.repairOrder.status };
  },
 };
}
