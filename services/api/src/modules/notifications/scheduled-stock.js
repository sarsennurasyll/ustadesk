import { Prisma } from '@prisma/client';

// Caller must hold the Organization lock shared by stock writers. SQL produces
// candidates without sending inventory/member arrays across the Node boundary.
export function lowStockCandidates(organizationId, utcDay) {
 return Prisma.sql`
  SELECT pg_catalog.gen_random_uuid(), i."organizationId", m."id",
   'low-stock:' || i."id"::text || ':' || ${utcDay}, 'LOW_STOCK'::"NotificationKind"
  FROM "InventoryItem" i
  JOIN "OrganizationMember" m ON m."organizationId" = i."organizationId"
  WHERE i."organizationId" = ${organizationId}::uuid
   AND m."active" AND m."role" IN ('OWNER', 'ADMINISTRATOR')
   AND i."quantity" - i."reservedQuantity" <= i."minimumQuantity"
 `;
}

export async function enqueueLowStockNotifications(tx, organizationId, utcDay) {
 return tx.$executeRaw(Prisma.sql`
  INSERT INTO "NotificationEvent" ("id", "organizationId", "recipientId", "dedupKey", "kind")
  ${lowStockCandidates(organizationId, utcDay)}
  ON CONFLICT ("organizationId", "recipientId", "dedupKey") DO NOTHING
 `);
}
