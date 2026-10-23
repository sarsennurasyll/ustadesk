import { randomUUID } from 'node:crypto';
import { createDeliveryAdapters } from './adapters.js';
import { notificationTemplate } from './templates.js';

const delay = n => Math.min(60000, 1000 * 2 ** (n - 1));
export async function claimDelivery(prisma) {
 return prisma.$transaction(async tx => {
  const [row] = await tx.$queryRaw`SELECT * FROM "NotificationDelivery"
   WHERE (state IN ('PENDING', 'RETRY') AND "availableAt" <= NOW())
    OR (state = 'PROCESSING' AND "leaseUntil" <= NOW())
   ORDER BY "availableAt", id FOR UPDATE SKIP LOCKED LIMIT 1`;
  if (!row) return null;
  if (row.state === 'PROCESSING') {
   await tx.notificationDelivery.update({ where: { id: row.id }, data: {
    state: row.attempts >= 5 ? 'DEAD' : 'RETRY', leaseToken: null, leaseUntil: null,
    availableAt: new Date(Date.now() + delay(row.attempts)),
    history: [...row.history, { number: row.attempts, state: 'ABANDONED', errorCode: 'LEASE_EXPIRED' }],
   } });
   return null;
  }
  return tx.notificationDelivery.update({ where: { id: row.id }, data: {
   state: 'PROCESSING', attempts: { increment: 1 }, leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 30000),
  } });
 });
}
export async function deliverChannel(prisma, claim, adapters = createDeliveryAdapters()) {
 const current = await prisma.notificationDelivery.findFirst({ where: { id: claim.id, state: 'PROCESSING', leaseToken: claim.leaseToken, leaseUntil: { gt: new Date() } },
  include: { event: { include: { recipient: { include: { user: true } } } } } });
 if (!current) return false;
 const event = current.event;
 const settings = await prisma.organizationSettings.findUniqueOrThrow({ where: { organizationId: event.organizationId } });
 const enabled = current.channel === 'EMAIL' ? settings.notificationEmail : settings.notificationPush;
 let result = { state: 'SKIPPED' };
 if (enabled && event.recipient.active) {
  const message = notificationTemplate(event.kind, current.locale);
  result = current.channel === 'EMAIL' ? await adapters.email(event.recipient.user.email, message, current.id) : await adapters.push();
 }
 const state = result.state === 'RETRY' && current.attempts >= 5 ? 'DEAD' : result.state;
 const updated = await prisma.notificationDelivery.updateMany({ where: { id: current.id, state: 'PROCESSING', leaseToken: current.leaseToken, leaseUntil: { gt: new Date() } }, data: {
  state, leaseUntil: null, leaseToken: null, availableAt: new Date(Date.now() + delay(current.attempts)),
  history: [...current.history, { number: current.attempts, state, ...(result.errorCode ? { errorCode: result.errorCode } : {}), finishedAt: new Date().toISOString() }],
 } });
 return updated.count === 1;
}
export async function runDeliveryOnce(prisma, adapters) {
 const claim = await claimDelivery(prisma);
 return claim ? deliverChannel(prisma, claim, adapters) : false;
}
