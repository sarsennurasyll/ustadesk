import { randomUUID } from 'node:crypto';
import { createStorage } from './storage.js';

export const DELETION_MAX_ATTEMPTS = 5;
const LEASE_MS = 30000;
const delay = attempts => Math.min(60000, 1000 * 2 ** (attempts - 1));

export async function claimAttachmentDeletion(prisma) {
 return prisma.$transaction(async tx => {
  const [row] = await tx.$queryRaw`SELECT * FROM "AttachmentDeletion"
   WHERE (state IN ('PENDING', 'RETRY') AND "availableAt" <= NOW())
      OR (state = 'PROCESSING' AND "leaseUntil" <= NOW())
   ORDER BY "availableAt", id FOR UPDATE SKIP LOCKED LIMIT 1`;
  if (!row) return null;
  if (row.attempts >= DELETION_MAX_ATTEMPTS) {
   await tx.attachmentDeletion.update({ where: { id: row.id }, data: {
    state: 'DEAD', leaseToken: null, leaseUntil: null, errorCode: 'DELETION_LEASE_EXPIRED',
   } });
   return null;
  }
  return tx.attachmentDeletion.update({ where: { id: row.id }, data: {
   state: 'PROCESSING', attempts: { increment: 1 }, leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + LEASE_MS),
  } });
 });
}

export async function performAttachmentDeletion(prisma, claim, storage = createStorage()) {
 const where = { id: claim.id, state: 'PROCESSING', leaseToken: claim.leaseToken, leaseUntil: { gt: new Date() } };
 const live = await prisma.attachmentDeletion.findFirst({ where, include: { attachment: true } });
 if (!live) return false;
 // Only a committed logical revocation authorizes destruction of bytes.
 if (!live.attachment.revokedAt) {
  await prisma.attachmentDeletion.updateMany({ where, data: { state: 'DEAD', errorCode: 'ATTACHMENT_NOT_REVOKED', leaseToken: null, leaseUntil: null } });
  return false;
 }
 try {
  await storage.remove(live.attachment.objectKey);
 } catch {
  await prisma.attachmentDeletion.updateMany({ where: { ...where, leaseUntil: { gt: new Date() } }, data: {
   state: live.attempts >= DELETION_MAX_ATTEMPTS ? 'DEAD' : 'RETRY',
   availableAt: new Date(Date.now() + delay(live.attempts)), errorCode: 'STORAGE_DELETE_FAILED', leaseToken: null, leaseUntil: null,
  } });
  return false;
 }
 // S3 delete is idempotent: crash after deletion retries safely. A stale lease
 // cannot acknowledge a newer worker's job; physical bytes stay inaccessible.
 const finished = await prisma.attachmentDeletion.updateMany({ where: { ...where, leaseUntil: { gt: new Date() } }, data: {
  state: 'COMPLETED', completedAt: new Date(), errorCode: null, leaseToken: null, leaseUntil: null,
 } });
 return finished.count === 1;
}

export async function runAttachmentDeletionOnce(prisma, storage = createStorage()) {
 const claim = await claimAttachmentDeletion(prisma);
 return claim ? performAttachmentDeletion(prisma, claim, storage) : false;
}

export function startAttachmentDeletionWorker(prisma, logger, storage = createStorage()) {
 let stopped = false, timer, pending;
 const tick = () => {
  pending = runAttachmentDeletionOnce(prisma, storage)
   .catch(() => logger.error({ code: 'ATTACHMENT_DELETION_WORKER_FAILED' }, 'Attachment deletion worker failed'))
   .finally(() => { if (!stopped) { timer = setTimeout(tick, 250); timer.unref(); } });
 };
 tick();
 return async () => { stopped = true; clearTimeout(timer); await pending; };
}
