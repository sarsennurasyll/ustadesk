import { Prisma } from '@prisma/client';

export const intakeScope = grant => `${grant.organization.id}:${grant.membership.role === 'TECHNICIAN' ? grant.membership.id : '*'}`;

// LATERAL keeps the existing per-recipient/per-visibility limit, rather than
// letting a busy recipient consume a shared global LIMIT. All values are bound.
export async function readHints(prisma, grants) {
 const recipients = [...new Map(grants.map(grant => [grant.membership.id, grant])).values()];
 const scopes = [...new Map(grants.map(grant => [intakeScope(grant), grant])).values()];
 const recipientValues = Prisma.join(recipients.map(grant => Prisma.sql`(${grant.organization.id}::uuid, ${grant.membership.id}::uuid)`));
 const scopeValues = Prisma.join(scopes.map(grant => Prisma.sql`(${grant.organization.id}::uuid, ${grant.membership.role === 'TECHNICIAN' ? grant.membership.id : null}::uuid)`));
 const notifications = await prisma.$queryRaw(Prisma.sql`
  /* sync-notifications */
  SELECT s."recipientId", e."id", e."kind", e."state",
   (SELECT jsonb_build_object('id', n."id") FROM "Notification" n WHERE n."eventId" = e."id") AS notification,
   COALESCE((SELECT jsonb_agg(jsonb_build_object('channel', d."channel", 'state', d."state", 'attempts', d."attempts") ORDER BY d."channel")
    FROM "NotificationDelivery" d WHERE d."eventId" = e."id"), '[]'::jsonb) AS channels
  FROM (VALUES ${recipientValues}) AS s("organizationId", "recipientId")
  CROSS JOIN LATERAL (
   SELECT e."id", e."kind", e."state", e."createdAt" FROM "NotificationEvent" e
   WHERE e."organizationId" = s."organizationId" AND e."recipientId" = s."recipientId"
   ORDER BY e."createdAt" DESC, e."id" DESC LIMIT 100
  ) e ORDER BY s."recipientId", e."createdAt" DESC, e."id" DESC
 `);
 const intakes = await prisma.$queryRaw(Prisma.sql`
  /* sync-intakes */
  SELECT s."organizationId", s."memberId", r."id"
  FROM (VALUES ${scopeValues}) AS s("organizationId", "memberId")
  CROSS JOIN LATERAL (
   SELECT r."id", r."acceptedAt" FROM "RepairOrder" r
   WHERE r."organizationId" = s."organizationId" AND (s."memberId" IS NULL OR r."assignedMemberId" = s."memberId")
   ORDER BY r."acceptedAt" DESC, r."id" ASC LIMIT 100
  ) r ORDER BY s."organizationId", s."memberId", r."acceptedAt" DESC, r."id" ASC
 `);
 const byRecipient = new Map(), byScope = new Map();
 for (const { recipientId, ...row } of notifications) {
  if (!byRecipient.has(recipientId)) byRecipient.set(recipientId, []);
  byRecipient.get(recipientId).push(row);
 }
 for (const row of intakes) {
  const key = `${row.organizationId}:${row.memberId ?? '*'}`;
  if (!byScope.has(key)) byScope.set(key, []);
  byScope.get(key).push({ id: row.id });
 }
 return { byRecipient, byScope };
}
