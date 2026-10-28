import { randomUUID, createHash } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
import { createStorage } from '../attachments/storage.js';
import { financialBalance } from '../payments/service.js';
import { renderPdf } from './pdf.js';
const digest = value => createHash('sha256').update(value).digest('hex');
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
const project = row => ({ id: row.id, type: row.type, locale: row.locale, createdAt: row.createdAt });
export function createDocumentService(prisma, secret, storage = createStorage()) {
 const auth = createAuthService(prisma, secret);
 async function access(header, db = prisma, expected) {
  const identity = await (db === prisma ? auth : createAuthService(db, secret)).authenticate(header);
  if (expected && (identity.organization.id !== expected.organizationId || identity.membership.id !== expected.actorId)) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return { organizationId: identity.organization.id, actorId: identity.membership.id };
 }
 return {
  async locate(header, id) {
   const { organizationId } = await access(header);
   const row = await prisma.document.findFirst({ where: { id, organizationId } });
   if (!row) throw missing();
   return { ...project(row), repairOrderId: row.repairOrderId };
  },
  async create(header, input) {
   const { organizationId, actorId } = await access(header);
   const requestId = input.requestId ?? randomUUID(), fingerprint = digest(JSON.stringify([actorId, input.repairOrderId, input.type, input.locale]));
   const captured = await prisma.$transaction(async tx => {
    await access(header, tx, { organizationId, actorId });
    const repair = await tx.repairOrder.findFirst({ where: { id: input.repairOrderId, organizationId }, include: { organization: true, customer: true, device: true } });
    if (!repair) throw missing();
    const previous = await tx.document.findUnique({ where: { organizationId_requestId: { organizationId, requestId } } });
    if (previous) {
     if (previous.fingerprint !== fingerprint) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Request payload changed');
     return project(previous);
    }
    const where = { organizationId, repairOrderId: repair.id };
    const estimate = await tx.estimate.findFirst({ where, orderBy: { version: 'desc' }, include: { items: { orderBy: { position: 'asc' } } } });
    const diagnostics = await tx.diagnostic.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { findings: true, outcome: true } });
    if ((input.type === 'ESTIMATE' && !estimate) || (input.type === 'DIAGNOSTIC' && !diagnostics.length)) throw new AuthError(409, 'DOCUMENT_SOURCE_MISSING', 'Required document source unavailable');
    const works = await tx.repairWork.findMany({ where: { ...where, visibility: 'PUBLIC' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { description: true } });
    const sums = [];
    for (const model of ['repairDiscount', 'payment', 'refund']) sums.push((await tx[model].aggregate({ where, _sum: { amountMinor: true } }))._sum.amountMinor);
    const settings = await tx.organizationSettings.findUnique({ where: { organizationId } });
    const id = randomUUID(), createdAt = new Date();
    const snapshot = JSON.parse(JSON.stringify({ version: 1, type: input.type, locale: input.locale, createdAt: createdAt.toISOString(), organization: { name: repair.organization.name, requisites: settings?.requisites ?? null }, number: repair.number, customer: repair.customer.name, device: [repair.device.type, repair.device.manufacturer, repair.device.model].join(' '), issue: repair.reportedIssue, accessories: repair.accessories, condition: repair.condition, diagnostics, works: works.map(row => row.description), estimate: estimate && { version: estimate.version, expiresAt: estimate.expiresAt, risk: estimate.risk, items: estimate.items.map(item => ({ description: item.description, quantity: item.quantity, unitPriceMinor: item.unitPriceMinor.toFixed(0), totalMinor: item.totalMinor.toFixed(0) })) }, balance: financialBalance(estimate?.totalMinor ?? repair.preliminaryPriceMinor, ...sums), qr: `ustadesk:document:${id}` }));
    return { id, snapshot, createdAt };
   }, { isolationLevel: "RepeatableRead" });
   await access(header, prisma, { organizationId, actorId });
   if (!captured.snapshot) return captured;
   const { id, snapshot, createdAt } = captured;
   const bytes = await renderPdf(snapshot), storageKey = `documents/${organizationId}/${id}.pdf`;
   await storage.putPdf(storageKey, bytes);
   let result;
   try {
    result = await prisma.$transaction(async tx => {
     await access(header, tx, { organizationId, actorId });
     await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
     await access(header, tx, { organizationId, actorId });
     const previous = await tx.document.findUnique({ where: { organizationId_requestId: { organizationId, requestId } } });
     if (previous) {
      if (previous.fingerprint !== fingerprint) throw new AuthError(409, "IDEMPOTENCY_CONFLICT", "Request payload changed");
      return project(previous);
     }
     const where = { organizationId, repairOrderId: input.repairOrderId };
    const row = await tx.document.create({ data: { id, organizationId, repairOrderId: input.repairOrderId, actorId, requestId, fingerprint, type: input.type, locale: input.locale, snapshot, storageKey, sha256: digest(bytes), createdAt } });
    await tx.auditLog.create({ data: { ...where, actorId, action: 'DOCUMENT_CREATED', details: { documentId: id, type: input.type } } });
    return project(row);
    }, { isolationLevel: 'ReadCommitted' });
   } catch (err) { await storage.remove(storageKey); throw err; }
   if (result.id !== id) await storage.remove(storageKey);
   return result;
  },
  async download(header, id) {
   const { organizationId, actorId } = await access(header);
   const row = await prisma.document.findFirst({ where: { id, organizationId } });
   if (!row) throw missing();
   const bytes = await storage.getPdf(row.storageKey);
   if (digest(bytes) !== row.sha256) throw new AuthError(503, 'DOCUMENT_INTEGRITY_ERROR', 'Document unavailable');
   await prisma.$transaction(async tx => {
    await access(header, tx, { organizationId, actorId });
    await tx.auditLog.create({ data: { organizationId, repairOrderId: row.repairOrderId, actorId, action: 'DOCUMENT_DOWNLOADED', details: { documentId: id } } });
    // The audit insert itself may wait on a foreign-key lock; denial rolls it back.
    await access(header, tx, { organizationId, actorId });
   }, { isolationLevel: 'ReadCommitted' });
   return bytes;
  },
 };
}
