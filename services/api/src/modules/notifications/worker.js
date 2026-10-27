import { randomUUID } from 'node:crypto';
import { enqueueScheduledNotifications } from './scheduled.js';
import { runDeliveryOnce } from './delivery-worker.js';
export const MAX_ATTEMPTS = 5;
export const LEASE_MS = 30000;
export const retryDelay = attempt => Math.min(60000, 1000 * 2 ** (attempt - 1));

// Independent claim transaction; separate processes skip each other's locked rows.
export async function claimNext(prisma) {
 return prisma.$transaction(async tx => {
  const [row] = await tx.$queryRaw`SELECT * FROM "NotificationEvent"
   WHERE (state IN ('PENDING', 'RETRY') AND "availableAt" <= NOW())
      OR (state = 'PROCESSING' AND "leaseUntil" <= NOW())
   ORDER BY "availableAt", id FOR UPDATE SKIP LOCKED LIMIT 1`;
  if (!row) return null;
  const now = new Date();
  if (row.state === 'PROCESSING') {
   await tx.notificationAttempt.update({ where: { eventId_number: { eventId: row.id, number: row.attempts } },
    data: { state: 'ABANDONED', errorCode: 'LEASE_EXPIRED', finishedAt: now } });
   await tx.notificationEvent.update({ where: { id: row.id }, data: {
    state: row.attempts >= MAX_ATTEMPTS ? 'DEAD' : 'RETRY', leaseUntil: null, leaseToken: null,
    availableAt: new Date(now.getTime() + retryDelay(row.attempts)),
   } });
   return null;
  }
  const claimed = await tx.notificationEvent.update({ where: { id: row.id }, data: {
   state: 'PROCESSING', attempts: { increment: 1 }, leaseToken: randomUUID(), leaseUntil: new Date(now.getTime() + LEASE_MS),
  } });
  await tx.notificationAttempt.create({ data: { eventId: row.id, number: claimed.attempts } });
  return claimed;
 });
}

export async function deliverClaim(prisma, claim) {
 try {
  return await prisma.$transaction(async tx => {
   const [row] = await tx.$queryRaw`SELECT * FROM "NotificationEvent" WHERE id = ${claim.id}::uuid FOR UPDATE`;
   if (!row || row.state !== 'PROCESSING' || row.leaseToken !== claim.leaseToken || row.leaseUntil <= new Date()) return false;
   const member = await tx.organizationMember.findFirst({ where: { id: row.recipientId, organizationId: row.organizationId, active: true } });
   // Only local inbox delivery. Receipt and terminal state commit atomically.
   if (member) {
    await tx.notification.upsert({ where: { eventId: row.id }, create: { eventId: row.id }, update: {} });
    const settings = await tx.organizationSettings.findUniqueOrThrow({ where: { organizationId: row.organizationId } });
    for (const [channel, enabled] of [['EMAIL', settings.notificationEmail], ['EXPO', settings.notificationPush]]) {
     if (enabled) await tx.notificationDelivery.upsert({ where: { eventId_channel: { eventId: row.id, channel } },
      create: { eventId: row.id, channel, locale: settings.locale }, update: {} });
    }
   }
   const state = member ? 'DELIVERED' : 'SKIPPED';
   await tx.notificationAttempt.update({ where: { eventId_number: { eventId: row.id, number: row.attempts } }, data: { state, finishedAt: new Date() } });
   await tx.notificationEvent.update({ where: { id: row.id }, data: { state, leaseUntil: null, leaseToken: null } });
   return true;
  });
 } catch {
  // Never persist raw errors: database errors can contain private values.
  await prisma.$transaction(async tx => {
   const [row] = await tx.$queryRaw`SELECT * FROM "NotificationEvent" WHERE id = ${claim.id}::uuid FOR UPDATE`;
   if (row?.state !== 'PROCESSING' || row.leaseToken !== claim.leaseToken) return;
   await tx.notificationAttempt.update({ where: { eventId_number: { eventId: row.id, number: row.attempts } }, data: { state: 'FAILED', errorCode: 'LOCAL_DELIVERY_FAILED', finishedAt: new Date() } });
   await tx.notificationEvent.update({ where: { id: row.id }, data: { state: row.attempts >= MAX_ATTEMPTS ? 'DEAD' : 'RETRY', availableAt: new Date(Date.now() + retryDelay(row.attempts)), leaseToken: null, leaseUntil: null } });
  });
  return false;
 }
}
export async function runOnce(prisma) {
 const claim = await claimNext(prisma);
 return claim ? deliverClaim(prisma, claim) : false;
}
export function startNotificationWorker(prisma, logger, adapters) {
 let stopped = false, timer, pending;
 let nextScan = 0;
 const workerFailed = () => {
  logger.error({ code: 'NOTIFICATION_WORKER_FAILED' }, 'Notification worker failed');
  return false;
 };
 const drain = async () => {
  if (stopped) return false;
  const inboxProgress = await runOnce(prisma);
  // Finish the claim already in flight, but never acquire another after stop.
  if (stopped) return false;
  const channelProgress = await runDeliveryOnce(prisma, adapters);
  return inboxProgress || channelProgress;
 };
 const tick = () => {
  pending = (async () => {
   if (Date.now() >= nextScan) {
    nextScan = Date.now() + 60000;
    let nextDelivery = 0;
    const betweenTenants = async () => {
     if (Date.now() < nextDelivery) return;
     // A queue fault must not abort scheduling healthy later tenants.
     const progress = await drain().catch(workerFailed);
     nextDelivery = Date.now() + (progress ? 0 : 250);
    };
    try { await enqueueScheduledNotifications(prisma, new Date(), { shouldStop: () => stopped, betweenTenants }); }
    catch { logger.error({ code: 'NOTIFICATION_SCAN_FAILED' }, 'Notification scan failed'); }
   }
   return drain();
  })().catch(workerFailed).then(progress => {
   // Each drain handles one inbox + channel; scans also drain between tenants.
   // Only idle/error cycles wait; persisted availableAt still governs retries.
   if (!stopped) { timer = setTimeout(tick, progress ? 0 : 250); timer.unref(); }
  });
 };
 tick();
 return async () => { stopped = true; clearTimeout(timer); await pending; };
}
