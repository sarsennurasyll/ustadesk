// Callers supply their domain transaction; no transport or delivery happens here.
export async function enqueueRepairEvent(tx, { organizationId, repairOrderId, kind, dedupKey, recipientId }) {
 const order = await tx.repairOrder.findFirstOrThrow({ where: { id: repairOrderId, organizationId } });
 const recipients = await tx.organizationMember.findMany({ where: { organizationId, active: true,
  ...(recipientId ? { id: recipientId } : { OR: [{ role: { in: ['OWNER', 'ADMINISTRATOR'] } }, ...(order.assignedMemberId ? [{ id: order.assignedMemberId }] : [])] }),
 }, select: { id: true } });
 for (const recipient of recipients) await tx.notificationEvent.upsert({
  where: { organizationId_recipientId_dedupKey: { organizationId, recipientId: recipient.id, dedupKey } },
  create: { organizationId, recipientId: recipient.id, repairOrderId, kind, dedupKey }, update: {},
 });
}
