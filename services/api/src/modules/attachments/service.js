import { createHash, randomUUID } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { normalizeImage } from './image.js';
import { createStorage } from './storage.js';
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
const view = ({ id, mime, size, createdAt }) => ({ id, mime, size, createdAt });
export function createAttachmentService(prisma, secret, storage = createStorage()) {
 const auth = createAuthService(prisma, secret);
 async function scope(header, repairOrderId, db = prisma) {
  const identity = await auth.authenticate(header);
  const organizationId = identity.organization.id, actorId = identity.membership.id;
  if (!['OWNER', 'ADMINISTRATOR', 'TECHNICIAN'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  const repair = await db.repairOrder.findFirst({ where: { id: repairOrderId, organizationId, ...(identity.membership.role === 'TECHNICIAN' ? { assignedMemberId: actorId } : {}) } });
  if (!repair) throw missing();
  return { organizationId, actorId };
 }
 async function attachment(header, repairOrderId, id) {
  const { organizationId } = await scope(header, repairOrderId);
  const item = await prisma.attachment.findFirst({ where: { id, organizationId, repairOrderId, revokedAt: null } });
  if (!item) throw missing();
  return item;
 }
 return {
  scope,
  async upload(header, repairOrderId, requestId, bytes, mime) {
   await scope(header, repairOrderId);
   const normalized = await normalizeImage(bytes, mime);
   const fingerprint = createHash('sha256').update(mime).update(bytes).digest('hex');
   const objectKey = `repairs/${randomUUID()}/${randomUUID()}.jpg`;
   await storage.put(objectKey, normalized);
   let result;
   try {
    result = await prisma.$transaction(async tx => {
     const access = await scope(header, repairOrderId, tx);
     await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${repairOrderId}::uuid FOR UPDATE`;
     await scope(header, repairOrderId, tx);
     const prior = await tx.attachment.findUnique({ where: { repairOrderId_requestId: { repairOrderId, requestId } } });
     if (prior) {
      if (prior.fingerprint !== fingerprint || prior.revokedAt) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Upload request changed or revoked');
      return prior;
     }
     const item = await tx.attachment.create({ data: { ...access, repairOrderId, requestId, fingerprint, objectKey, size: normalized.length } });
     await tx.auditLog.create({ data: { ...access, repairOrderId, action: 'ATTACHMENT_ADDED', details: { attachmentId: item.id } } });
     return item;
    });
   } catch (err) { await storage.remove(objectKey); throw err; }
   if (result.objectKey !== objectKey) await storage.remove(objectKey);
   return view(result);
  },
  async list(header, repairOrderId, { page, pageSize }) {
   const { organizationId } = await scope(header, repairOrderId);
   const where = { organizationId, repairOrderId, revokedAt: null };
   const [items, total] = await prisma.$transaction([prisma.attachment.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }), prisma.attachment.count({ where })]);
   return { items: items.map(view), pagination: { page, pageSize, total } };
  },
  async download(header, repairOrderId, id) {
   const item = await attachment(header, repairOrderId, id);
   return { url: await storage.sign(item.objectKey), expiresIn: 60 };
  },
  async revoke(header, repairOrderId, id) {
   await prisma.$transaction(async tx => {
    await scope(header, repairOrderId, tx);
    await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${repairOrderId}::uuid FOR UPDATE`;
    const access = await scope(header, repairOrderId, tx);
    const item = await tx.attachment.findFirst({ where: { id, organizationId: access.organizationId, repairOrderId } });
    if (!item) throw missing();
    if (!item.revokedAt) {
     await tx.attachment.update({ where: { id }, data: { revokedAt: new Date(), customerVisible: false } });
     await tx.auditLog.create({ data: { ...access, repairOrderId, action: 'ATTACHMENT_REVOKED', details: { attachmentId: id } } });
    }
    await tx.attachmentDeletion.upsert({ where: { attachmentId_organizationId: { attachmentId: id, organizationId: access.organizationId } },
     create: { attachmentId: id, organizationId: access.organizationId }, update: {} });
   });
   return { id, revoked: true };
  },
 };
}
