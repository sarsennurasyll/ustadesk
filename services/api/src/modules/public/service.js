import { createTrackingLink } from './links.js';
import { portalOrigin } from '../../portal-config.js';
import { createHash } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { createStorage } from '../attachments/storage.js';
const hash = token => createHash('sha256').update(token).digest('hex');
const missing = () => { throw new AuthError(404, 'NOT_FOUND', 'Resource not found'); };
export function createTrackingService(prisma, secret, storage, origin = portalOrigin()) {
 const auth = createAuthService(prisma, secret);
 async function access(header, repairOrderId, db = prisma, expected) {
  const identity = await (db === prisma ? auth : createAuthService(db, secret)).authenticate(header);
  if (expected && (identity.organization.id !== expected.organizationId || identity.membership.id !== expected.actorId)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  const organizationId = identity.organization.id;
  if (!await db.repairOrder.findFirst({ where: { id: repairOrderId, organizationId }, select: { id: true } })) missing();
  return { organizationId, actorId: identity.membership.id };
 }
 async function locked(header, repairOrderId, operation) {
  return prisma.$transaction(async tx => {
   const initial = await access(header, repairOrderId, tx);
   await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${repairOrderId}::uuid AND "organizationId" = ${initial.organizationId}::uuid FOR UPDATE`;
   return operation(tx, await access(header, repairOrderId, tx, initial));
  }, { isolationLevel: 'ReadCommitted' });
 }
 async function capability(token, expected, file) {
  const row = await prisma.publicTrackingToken.findFirst({ where: {
   tokenHash: hash(token), scope: 'TRACKING_READ', revokedAt: null, expiresAt: { gt: new Date() },
   ...(expected ? { id: expected.id, organizationId: expected.organizationId, repairOrderId: expected.repairOrderId } : {}),
   ...(file ? { repairOrder: { [file.kind === 'photos' ? 'attachments' : 'documents']: { some: {
    id: file.id, organizationId: expected.organizationId, customerVisible: true, ...(file.kind === 'photos' ? { revokedAt: null } : {}),
   } } } } : {}),
  } });
  // Expiry may elapse while the database read itself is in flight.
  if (!row || row.expiresAt <= new Date()) missing();
  return row;
 }
 return {
  async issue(header, repairOrderId, input) {
   return locked(header, repairOrderId, async (tx, { organizationId, actorId }) => {
    const tracking = await createTrackingLink(tx, { organizationId, repairOrderId, origin, expiresInDays: input.expiresInDays });
    await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'TRACKING_ISSUED', details: { trackingId: tracking.trackingId } } });
    return tracking.link;
   });
  },
  async rotate(header, repairOrderId) {
   return locked(header, repairOrderId, async (tx, { organizationId, actorId }) => {
    const revoked = await tx.publicTrackingToken.updateMany({ where: { organizationId, repairOrderId, scope: 'TRACKING_READ', revokedAt: null }, data: { revokedAt: new Date() } });
    const tracking = await createTrackingLink(tx, { organizationId, repairOrderId, origin });
    await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'TRACKING_ROTATED', details: { trackingId: tracking.trackingId, revokedCount: revoked.count } } });
    return tracking.link;
   });
  },
  async revoke(header, repairOrderId, token) {
   await locked(header, repairOrderId, async (tx, { organizationId, actorId }) => {
    const row = await tx.publicTrackingToken.findFirst({ where: { organizationId, repairOrderId, tokenHash: hash(token), scope: 'TRACKING_READ' } });
    if (!row) missing();
    const changed = await tx.publicTrackingToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (changed.count) await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'TRACKING_REVOKED', details: { trackingId: row.id } } });
   });
  },
  async publish(header, repairOrderId, kind, id, visible) {
   return locked(header, repairOrderId, async (tx, { organizationId, actorId }) => {
    const model = kind === 'photos' ? tx.attachment : tx.document;
    const changed = await model.updateMany({ where: { id, organizationId, repairOrderId, ...(kind === 'photos' ? { revokedAt: null } : {}) }, data: { customerVisible: visible } });
    if (!changed.count) missing();
    await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: 'PORTAL_FILE_VISIBILITY', details: { kind, id, visible } } });
    return { id, visible };
   });
  },
  async portal(token, kind, id) {
   const row = await capability(token);
   const where = { organizationId: row.organizationId, repairOrderId: row.repairOrderId };
   if (kind === 'details') {
    const order = await prisma.repairOrder.findFirst({ where: { id: row.repairOrderId, organizationId: row.organizationId }, select: { expectedAt: true, organization: { select: { name: true, settings: { select: { publicContact: true } } } } } });
    const history = await prisma.repairStatusHistory.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, select: { toStatus: true, createdAt: true } });
    await capability(token, row);
    return { expectedAt: order.expectedAt, workshop: { name: order.organization.name, contact: order.organization.settings?.publicContact ?? null }, history };
   }
   if (kind) {
    const file = await (kind === 'photos' ? prisma.attachment : prisma.document).findFirst({ where: { ...where, id, customerVisible: true, ...(kind === 'photos' ? { revokedAt: null } : {}) } });
    if (!file) missing();
    const bytes = await (storage ?? createStorage()).getPdf(kind === 'photos' ? file.objectKey : file.storageKey);
    // One fresh query checks the same capability and current file opt-in/revocation.
    await capability(token, row, { kind, id });
    if (kind === 'documents' && createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new AuthError(503, 'DOCUMENT_UNAVAILABLE', 'Document unavailable');
    return bytes;
   }
   const base = await this.view(token);
   const estimate = await prisma.estimate.findFirst({ where, orderBy: { version: 'desc' }, select: { version: true, totalMinor: true, expiresAt: true, approvals: { where: { decision: 'APPROVE' }, select: { id: true } }, items: { orderBy: { position: 'asc' }, select: { description: true, quantity: true, totalMinor: true } } } });
   const photos = await prisma.attachment.findMany({ where: { ...where, customerVisible: true, revokedAt: null }, select: { id: true } });
   const documents = await prisma.document.findMany({ where: { ...where, customerVisible: true }, select: { id: true, type: true, locale: true } });
   await capability(token, row);
   return { ...base, estimate: estimate ? { version: estimate.version, totalMinor: estimate.totalMinor.toString(), expiresAt: estimate.expiresAt, approved: estimate.approvals.length > 0, items: estimate.items.map(item => ({ ...item, totalMinor: item.totalMinor.toString() })) } : null, photos, documents };
  },
  async view(token) {
   const row = await prisma.publicTrackingToken.findFirst({ where: { tokenHash: hash(token), scope: 'TRACKING_READ', revokedAt: null, expiresAt: { gt: new Date() } }, select: { expiresAt: true, repairOrder: { select: { number: true, status: true, device: { select: { type: true, manufacturer: true, model: true } } } } } });
   if (!row || row.expiresAt <= new Date()) missing();
   return { orderNumber: row.repairOrder.number, device: row.repairOrder.device, status: row.repairOrder.status };
  },
 };
}
