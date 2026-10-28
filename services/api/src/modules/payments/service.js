import { createHash } from 'node:crypto';
import { AuthError, createAuthService } from '../auth/service.js';
const missing = () => new AuthError(404, 'NOT_FOUND', 'Resource not found');
const minor = value => BigInt(value?.toString() ?? '0');
export function financialBalance(price, discounts, payments, refunds) {
 const gross = minor(price), discount = minor(discounts), net = minor(payments) - minor(refunds), total = gross - discount;
 return { priceMinor: gross.toString(), discountMinor: discount.toString(), totalMinor: total.toString(), paidMinor: minor(payments).toString(), refundedMinor: minor(refunds).toString(), netPaidMinor: net.toString(), debtMinor: (total > net ? total - net : 0n).toString(), creditMinor: (net > total ? net - total : 0n).toString() };
}
const project = ({ fingerprint, ...row }) => { void fingerprint; return { ...row, amountMinor: row.amountMinor.toFixed(0) }; };
const models = { PAYMENT: 'payment', REFUND: 'refund', DISCOUNT: 'repairDiscount' };
export async function repairFinancialBalance(tx, organizationId, repairOrderId, repair) {
 const where = { organizationId, repairOrderId };
 const estimate = await tx.estimate.findFirst({ where, orderBy: { version: 'desc' } });
 const sums = [];
 for (const model of ['repairDiscount', 'payment', 'refund']) sums.push((await tx[model].aggregate({ where, _sum: { amountMinor: true } }))._sum.amountMinor);
 return financialBalance(estimate?.totalMinor ?? repair.preliminaryPriceMinor, ...sums);
}
export function createPaymentService(prisma, secret) {
 const auth = createAuthService(prisma, secret);
 async function access(header, authenticator = auth) {
  const identity = await authenticator.authenticate(header);
  if (!['OWNER', 'ADMINISTRATOR'].includes(identity.membership.role)) throw new AuthError(403, 'FORBIDDEN', 'Operation not permitted');
  return { organizationId: identity.organization.id, actorId: identity.membership.id };
 }
 async function order(tx, organizationId, id) {
  const row = await tx.repairOrder.findFirst({ where: { id, organizationId } });
  if (!row) throw missing();
  return row;
 }
 const balance = repairFinancialBalance;
 return {
  async summary(header, id) {
   const { organizationId } = await access(header);
   return prisma.$transaction(async tx => balance(tx, organizationId, id, await order(tx, organizationId, id)), { isolationLevel: 'RepeatableRead' });
  },
  async list(header, kind, { repairOrderId, page, pageSize }) {
   const { organizationId } = await access(header);
   await order(prisma, organizationId, repairOrderId);
   const where = { organizationId, repairOrderId };
   return prisma.$transaction(async tx => ({ items: (await tx[models[kind]].findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize })).map(project), pagination: { page, pageSize, total: await tx[models[kind]].count({ where }) } }), { isolationLevel: 'RepeatableRead' });
  },
  async create(header, kind, input, requestKey) {
   const { organizationId, actorId } = await access(header), model = models[kind];
   const fingerprint = createHash('sha256').update(JSON.stringify([actorId, input])).digest('hex');
   const write = async tx => {
    // Snapshot isolation would keep a pre-wait grant even on another DB read.
    if (!prisma.$transaction) {
     const [{ isolation }] = await tx.$queryRaw`SELECT current_setting('transaction_isolation') AS isolation`;
     if (isolation !== 'read committed') throw new Error('Payment writes require ReadCommitted transaction isolation');
    }
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
    const authenticator = createAuthService(tx, secret);
    const recheck = async () => {
     const current = await access(header, authenticator);
     if (current.organizationId !== organizationId || current.actorId !== actorId) throw new AuthError(401, 'UNAUTHORIZED', 'Authentication required');
    };
    // Serialize role changes before any private lookup, including refund links.
    await recheck();
    const payment = kind === 'REFUND' ? await tx.payment.findFirst({ where: { id: input.paymentId, organizationId } }) : null;
    if (kind === 'REFUND' && !payment) throw missing();
    const repairOrderId = payment?.repairOrderId ?? input.repairOrderId;
    await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${repairOrderId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
    // A grant read before lock waits may already have been revoked. Check the
    // current session/membership through this transaction before replay or write.
    await recheck();
    const repair = await order(tx, organizationId, repairOrderId);
    const previous = await tx[model].findUnique({ where: { organizationId_requestKey: { organizationId, requestKey } } });
    if (previous) {
     if (previous.fingerprint !== fingerprint) throw new AuthError(409, 'IDEMPOTENCY_CONFLICT', 'Request payload changed');
     return project(previous);
    }
    if (kind === 'REFUND') {
     const refunded = (await tx.refund.aggregate({ where: { paymentId: payment.id, organizationId }, _sum: { amountMinor: true } }))._sum.amountMinor;
     if (minor(refunded) + BigInt(input.amountMinor) > minor(payment.amountMinor)) throw new AuthError(409, 'REFUND_EXCEEDS_PAYMENT', 'Refund exceeds remaining payment');
    }
    if (kind === 'DISCOUNT') {
     const current = await balance(tx, organizationId, repairOrderId, repair);
     if (BigInt(input.amountMinor) > BigInt(current.totalMinor)) throw new AuthError(409, 'DISCOUNT_EXCEEDS_TOTAL', 'Discount exceeds remaining price');
    }
    const row = await tx[model].create({ data: { ...input, repairOrderId, amountMinor: input.amountMinor.toString(), organizationId, actorId, requestKey, fingerprint } });
    await tx.auditLog.create({ data: { organizationId, repairOrderId, actorId, action: kind + '_RECORDED', details: { ledgerId: row.id, amountMinor: row.amountMinor.toFixed(0) } } });
    return project(row);
   };
   // Accept a real interactive transaction client for composition/rollback checks.
   return prisma.$transaction ? prisma.$transaction(write, { isolationLevel: 'ReadCommitted' }) : write(prisma);
  },
 };
}
