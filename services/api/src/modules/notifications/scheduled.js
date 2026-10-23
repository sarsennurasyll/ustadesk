import { enqueueRepairEvent } from './outbox.js';

// One reminder per deadline value; low-stock reminders at most once per UTC day.
// Read and enqueue under the stock writers' tenant lock, with no external I/O.
export async function enqueueScheduledNotifications(prisma, now = new Date()) {
 const organizations = await prisma.organization.findMany({ select: { id: true } });
 for (const { id: organizationId } of organizations) await prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
  const repairs = await tx.repairOrder.findMany({ where: { organizationId,
   status: { notIn: ['DELIVERED', 'CANCELLED', 'DECLINED'] }, expectedAt: { lte: new Date(now.getTime() + 86400000) },
  } });
  for (const repair of repairs) await enqueueRepairEvent(tx, { organizationId, repairOrderId: repair.id,
   kind: 'DEADLINE', dedupKey: `deadline:${repair.id}:${repair.expectedAt.toISOString()}` });
  const items = await tx.inventoryItem.findMany({ where: { organizationId } });
  const recipients = await tx.organizationMember.findMany({ where: { organizationId, active: true, role: { in: ['OWNER', 'ADMINISTRATOR'] } } });
  for (const item of items) {
   if (item.quantity - item.reservedQuantity > item.minimumQuantity) continue;
   for (const recipient of recipients) {
    const dedupKey = `low-stock:${item.id}:${now.toISOString().slice(0, 10)}`;
    await tx.notificationEvent.upsert({ where: { organizationId_recipientId_dedupKey: { organizationId, recipientId: recipient.id, dedupKey } },
     create: { organizationId, recipientId: recipient.id, kind: 'LOW_STOCK', dedupKey }, update: {} });
   }
  }
 });
}
