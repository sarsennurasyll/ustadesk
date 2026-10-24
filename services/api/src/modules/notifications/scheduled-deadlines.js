import { Prisma } from '@prisma/client';

const BATCH_SIZE = 100;
const closed = ['DELIVERED', 'CANCELLED', 'DECLINED'];

export function deadlineCandidates(organizationId, rows, cutoff) {
 if (!rows.length || rows.length > BATCH_SIZE) throw new Error('Invalid deadline batch size');
 // Keep the exact legacy JS ISO key, including milliseconds and early years.
 const values = Prisma.join(rows.map(row => Prisma.sql`(${row.id}::uuid, ${row.expectedAt}::timestamptz,
  ${`deadline:${row.id}:${row.expectedAt.toISOString()}`})`));
 return Prisma.sql`
  SELECT pg_catalog.gen_random_uuid(), r."organizationId", m."id", r."id", c."dedupKey", 'DEADLINE'::"NotificationKind"
  FROM (VALUES ${values}) AS c("id", "expectedAt", "dedupKey")
  JOIN "RepairOrder" r ON r."id" = c."id" AND r."organizationId" = ${organizationId}::uuid
  JOIN "OrganizationMember" m ON m."organizationId" = r."organizationId"
  WHERE r."expectedAt" = c."expectedAt" AND r."expectedAt" <= ${cutoff}
   AND r."status" NOT IN ('DELIVERED', 'CANCELLED', 'DECLINED')
   AND m."active" AND (m."role" IN ('OWNER', 'ADMINISTRATOR') OR m."id" = r."assignedMemberId")
 `;
}

// The caller holds the existing Organization lock for the whole transaction.
export async function enqueueDeadlineNotifications(tx, organizationId, now) {
 const cutoff = new Date(now.getTime() + 86400000);
 let after;
 while (true) {
  const rows = await tx.repairOrder.findMany({
   where: { organizationId, status: { notIn: closed }, expectedAt: { lte: cutoff }, ...(after ? { id: { gt: after } } : {}) },
   orderBy: { id: 'asc' }, take: BATCH_SIZE, select: { id: true, expectedAt: true },
  });
  if (!rows.length) return;
  await tx.$executeRaw(Prisma.sql`
   INSERT INTO "NotificationEvent" ("id", "organizationId", "recipientId", "repairOrderId", "dedupKey", "kind")
   ${deadlineCandidates(organizationId, rows, cutoff)}
   ON CONFLICT ("organizationId", "recipientId", "dedupKey") DO NOTHING
  `);
  if (rows.length < BATCH_SIZE) return;
  after = rows.at(-1).id;
 }
}
